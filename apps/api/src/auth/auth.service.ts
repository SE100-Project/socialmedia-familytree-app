import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Account,
  AuthType,
  MediaKind,
  MediaStatus,
  MemberStatus,
  Prisma,
  TotpCredential,
} from '@prisma/client';
import { hash, verify } from '@node-rs/argon2';
import * as crypto from 'crypto';
import {
  assertNotVoucher,
  lockMediaForAttach,
  pendingProfileRequestMediaWhere,
} from '../media/media-lock';
import { MediaService } from '../media/media.service';
import { MailTransport } from '../notifications/mail.transport';
import { isValidPersonName, PERSON_NAME_INVALID_MESSAGE } from '../common/person-name';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeVnPhone } from '../common/phone';
import { generateAccountCode } from '../common/account-code';
import { isDevOrTestEnv } from '../common/runtime-env';
import { openSealedJson, sealJson } from '../common/sealed-payload';
import { DEFAULT_WEB_ORIGIN, parseWebOrigins } from '../common/web-origins';
import { AccessTokenPayload } from './access-token';
import { GoogleTokenVerifier } from './google-token-verifier.service';
import { LoginRateLimitService, RateLimitEntry } from './login-rate-limit.service';
import { RefreshTokenMeta, RefreshTokenService } from './refresh-token.service';
import { TokenRevocationService } from './token-revocation.service';
import {
  decryptTotpSecret,
  DEV_TOTP_ENCRYPTION_KEY,
  encryptTotpSecret,
  generateTotpSecret,
  getTotpUri,
  verifyTotp,
} from '../common/totp';
import {
  ChangePasswordDto,
  ForgotPasswordRequestEmailDto,
  ForgotPasswordVerifyTotpDto,
  GoogleLoginDto,
  LoginDto,
  PersonalInfoDto,
  RegisterDto,
  ResetPasswordDto,
  SetupTotpDto,
  UpdateAvatarDto,
  VerifyRegisterOtpDto,
  VerifyTotpSetupDto,
} from './dto';

/** Phần client đọc được của challengeToken; thông tin đăng ký nằm trong `data` đã mã hóa. */
interface RegisterOtpToken {
  purpose: typeof REGISTER_OTP_PURPOSE;
  jti: string;
  data: string;
}

interface RegisterOtpData {
  phone: string;
  email: string | null;
  displayName: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
  birthDate: Date | string | null;
  passwordHash: string;
  otpHash: string;
}

/** Cột đủ để đăng nhập và cấp token, không kéo thông tin cá nhân hay googleSub. */
const LOGIN_SELECT = {
  id: true,
  accountCode: true,
  phone: true,
  email: true,
  status: true,
  authType: true,
  passwordHash: true,
  sessionVersion: true,
} satisfies Prisma.AccountSelect;
type LoginAccount = Prisma.AccountGetPayload<{ select: typeof LOGIN_SELECT }>;

const REGISTER_OTP_PURPOSE = 'register-otp';
const RESET_TOKEN_TTL_MINUTES = 15;
const REGISTER_OTP_TTL_MINUTES = 5;
const REGISTER_IP_MAX_ATTEMPTS = 10;
const REGISTER_OTP_EMAIL_MAX_ATTEMPTS = 5;
/** Người đăng ký đang chờ trên màn hình nên không đợi hết 60 giây mặc định của MailTransport. */
const REGISTER_OTP_SEND_TIMEOUT_MS = 15_000;
const RECOVERY_FAILED_MESSAGE =
  'Thông tin tài khoản hoặc mã xác thực không chính xác. Nếu chưa kích hoạt Google Authenticator, hãy nhận liên kết qua email.';

@Injectable()
export class AuthService implements OnModuleDestroy {
  private readonly logger = new Logger(AuthService.name);
  private readonly totpEncryptionKey: string;
  private readonly appSecret: string;
  /** Hash của mật khẩu không ai biết, để đăng nhập bằng tài khoản không tồn tại cũng tốn một lần kiểm Argon2. */
  private decoyPasswordHash: Promise<string> | null = null;
  private readonly tokenRevocation: TokenRevocationService;
  private readonly loginRateLimit: LoginRateLimitService;
  private readonly googleTokens: GoogleTokenVerifier;
  private readonly refreshTokens: RefreshTokenService;
  /** Email khôi phục đang gửi nền, chờ xong trước khi tắt ứng dụng. */
  private readonly pendingRecoveryEmails = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Optional() tokenRevocation?: TokenRevocationService,
    @Optional() loginRateLimit?: LoginRateLimitService,
    @Optional() private readonly media?: MediaService,
    @Optional() private readonly mail?: MailTransport,
    @Optional() googleTokens?: GoogleTokenVerifier,
    @Optional() refreshTokens?: RefreshTokenService,
  ) {
    this.appSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.totpEncryptionKey =
      this.config.get<string>('TOTP_ENCRYPTION_KEY')?.trim() ||
      (isDevOrTestEnv()
        ? DEV_TOTP_ENCRYPTION_KEY
        : this.config.getOrThrow<string>('TOTP_ENCRYPTION_KEY'));
    this.tokenRevocation = tokenRevocation ?? new TokenRevocationService(prisma);
    this.loginRateLimit = loginRateLimit ?? new LoginRateLimitService(prisma);
    this.googleTokens = googleTokens ?? new GoogleTokenVerifier(config);
    this.refreshTokens = refreshTokens ?? new RefreshTokenService(prisma);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.pendingRecoveryEmails]);
  }

  /** Chuẩn hóa + kiểm tra thông tin cá nhân tự khai (họ tên, giới tính, ngày sinh). */
  private normalizePersonalInfo(dto: Partial<PersonalInfoDto>) {
    const displayName = dto.displayName?.trim().replace(/\s+/g, ' ') || null;
    if (displayName !== null && displayName.length < 2) {
      throw new BadRequestException('Họ và tên phải có ít nhất 2 ký tự');
    }
    if (displayName !== null && !isValidPersonName(displayName)) {
      throw new BadRequestException(PERSON_NAME_INVALID_MESSAGE);
    }

    let birthDate: Date | null = null;
    if (dto.birthDate) {
      birthDate = new Date(`${dto.birthDate.slice(0, 10)}T00:00:00.000Z`);
      if (Number.isNaN(birthDate.getTime())) {
        throw new BadRequestException('Ngày sinh không hợp lệ');
      }
      const today = new Date();
      if (birthDate.getTime() > today.getTime()) {
        throw new BadRequestException('Ngày sinh không được ở tương lai');
      }
      if (birthDate.getUTCFullYear() < 1900) {
        throw new BadRequestException('Năm sinh phải từ 1900 trở về sau');
      }
    }
    return { displayName, gender: dto.gender ?? null, birthDate };
  }

  /**
   * UC-01. Tạo tài khoản ngay, không qua mã xác minh; chưa liên kết gia phả => trạng thái "Người đăng ký".
   * Chỉ mở khi phát triển hoặc kiểm thử, nếu không thì bước xác minh OTP bị bỏ qua dễ dàng.
   */
  async register(dto: RegisterDto, clientIp?: string) {
    if (!isDevOrTestEnv()) {
      throw new ForbiddenException('Đăng ký cần xác minh mã 6 số. Vui lòng dùng trang đăng ký.');
    }
    const validated = await this.validateRegisterInput(dto, clientIp);
    const passwordHash = await hash(dto.password); // NFR-02: không lưu/log mật khẩu rõ
    return this.createLocalAccount({
      ...validated,
      passwordHash,
    });
  }

  /**
   * Bước 1 đăng ký có xác minh OTP 6 số: kiểm tra hợp lệ + trùng lặp, gửi mã, phát hành challengeToken (TTL 5 phút).
   * - Mã gửi qua email (MailTransport chọn Resend hoặc SMTP). Chưa có kênh gửi tới số điện thoại.
   * - Không gửi được thì báo lỗi, không phát hành challengeToken cho một mã mà người dùng không nhận được.
   * - Chỉ log và trả `devOtp` khi NODE_ENV là development/test VÀ REGISTER_OTP_DEV_PREVIEW=true.
   */
  async requestRegisterOtp(dto: RegisterDto, clientIp?: string) {
    const devPreview = this.isRegisterOtpPreviewEnabled();
    if (!devPreview && !this.hasRegisterOtpEmailChannel()) {
      throw new ServiceUnavailableException(
        'Máy chủ chưa cấu hình gửi mã xác minh nên chưa nhận đăng ký mới.',
      );
    }

    const { phone, email, displayName, gender, birthDate } = await this.validateRegisterInput(
      dto,
      clientIp,
    );
    if (!devPreview) this.assertRegisterOtpDeliverable(email);

    const existing = await this.prisma.account.findFirst({
      where: {
        OR: [{ phone }, ...(email ? [{ email }] : [])],
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Số điện thoại hoặc email đã được đăng ký');
    }

    const emailEntry: RateLimitEntry | null = email
      ? { key: `reg:mail:${email}`, maxAttempts: REGISTER_OTP_EMAIL_MAX_ATTEMPTS }
      : null;
    if (emailEntry) await this.reserveRegisterOtpEmail(emailEntry);

    const passwordHash = await hash(dto.password);
    const otp = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomUUID();
    const otpHash = this.hashRegisterOtp(challengeId, otp);

    const challengeToken = await this.jwt.signAsync(
      {
        purpose: REGISTER_OTP_PURPOSE,
        jti: challengeId,
        data: sealJson(
          {
            phone,
            email,
            displayName,
            gender,
            birthDate,
            passwordHash,
            otpHash,
          } satisfies RegisterOtpData,
          this.appSecret,
          REGISTER_OTP_PURPOSE,
        ),
      } satisfies RegisterOtpToken,
      { expiresIn: `${REGISTER_OTP_TTL_MINUTES}m` },
    );

    const channel = email ? 'EMAIL' : 'PHONE';
    const maskedTarget = email ? this.maskEmail(email) : this.maskPhone(phone);

    if (devPreview) {
      this.logger.log(`[RegisterOTP] ${maskedTarget} (${channel}) -> ${otp}`);
    }
    if (email && this.hasRegisterOtpEmailChannel()) {
      try {
        await this.sendRegisterOtpEmail(email, otp, displayName);
      } catch (err) {
        const code = (err as { code?: unknown } | null)?.code;
        this.logger.warn(
          `Không gửi được mã xác minh đăng ký (code=${typeof code === 'string' ? code : 'UNKNOWN'})`,
        );
        // Bản xem thử đã có `devOtp` nên vẫn đăng ký được khi máy cá nhân chưa bật Mailpit
        if (!devPreview) {
          // Chỉ trả lại lượt của email để người dùng không bị khóa oan theo hộp thư;
          // giữ nguyên lượt theo IP (reg:ip) để tránh lợi dụng email bị từ chối nhằm lách giới hạn IP / spam SMTP.
          if (emailEntry) {
            await this.loginRateLimit.releaseAttempt([emailEntry]).catch(() => undefined);
          }
          throw new ServiceUnavailableException(
            'Chưa gửi được mã xác minh. Vui lòng thử lại sau ít phút.',
          );
        }
      }
    }

    return {
      challengeToken,
      channel,
      maskedTarget,
      expiresInSeconds: REGISTER_OTP_TTL_MINUTES * 60,
      resendAfterSeconds: 60,
      ...(devPreview ? { devOtp: otp } : {}),
    };
  }

  /** Bước 2 đăng ký: xác minh mã OTP 6 số (tối đa 5 lần thử) và tạo tài khoản. */
  async verifyRegisterOtp(dto: VerifyRegisterOtpDto) {
    let token: RegisterOtpToken;
    try {
      token = await this.jwt.verifyAsync<RegisterOtpToken>(dto.challengeToken);
    } catch {
      throw new BadRequestException(
        'Mã xác minh đã hết hạn hoặc không hợp lệ. Vui lòng yêu cầu gửi lại mã mới.',
      );
    }

    const payload =
      token?.purpose === REGISTER_OTP_PURPOSE && token.jti && typeof token.data === 'string'
        ? openSealedJson<RegisterOtpData>(token.data, this.appSecret, REGISTER_OTP_PURPOSE)
        : null;
    if (!payload) {
      throw new BadRequestException('Phiên xác minh không hợp lệ.');
    }

    const attemptKey = `reg:otp:${token.jti}`;
    try {
      await this.loginRateLimit.reserveAttempt([{ key: attemptKey, maxAttempts: 5 }]);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        throw new HttpException(
          'Bạn đã nhập sai mã xác minh quá 5 lần. Vui lòng yêu cầu gửi lại mã mới.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw e;
    }

    const actualHex = this.hashRegisterOtp(token.jti, dto.code.trim());
    const expectedBuf = Buffer.from(payload.otpHash, 'hex');
    const actualBuf = Buffer.from(actualHex, 'hex');
    const matched =
      expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!matched) {
      throw new BadRequestException('Mã xác minh 6 số không đúng. Vui lòng kiểm tra lại.');
    }

    await this.loginRateLimit.reset([attemptKey]).catch(() => undefined);
    return this.createLocalAccount({
      phone: payload.phone,
      email: payload.email,
      displayName: payload.displayName,
      gender: payload.gender,
      birthDate: payload.birthDate ? new Date(payload.birthDate) : null,
      passwordHash: payload.passwordHash,
    });
  }

  private async validateRegisterInput(dto: RegisterDto, clientIp?: string) {
    if (clientIp) {
      // Giữ lượt nguyên tử theo IP (chống request đồng thời vượt hạn mức)
      try {
        await this.loginRateLimit.reserveAttempt([
          { key: `reg:ip:${clientIp}`, maxAttempts: REGISTER_IP_MAX_ATTEMPTS },
        ]);
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
          throw new HttpException(
            'Bạn đã tạo tài khoản quá nhiều lần trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        throw e;
      }
    }

    const phone = normalizeVnPhone(dto.phone);
    if (!phone) throw new BadRequestException('Số điện thoại không hợp lệ');
    const personal = this.normalizePersonalInfo(dto);
    if (!dto.password || !dto.password.trim()) {
      throw new BadRequestException('Mật khẩu không được chỉ chứa khoảng trắng');
    }

    return {
      phone,
      email: dto.email?.trim().toLowerCase() || null,
      displayName: personal.displayName,
      gender: personal.gender,
      birthDate: personal.birthDate,
    };
  }

  private async createLocalAccount(input: {
    phone: string;
    email: string | null;
    displayName: string | null;
    gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
    birthDate: Date | null;
    passwordHash: string;
  }) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const acc = await this.prisma.account.create({
          data: {
            phone: input.phone,
            email: input.email,
            displayName: input.displayName,
            passwordHash: input.passwordHash,
            accountCode: generateAccountCode(),
            gender: input.gender,
            birthDate: input.birthDate,
          },
        });
        return {
          id: acc.id,
          accountCode: acc.accountCode,
          displayName: acc.displayName ?? null,
          phone: acc.phone,
        };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          const target = String(e.meta?.target ?? '');
          if (target.includes('accountCode')) continue; // trùng mã ngẫu nhiên -> sinh lại
          throw new ConflictException('Số điện thoại hoặc email đã được đăng ký');
        }
        throw e;
      }
    }
    throw new ConflictException('Không tạo được mã tài khoản, thử lại');
  }

  /**
   * challengeToken nằm ở phía client. Dữ liệu trong đó đã mã hóa, nhưng mã vẫn băm kèm khóa của máy chủ:
   * băm SHA-256 không khóa thì chỉ cần thử 900.000 mã là tìm ra mã, không cần nhận email.
   */
  private hashRegisterOtp(challengeId: string, otp: string): string {
    return crypto
      .createHmac('sha256', this.appSecret)
      .update(`${REGISTER_OTP_PURPOSE}:${challengeId}:${otp}`)
      .digest('hex');
  }

  private isRegisterOtpPreviewEnabled(): boolean {
    const flag =
      this.config.get<string>('REGISTER_OTP_DEV_PREVIEW')?.trim() ??
      process.env.REGISTER_OTP_DEV_PREVIEW?.trim();
    return isDevOrTestEnv() && flag === 'true';
  }

  private hasRegisterOtpEmailChannel(): boolean {
    return !!this.mail?.hasChannel();
  }

  private assertRegisterOtpDeliverable(email: string | null): void {
    if (!this.hasRegisterOtpEmailChannel()) {
      throw new ServiceUnavailableException(
        'Máy chủ chưa cấu hình gửi mã xác minh nên chưa nhận đăng ký mới.',
      );
    }
    if (!email) {
      throw new BadRequestException(
        'Hệ thống chưa gửi được mã qua tin nhắn. Vui lòng nhập email để nhận mã xác minh.',
      );
    }
  }

  /** Mỗi hộp thư nhận tối đa 5 mã trong 15 phút, dù yêu cầu đến từ nhiều IP. */
  private async reserveRegisterOtpEmail(entry: RateLimitEntry): Promise<void> {
    try {
      await this.loginRateLimit.reserveAttempt([entry]);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        throw new HttpException(
          'Email này đã được gửi mã quá nhiều lần. Vui lòng thử lại sau 15 phút.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw e;
    }
  }

  private maskPhone(phone: string): string {
    if (phone.length <= 6) return phone;
    return `${phone.slice(0, 3)}****${phone.slice(-3)}`;
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    if (!domain) return email;
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }

  private async sendRegisterOtpEmail(
    email: string,
    otp: string,
    displayName: string | null,
  ): Promise<void> {
    const subject = `[Gia Phả Số] Mã xác minh đăng ký: ${otp}`;
    const text = `Xin chào ${displayName ?? 'bạn'},\n\nMã xác minh đăng ký tài khoản Gia Phả Số của bạn là: ${otp}\nMã có hiệu lực trong ${REGISTER_OTP_TTL_MINUTES} phút.`;

    await this.mail!.send(
      {
        to: email,
        subject,
        text,
        messageId: `<register-otp-${crypto.randomUUID()}@giapha.local>`,
      },
      { timeoutMs: REGISTER_OTP_SEND_TIMEOUT_MS },
    );
  }

  private toRateLimitKey(rawKey: string): string {
    if (rawKey.startsWith('id:') || rawKey.startsWith('acc:') || rawKey.startsWith('ip:')) {
      return rawKey;
    }
    return `id:${rawKey.trim().toLowerCase()}`;
  }

  async checkLoginRateLimit(identifierKey: string) {
    await this.loginRateLimit.assertAllowed([this.toRateLimitKey(identifierKey)]);
  }

  async recordLoginFailure(
    identifierKey: string,
    maxAttempts = LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS,
  ) {
    await this.loginRateLimit.recordFailure([
      { key: this.toRateLimitKey(identifierKey), maxAttempts },
    ]);
  }

  async resetLoginRateLimit(identifierKey: string) {
    await this.loginRateLimit.reset([this.toRateLimitKey(identifierKey)]);
  }

  /**
   * Cấp access token cho mọi luồng đăng nhập, kèm `jti` ngẫu nhiên để mỗi phiên có JWT riêng:
   * hai phiên cùng tài khoản cấp trong cùng một giây không trùng token, nên đăng xuất (thu hồi theo hash
   * token) một phiên không làm mất phiên còn lại.
   */
  private issueAccessToken(account: Pick<Account, 'id' | 'sessionVersion'>): Promise<string> {
    const payload: AccessTokenPayload = { sub: account.id, sv: account.sessionVersion };
    return this.jwt.signAsync(payload, { jwtid: crypto.randomUUID() });
  }

  /** UC-02 / FR-02 / NFR-02: Đăng xuất và lưu hash JWT vào kho chia sẻ để thu hồi ngay ở mọi instance */
  async logout(token: string) {
    const decoded = this.jwt.decode(token) as { exp?: number } | null;
    await this.tokenRevocation.revoke(token, decoded?.exp);
    return { success: true, message: 'Đăng xuất thành công' };
  }

  /** Cấp refresh token dài hạn (lưu SHA-256 hash) cho phiên đăng nhập mới. */
  issueRefreshSession(accountId: string, meta?: RefreshTokenMeta) {
    return this.refreshTokens.issue(accountId, meta);
  }

  /** Xoay vòng refresh token và cấp access token mới cho người dùng. */
  async refreshSession(rawToken: string, meta?: Pick<RefreshTokenMeta, 'ipAddress' | 'userAgent'>) {
    const rotated = await this.refreshTokens.rotate(rawToken, meta);
    const accessToken = await this.issueAccessToken(rotated.account);
    return {
      accessToken,
      user: {
        id: rotated.account.id,
        accountCode: rotated.account.accountCode,
        phone: rotated.account.phone,
        email: rotated.account.email,
      },
      refreshToken: rotated.rawToken,
      refreshTtlMs: rotated.ttlMs,
    };
  }

  /** Thu hồi một refresh token theo giá trị raw (dùng khi đăng xuất). */
  revokeRefreshToken(rawToken: string) {
    return this.refreshTokens.revokeByRawToken(rawToken);
  }

  /** Thu hồi toàn bộ refresh token đang hiệu lực của một tài khoản. */
  revokeAllRefreshTokens(accountId: string) {
    return this.refreshTokens.revokeAllForAccount(accountId);
  }

  /** UC-02. Đăng nhập bằng Số điện thoại hoặc Email (CSDL v1.2 §6.2) */
  async login(dto: LoginDto, clientIp?: string) {
    const rawIdentifier = (dto.identifier ?? dto.phone ?? '').trim();
    if (!rawIdentifier) {
      throw new BadRequestException('Vui lòng nhập số điện thoại hoặc email');
    }

    let normalizedKey = rawIdentifier.toLowerCase();
    let acc: LoginAccount | null = null;
    if (rawIdentifier.includes('@')) {
      acc = await this.prisma.account.findUnique({
        where: { email: rawIdentifier.toLowerCase() },
        select: LOGIN_SELECT,
      });
    } else {
      const phone = normalizeVnPhone(rawIdentifier);
      if (phone) {
        normalizedKey = phone;
        acc = await this.prisma.account.findUnique({ where: { phone }, select: LOGIN_SELECT });
      }
    }

    const normalizedIp = clientIp?.trim();
    const idKey = `id:${normalizedKey}`;
    const accKey = acc ? `acc:${acc.id}` : null;
    const ipKey = normalizedIp ? `ip:${normalizedIp}` : null;

    // NFR-02 / B1-05: Giữ lượt thử nguyên tử trên DB theo định danh, tài khoản và IP client TRƯỚC khi
    // kiểm tra mật khẩu, để các request đồng thời không cùng vượt qua giới hạn trước khi bộ đếm cập nhật
    const ipEntry = ipKey
      ? { key: ipKey, maxAttempts: LoginRateLimitService.IP_MAX_ATTEMPTS }
      : null;
    await this.loginRateLimit.reserveAttempt([
      { key: idKey, maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS },
      ...(accKey
        ? [{ key: accKey, maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS }]
        : []),
      ...(ipEntry ? [ipEntry] : []),
    ]);

    // Luôn kiểm Argon2 một lần, nếu không thời gian phản hồi cho biết số điện thoại/email nào đã đăng ký
    const localHash = acc?.authType === 'LOCAL' ? acc.passwordHash : null;
    const matched = await verify(localHash ?? (await this.getDecoyPasswordHash()), dto.password);

    if (!acc || !localHash || !matched) {
      // Lượt thất bại đã được tính khi giữ lượt ở trên
      throw new UnauthorizedException('Sai số điện thoại/email hoặc mật khẩu');
    }

    if (acc.status === 'LOCKED') {
      throw new UnauthorizedException('Tài khoản đã bị khóa');
    }
    if (acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản không ở trạng thái hoạt động');
    }

    // Đăng nhập thành công -> xóa bộ đếm của định danh & tài khoản; bộ đếm IP không bị xóa (tránh lách spray)
    // mà chỉ trả lại lượt vừa giữ, để IP vẫn chỉ đếm các lần thất bại
    const keysToReset = [idKey];
    if (accKey) keysToReset.push(accKey);
    if (acc.phone) keysToReset.push(`id:${acc.phone}`);
    if (acc.email) keysToReset.push(`id:${acc.email.toLowerCase()}`);
    await this.loginRateLimit.reset(keysToReset);
    if (ipEntry) {
      await this.loginRateLimit.releaseAttempt([ipEntry]);
    }

    return {
      accessToken: await this.issueAccessToken(acc),
      user: {
        id: acc.id,
        accountCode: acc.accountCode,
        phone: acc.phone,
        email: acc.email,
      },
    };
  }

  private getDecoyPasswordHash(): Promise<string> {
    this.decoyPasswordHash ??= hash(crypto.randomUUID());
    return this.decoyPasswordHash;
  }

  /**
   * CSDL v1.2 §6.2: Xác thực qua Google Sign-In (OpenID Connect với claim google_sub).
   * Mỗi IP có hạn mức lượt thất bại; lượt thành công hoặc lỗi do máy chủ được trả lại.
   */
  async googleLogin(dto: GoogleLoginDto, clientIp?: string) {
    const ipEntries: RateLimitEntry[] = clientIp
      ? [{ key: `google:ip:${clientIp}`, maxAttempts: LoginRateLimitService.IP_MAX_ATTEMPTS }]
      : [];
    try {
      await this.loginRateLimit.reserveAttempt(ipEntries);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        throw new HttpException(
          'Đăng nhập bằng Google thất bại quá nhiều lần. Vui lòng thử lại sau 15 phút.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw e;
    }

    try {
      const result = await this.signInWithGoogle(dto);
      await this.loginRateLimit.releaseAttempt(ipEntries);
      return result;
    } catch (e) {
      if (!(e instanceof HttpException) || e instanceof ServiceUnavailableException) {
        await this.loginRateLimit.releaseAttempt(ipEntries).catch(() => undefined);
      }
      throw e;
    }
  }

  private async signInWithGoogle(dto: GoogleLoginDto) {
    const { sub: googleSub, email: googleEmail } = await this.googleTokens.verify(dto.idToken);

    // 1. Kiểm tra tài khoản đã liên kết googleSub này chưa
    let acc: LoginAccount | null = await this.prisma.account.findUnique({
      where: { googleSub },
      select: LOGIN_SELECT,
    });

    if (acc) {
      if (acc.status !== 'ACTIVE') {
        throw new UnauthorizedException('Tài khoản đã bị khóa');
      }
      return {
        accessToken: await this.issueAccessToken(acc),
        user: {
          id: acc.id,
          accountCode: acc.accountCode,
          phone: acc.phone,
          email: acc.email,
        },
      };
    }

    // 2. Kiểm tra nếu email đã đăng ký tài khoản nội bộ trước đó
    if (googleEmail) {
      const existingEmailAcc = await this.prisma.account.findUnique({
        where: { email: googleEmail },
        select: { id: true },
      });
      if (existingEmailAcc) {
        throw new ConflictException(
          'Email này đã được sử dụng bởi tài khoản nội bộ khác. Vui lòng đăng nhập bằng mật khẩu.',
        );
      }
    }

    // 3. Nếu là tài khoản Google mới hoàn toàn: kiểm tra số điện thoại (bắt buộc theo FR-01)
    if (!dto.phone) {
      return {
        needPhone: true,
        email: googleEmail,
        googleSub,
        message: 'Tài khoản Google mới cần cung cấp số điện thoại để hoàn tất đăng ký.',
      };
    }

    const phone = normalizeVnPhone(dto.phone);
    if (!phone) {
      throw new BadRequestException('Số điện thoại không hợp lệ');
    }

    const existingPhone = await this.prisma.account.findUnique({
      where: { phone },
      select: { id: true },
    });
    if (existingPhone) {
      throw new ConflictException('Số điện thoại này đã được đăng ký cho một tài khoản khác');
    }

    // 4. Tạo tài khoản Google mới
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        acc = await this.prisma.account.create({
          data: {
            phone,
            email: googleEmail ?? null,
            passwordHash: null, // Tài khoản Google không có mật khẩu nội bộ
            authType: AuthType.GOOGLE,
            googleSub,
            accountCode: generateAccountCode(),
          },
          select: LOGIN_SELECT,
        });
        break;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          const target = String(e.meta?.target ?? '');
          if (target.includes('accountCode')) continue;
          throw new ConflictException('Số điện thoại hoặc thông tin Google đã tồn tại');
        }
        throw e;
      }
    }

    if (!acc) {
      throw new ConflictException('Không thể khởi tạo tài khoản, vui lòng thử lại');
    }

    return {
      accessToken: await this.issueAccessToken(acc),
      user: {
        id: acc.id,
        accountCode: acc.accountCode,
        phone: acc.phone,
        email: acc.email,
      },
    };
  }

  /** UC-03. Đổi mật khẩu chủ động khi đang đăng nhập (FR-51) */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const acc = await this.prisma.account.findUnique({
      where: { id: userId },
      select: LOGIN_SELECT,
    });

    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản không hợp lệ hoặc đã bị khóa');
    }

    if (acc.authType !== 'LOCAL' || !acc.passwordHash) {
      throw new BadRequestException('Tài khoản đăng nhập qua bên thứ ba không hỗ trợ đổi mật khẩu nội bộ');
    }

    await this.assertCurrentPassword(acc.id, acc.passwordHash, dto.oldPassword);

    const newPasswordHash = await hash(dto.newPassword);
    const updated = await this.prisma.$transaction((tx) =>
      this.replacePasswordInTx(tx, userId, newPasswordHash),
    );

    return {
      success: true,
      message: 'Đổi mật khẩu thành công. Các thiết bị khác đã được đăng xuất.',
      accessToken: await this.issueAccessToken(updated),
    };
  }

  /**
   * Xác nhận chính chủ trước thao tác nhạy cảm. Có phiên đăng nhập chưa đủ, vì phiên có thể bị lấy cắp
   * hoặc để quên trên máy dùng chung; giới hạn 5 lần sai để không dùng được chỗ này mà dò mật khẩu.
   */
  private async assertCurrentPassword(
    accountId: string,
    passwordHash: string,
    password: string,
  ): Promise<void> {
    const entry: RateLimitEntry = {
      key: `reauth:acc:${accountId}`,
      maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS,
    };
    await this.loginRateLimit.reserveAttempt([entry]);
    if (!(await verify(passwordHash, password))) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    }
    await this.loginRateLimit.reset([entry.key]);
  }

  /**
   * Cập nhật thông tin cá nhân tự khai của chính tài khoản đang đăng nhập.
   * Không đụng tới hồ sơ phả hệ: thay đổi trên cây vẫn phải qua đề nghị cập nhật (BR-01).
   */
  async updatePersonalInfo(userId: string, dto: PersonalInfoDto) {
    const personal = this.normalizePersonalInfo(dto);
    const acc = await this.prisma.account.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản không hợp lệ hoặc đã bị khóa');
    }
    const updated = await this.prisma.account.update({
      where: { id: userId },
      data: personal,
      select: { displayName: true, gender: true, birthDate: true },
    });
    return {
      success: true,
      message: 'Đã cập nhật thông tin cá nhân',
      data: {
        displayName: updated.displayName,
        gender: updated.gender,
        birthDate: updated.birthDate ? updated.birthDate.toISOString().slice(0, 10) : null,
      },
    };
  }

  /**
   * Trả URL ảnh đại diện tài khoản (Account.avatarMedia) và ảnh chân dung hồ sơ phả hệ (MemberProfile.portraitMedia).
   * Độc lập nhau: avatar dùng cho mạng xã hội (bảng tin, bình luận, header); portrait dùng cho cây gia phả.
   */
  async getAccountAvatarUrls(
    userId: string,
  ): Promise<{ avatarUrl: string | null; portraitUrl: string | null }> {
    if (!this.media) return { avatarUrl: null, portraitUrl: null };
    const acc = await this.prisma.account.findUnique({
      where: { id: userId },
      select: {
        avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        profile: {
          select: {
            status: true,
            portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
          },
        },
      },
    });
    if (!acc) return { avatarUrl: null, portraitUrl: null };

    const isRemoved = acc.profile?.status === MemberStatus.REMOVED;
    if (isRemoved) {
      return { avatarUrl: null, portraitUrl: null };
    }

    const safeResolve = async (
      asset: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null | undefined,
      label: string,
    ): Promise<string | null> => {
      if (!asset) return null;
      try {
        const urls = await this.media!.resolveSignedUrls(asset);
        return urls?.thumbnailUrl ?? urls?.url ?? null;
      } catch (err) {
        this.logger.warn(
          `Không thể ký URL ${label} cho tài khoản ${userId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      }
    };

    const [avatarUrl, portraitUrl] = await Promise.all([
      safeResolve(acc.avatarMedia, 'ảnh đại diện'),
      safeResolve(acc.profile?.portraitMedia, 'ảnh chân dung'),
    ]);

    return { avatarUrl, portraitUrl };
  }

  /**
   * Cập nhật hoặc gỡ ảnh đại diện tài khoản (độc lập với ảnh chân dung trên cây gia phả, không cần qua duyệt).
   */
  async updateAvatar(userId: string, dto: UpdateAvatarDto) {
    if (dto.mediaId === undefined) {
      throw new BadRequestException(
        'Thiếu trường mediaId (truyền UUID hợp lệ để cập nhật hoặc null để gỡ ảnh)',
      );
    }

    const acc = await this.prisma.account.findUnique({
      where: { id: userId },
      select: { id: true, status: true },
    });
    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản không hợp lệ hoặc đã bị khóa');
    }

    if (dto.mediaId === null) {
      await this.prisma.account.update({
        where: { id: userId },
        data: { avatarMediaId: null },
      });
      return {
        success: true,
        message: 'Đã gỡ ảnh đại diện tài khoản',
        data: { avatarMediaId: null, avatarUrl: null },
      };
    }

    const mediaId = dto.mediaId;
    const asset = await this.prisma.$transaction(async (tx) => {
      const locked = await lockMediaForAttach(tx, mediaId);
      if (!locked || locked.status !== MediaStatus.READY) {
        throw new BadRequestException('Tệp ảnh chưa sẵn sàng hoặc không tồn tại');
      }
      if (locked.uploaderId !== userId) {
        throw new ForbiddenException('Bạn chỉ có thể dùng ảnh do chính mình tải lên');
      }
      if (locked.kind !== MediaKind.IMAGE) {
        throw new BadRequestException('Ảnh đại diện tài khoản phải là tệp ảnh');
      }
      assertNotVoucher(locked);

      if (typeof tx.mediaAsset?.findUnique === 'function') {
        const usage = await tx.mediaAsset.findUnique({
          where: { id: locked.id },
          select: {
            profilePortrait: { select: { id: true } },
            _count: { select: { attachments: true } },
          },
        });
        if (usage?.profilePortrait) {
          throw new ConflictException(
            'Tệp này đang được dùng làm ảnh chân dung hồ sơ, vui lòng tải ảnh đại diện riêng',
          );
        }
        if ((usage?._count?.attachments ?? 0) > 0) {
          throw new ConflictException(
            'Tệp này đang được đính kèm trong bài viết hoặc chứng từ, vui lòng tải ảnh đại diện riêng',
          );
        }
      }

      if (typeof tx.profileUpdateRequest?.count === 'function') {
        const pendingCount = await tx.profileUpdateRequest.count({
          where: pendingProfileRequestMediaWhere(locked.id),
        });
        if (pendingCount > 0) {
          throw new ConflictException(
            'Tệp này đang nằm trong một đề nghị cập nhật hồ sơ chờ duyệt, vui lòng tải ảnh đại diện riêng',
          );
        }
      }

      await tx.account.update({
        where: { id: userId },
        data: { avatarMediaId: locked.id },
      });

      return locked;
    });

    let avatarUrl: string | null = null;
    if (this.media) {
      try {
        const urls = await this.media.resolveSignedUrls(asset);
        avatarUrl = urls?.thumbnailUrl ?? urls?.url ?? null;
      } catch (err) {
        this.logger.warn(
          `Không thể ký URL ảnh đại diện sau khi cập nhật cho tài khoản ${userId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      success: true,
      message: 'Đã cập nhật ảnh đại diện tài khoản',
      data: {
        avatarMediaId: asset.id,
        avatarUrl,
      },
    };
  }

  /**
   * UC-03 / CSDL v1.2 §6.2: Khởi tạo thiết lập Google Authenticator (TOTP).
   * Phải nhập lại mật khẩu, kể cả lần đầu: ai gắn được ứng dụng của mình vào tài khoản thì dùng luôn
   * luồng quên mật khẩu để chiếm tài khoản đó.
   */
  async setupTotp(userId: string, dto: SetupTotpDto) {
    const acc = await this.prisma.account.findUnique({
      where: { id: userId },
      select: LOGIN_SELECT,
    });

    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản không hợp lệ');
    }

    if (acc.authType !== 'LOCAL' || !acc.passwordHash) {
      throw new BadRequestException('Chức năng chỉ dành cho tài khoản đăng ký nội bộ');
    }

    await this.assertCurrentPassword(acc.id, acc.passwordHash, dto.currentPassword);

    const secret = generateTotpSecret();
    const secretEncrypted = encryptTotpSecret(secret, this.totpEncryptionKey);

    await this.prisma.totpCredential.upsert({
      where: { accountId: userId },
      update: {
        secretEncrypted,
        verified: false,
        lastTimeStep: null,
      },
      create: {
        accountId: userId,
        secretEncrypted,
        verified: false,
      },
    });

    const accountName = acc.phone || acc.email || acc.accountCode;
    const uri = getTotpUri(accountName, 'GiaPhaSo', secret);

    return {
      secret,
      uri,
      message: 'Vui lòng quét mã QR vào ứng dụng Google Authenticator và xác nhận mã 6 số để kích hoạt.',
    };
  }

  /**
   * UC-03 / CSDL v1.2 §6.2: Xác thực mã 6 số lần đầu để kích hoạt Google Authenticator.
   */
  async verifyTotpSetup(userId: string, dto: VerifyTotpSetupDto) {
    const totp = await this.prisma.totpCredential.findUnique({
      where: { accountId: userId },
    });

    if (!totp) {
      throw new BadRequestException('Chưa tạo yêu cầu thiết lập Google Authenticator');
    }

    if (!(await this.consumeTotpCode(totp, dto.code))) {
      throw new BadRequestException('Mã xác thực không chính xác hoặc đã hết hạn');
    }

    return {
      success: true,
      message: 'Kích hoạt Google Authenticator thành công. Bạn có thể sử dụng ứng dụng để khôi phục mật khẩu khi cần.',
    };
  }

  /**
   * UC-03 / CSDL v1.2 §6.2: Quên mật khẩu - Xác thực mã Google Authenticator (TOTP).
   * Mọi trường hợp thất bại trả cùng một thông báo để không lộ tài khoản có tồn tại hay không.
   */
  async forgotPasswordVerifyTotp(dto: ForgotPasswordVerifyTotpDto, clientIp?: string) {
    const identifier = this.normalizeIdentifier(dto.identifier);
    const identifierKey = `recover:totp:id:${identifier.key}`;
    const ipEntry = clientIp
      ? {
          key: `recover:totp:ip:${clientIp}`,
          maxAttempts: LoginRateLimitService.IP_MAX_ATTEMPTS,
        }
      : null;
    // Mã chỉ có 6 số: phải giới hạn số lần thử trước khi kiểm tra
    await this.reserveRecoveryAttempt([
      { key: identifierKey, maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS },
      ...(ipEntry ? [ipEntry] : []),
    ]);

    const acc = await this.findRecoverableAccount(identifier.where);
    if (!acc) throw new BadRequestException(RECOVERY_FAILED_MESSAGE);

    const totp = await this.prisma.totpCredential.findUnique({
      where: { accountId: acc.id },
    });
    if (!totp || !totp.verified) throw new BadRequestException(RECOVERY_FAILED_MESSAGE);

    // Giới hạn thêm theo tài khoản, vì cùng một tài khoản có thể nhập bằng SĐT hoặc email
    const accountKey = `recover:totp:acc:${acc.id}`;
    await this.reserveRecoveryAttempt([
      { key: accountKey, maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS },
    ]);

    if (!(await this.consumeTotpCode(totp, dto.code))) {
      throw new BadRequestException(RECOVERY_FAILED_MESSAGE);
    }
    await this.loginRateLimit.reset([identifierKey, accountKey]);
    if (ipEntry) {
      await this.loginRateLimit.releaseAttempt([ipEntry]);
    }

    return {
      resetToken: await this.createPasswordResetToken(acc.id),
      expiresInMinutes: RESET_TOKEN_TTL_MINUTES,
      message: `Xác thực Google Authenticator thành công. Vui lòng đặt mật khẩu mới với token này trong vòng ${RESET_TOKEN_TTL_MINUTES} phút.`,
    };
  }

  /**
   * Kiểm mã 6 số và dùng luôn mã đó. Bước thời gian được ghi bằng một lệnh có điều kiện, nên hai yêu cầu
   * cùng gửi một mã thì chỉ một yêu cầu thành công. Khóa vừa bị thay giữa chừng cũng coi như mã sai.
   */
  private async consumeTotpCode(totp: TotpCredential, code: string): Promise<boolean> {
    const opened = this.openTotpSecret(totp);
    if (!opened) return false;
    const { valid, timeStep } = verifyTotp(opened.secret, code, totp.lastTimeStep);
    if (!valid) return false;

    const { count } = await this.prisma.totpCredential.updateMany({
      where: {
        id: totp.id,
        secretEncrypted: totp.secretEncrypted,
        OR: [{ lastTimeStep: null }, { lastTimeStep: { lt: timeStep } }],
      },
      data: {
        verified: true,
        lastTimeStep: timeStep,
        ...(opened.usedOldKey
          ? { secretEncrypted: encryptTotpSecret(opened.secret, this.totpEncryptionKey) }
          : {}),
      },
    });
    return count === 1;
  }

  /**
   * Bản trước mã hóa bằng JWT_ACCESS_SECRET khi chưa đặt TOTP_ENCRYPTION_KEY. Khóa cũ chỉ dùng để đọc,
   * rồi mã hóa lại bằng khóa mới ở lần dùng kế tiếp, để người đã kích hoạt không phải thiết lập lại.
   */
  private openTotpSecret(totp: TotpCredential): { secret: string; usedOldKey: boolean } | null {
    for (const key of [this.totpEncryptionKey, this.appSecret]) {
      try {
        const secret = decryptTotpSecret(totp.secretEncrypted, key);
        return { secret, usedOldKey: key !== this.totpEncryptionKey };
      } catch {
        // Sai khóa: thử khóa kế tiếp
      }
    }
    this.logger.error(
      `Không giải mã được khóa Google Authenticator (credential ${totp.id}); kiểm tra TOTP_ENCRYPTION_KEY`,
    );
    return null;
  }

  /**
   * UC-03: Quên mật khẩu - gửi liên kết đặt lại mật khẩu dùng một lần qua email của tài khoản.
   * Tra cứu tài khoản và gửi email chạy nền, nên nội dung và thời gian phản hồi như nhau dù tài khoản
   * có tồn tại hay không. Email gửi thẳng, không qua hàng đợi, để CSDL chỉ giữ hash của token.
   */
  async forgotPasswordRequestEmail(dto: ForgotPasswordRequestEmailDto, clientIp?: string) {
    if (!this.mail?.isConfigured()) {
      throw new ServiceUnavailableException(
        'Máy chủ chưa cấu hình gửi email. Vui lòng khôi phục bằng Google Authenticator.',
      );
    }
    const identifier = this.normalizeIdentifier(dto.identifier);
    await this.reserveRecoveryAttempt([
      { key: `recover:mail:id:${identifier.key}`, maxAttempts: 3 },
      ...(clientIp ? [{ key: `recover:mail:ip:${clientIp}`, maxAttempts: 10 }] : []),
    ]);

    const work = this.sendPasswordResetEmail(identifier.where)
      .catch((err: unknown) => {
        const code = (err as { code?: unknown } | null)?.code;
        this.logger.warn(
          `Không gửi được email khôi phục mật khẩu (code=${typeof code === 'string' ? code : 'UNKNOWN'})`,
        );
      })
      .finally(() => this.pendingRecoveryEmails.delete(work));
    this.pendingRecoveryEmails.add(work);

    return {
      success: true,
      expiresInMinutes: RESET_TOKEN_TTL_MINUTES,
      message: `Nếu tài khoản tồn tại và có email, liên kết đặt lại mật khẩu đã được gửi. Liên kết có hiệu lực trong ${RESET_TOKEN_TTL_MINUTES} phút.`,
    };
  }

  /**
   * UC-03 / CSDL v1.2 §6.2: Đặt lại mật khẩu mới bằng resetToken hợp lệ.
   */
  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = this.hashResetToken(dto.resetToken.trim());

    const resetReq = await this.prisma.passwordResetRequest.findUnique({
      where: { tokenHash },
      include: { account: { select: { id: true, phone: true, email: true, status: true } } },
    });

    if (!resetReq || resetReq.usedAt || resetReq.expiresAt < new Date()) {
      throw this.invalidResetToken();
    }

    if (resetReq.account.status !== 'ACTIVE') {
      throw new BadRequestException('Tài khoản đã bị khóa');
    }

    const newPasswordHash = await hash(dto.newPassword);

    await this.prisma.$transaction(async (tx) => {
      // Giành token trước: hai request dùng cùng token thì chỉ một request đổi được mật khẩu
      const claimed = await tx.passwordResetRequest.updateMany({
        where: { id: resetReq.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw this.invalidResetToken();
      await this.replacePasswordInTx(tx, resetReq.accountId, newPasswordHash);
    });

    // Người quên mật khẩu thường đã bị chặn vì nhập sai nhiều lần: mở lại để đăng nhập và xác thực lại ngay
    const { id, phone, email } = resetReq.account;
    await this.loginRateLimit.reset([
      `acc:${id}`,
      `reauth:acc:${id}`,
      `id:${phone}`,
      ...(email ? [`id:${email.toLowerCase()}`] : []),
    ]);

    return {
      success: true,
      message:
        'Đặt lại mật khẩu mới thành công! Mọi thiết bị đã được đăng xuất, hãy đăng nhập bằng mật khẩu mới.',
    };
  }

  private invalidResetToken(): BadRequestException {
    return new BadRequestException(
      'Mã khôi phục không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại.',
    );
  }

  /** Đổi mật khẩu, kết thúc mọi phiên đã cấp và hủy các liên kết/mã khôi phục chưa dùng. */
  private async replacePasswordInTx(
    tx: Prisma.TransactionClient,
    accountId: string,
    passwordHash: string,
  ) {
    await tx.passwordResetRequest.updateMany({
      where: { accountId, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (this.prisma.refreshToken && tx.refreshToken?.updateMany) {
      await tx.refreshToken.updateMany({
        where: { accountId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return tx.account.update({
      where: { id: accountId },
      data: { passwordHash, sessionVersion: { increment: 1 } },
      select: { id: true, sessionVersion: true },
    });
  }

  private normalizeIdentifier(raw: string): {
    key: string;
    where: Prisma.AccountWhereUniqueInput | null;
  } {
    const value = raw.trim().toLowerCase();
    if (value.includes('@')) return { key: value, where: { email: value } };
    const phone = normalizeVnPhone(value);
    return phone ? { key: phone, where: { phone } } : { key: value, where: null };
  }

  /** Chỉ tài khoản nội bộ đang hoạt động mới có mật khẩu để khôi phục. */
  private async findRecoverableAccount(
    where: Prisma.AccountWhereUniqueInput | null,
  ): Promise<Pick<Account, 'id' | 'email' | 'displayName'> | null> {
    if (!where) return null;
    const acc = await this.prisma.account.findUnique({
      where,
      select: { id: true, email: true, displayName: true, status: true, authType: true },
    });
    return acc && acc.status === 'ACTIVE' && acc.authType === AuthType.LOCAL ? acc : null;
  }

  private async reserveRecoveryAttempt(entries: RateLimitEntry[]): Promise<void> {
    try {
      await this.loginRateLimit.reserveAttempt(entries);
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        throw new HttpException(
          'Bạn đã thử khôi phục mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw e;
    }
  }

  private hashResetToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /** Tạo token khôi phục dùng một lần; yêu cầu cũ chưa dùng của tài khoản hết hiệu lực. */
  private async createPasswordResetToken(accountId: string): Promise<string> {
    const resetToken = crypto.randomBytes(32).toString('hex');
    await this.prisma.$transaction([
      this.prisma.passwordResetRequest.updateMany({
        where: { accountId, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.passwordResetRequest.create({
        data: {
          accountId,
          tokenHash: this.hashResetToken(resetToken),
          expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60 * 1000),
        },
      }),
    ]);
    return resetToken;
  }

  private async sendPasswordResetEmail(
    where: Prisma.AccountWhereUniqueInput | null,
  ): Promise<void> {
    const acc = await this.findRecoverableAccount(where);
    if (!acc?.email) return;
    // Cùng một hộp thư không nhận quá 3 email dù yêu cầu bằng SĐT hay email
    try {
      await this.loginRateLimit.reserveAttempt([
        { key: `recover:mail:acc:${acc.id}`, maxAttempts: 3 },
      ]);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        return;
      }
      throw err;
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const created = await this.prisma.passwordResetRequest.create({
      data: {
        accountId: acc.id,
        tokenHash: this.hashResetToken(resetToken),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 1000 * 60),
      },
      select: { id: true, createdAt: true },
    });
    // Token nằm sau dấu # nên trình duyệt không gửi lên máy chủ và không lọt vào log truy cập
    const link = `${this.webOrigin()}/forgot-password#token=${resetToken}`;
    try {
      await this.mail!.send({
        to: acc.email,
        subject: '[Gia Phả Số] Đặt lại mật khẩu',
        text: [
          `Xin chào ${acc.displayName ?? 'bạn'},`,
          `Mở liên kết sau để đặt mật khẩu mới. Liên kết dùng một lần và có hiệu lực trong ${RESET_TOKEN_TTL_MINUTES} phút:`,
          link,
          'Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không thay đổi.',
        ].join('\n\n'),
        messageId: `<password-reset-${crypto.randomUUID()}@giapha.local>`,
      });
    } catch (err) {
      await this.prisma.passwordResetRequest
        .updateMany({
          where: { id: created.id, usedAt: null },
          data: { usedAt: new Date() },
        })
        .catch(() => undefined);
      throw err;
    }
    // Chỉ hủy yêu cầu tạo trước: hai email gửi chồng nhau mà hủy lẫn nhau thì không liên kết nào dùng được
    await this.prisma.passwordResetRequest.updateMany({
      where: { accountId: acc.id, usedAt: null, createdAt: { lt: created.createdAt } },
      data: { usedAt: new Date() },
    });
  }

  private webOrigin(): string {
    return parseWebOrigins(this.config.get<string>('WEB_ORIGIN'))[0] ?? DEFAULT_WEB_ORIGIN;
  }
}
