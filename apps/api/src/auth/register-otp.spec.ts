import { randomInt } from 'node:crypto';
import { HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { MailTransport } from '../notifications/mail.transport';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { GoogleTokenVerifier } from './google-token-verifier.service';
import { LoginRateLimitService } from './login-rate-limit.service';
import { TokenRevocationService } from './token-revocation.service';

const JWT_SECRET = 'test-jwt-secret-very-secure-12345678';
const PASSWORD = 'MatKhau@12345';
const ENV_KEYS = ['NODE_ENV', 'REGISTER_OTP_DEV_PREVIEW', 'RESEND_API_KEY'] as const;

describe('Đăng ký bằng mã xác minh và giới hạn đăng nhập Google', () => {
  const run = String(randomInt(1000, 10_000));
  const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const mail = {
    isConfigured: jest.fn(() => true),
    send: jest.fn(async (_input: { to: string; text: string }) => undefined),
    discardTransporter: jest.fn(),
  };
  let moduleRef: TestingModule;
  let service: AuthService;
  let prisma: PrismaService;
  let jwt: JwtService;
  let google: GoogleTokenVerifier;
  let counter = 0;

  function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
    for (const key of ENV_KEYS) {
      if (values[key] === undefined) delete process.env[key];
      else process.env[key] = values[key];
    }
  }

  function newMember(withEmail = true) {
    counter += 1;
    const suffix = String(counter).padStart(2, '0');
    return {
      displayName: 'Người Đăng Ký',
      phone: `0941${run}${suffix}`,
      password: PASSWORD,
      ...(withEmail ? { email: `dangky.${run}.${suffix}@example.test` } : {}),
    };
  }

  const sentCode = () => /là: (\d{6})/.exec(mail.send.mock.calls.at(-1)![0].text)![1];
  const statusOf = (work: Promise<unknown>) =>
    work.then(
      () => 200,
      (err: unknown) => (err instanceof HttpException ? err.getStatus() : err),
    );

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_ACCESS_SECRET: JWT_SECRET })],
        }),
        JwtModule.register({ secret: JWT_SECRET, signOptions: { expiresIn: '15m' } }),
        PrismaModule,
      ],
      providers: [
        AuthService,
        GoogleTokenVerifier,
        TokenRevocationService,
        LoginRateLimitService,
        { provide: MailTransport, useValue: mail },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
    prisma = moduleRef.get(PrismaService);
    jwt = moduleRef.get(JwtService);
    google = moduleRef.get(GoogleTokenVerifier);
  });

  beforeEach(() => {
    setEnv({ NODE_ENV: 'production' });
    mail.isConfigured.mockReturnValue(true);
    mail.send.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    setEnv(previousEnv);
    await prisma.account.deleteMany({ where: { phone: { startsWith: `0941${run}` } } });
    await prisma.loginRateLimit.deleteMany({
      where: {
        OR: [
          { key: { startsWith: `reg:mail:dangky.${run}.` } },
          { key: { startsWith: `reg:ip:${run}` } },
          { key: { startsWith: `google:ip:${run}` } },
        ],
      },
    });
    await moduleRef.close();
  });

  it('gửi mã qua SMTP, không lộ mã ra phản hồi hay log, rồi tạo được tài khoản', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const dto = newMember();
    const challenge = await service.requestRegisterOtp(dto);

    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mail.send.mock.calls[0][0].to).toBe(dto.email);
    expect(challenge).not.toHaveProperty('devOtp');
    expect(JSON.stringify([challenge, log.mock.calls])).not.toContain(sentCode());

    const created = await service.verifyRegisterOtp({
      challengeToken: challenge.challengeToken,
      code: sentCode(),
    });
    expect(created.phone).toBe(dto.phone);
  });

  it('challengeToken không để lộ thông tin đăng ký, hash mật khẩu hay hash của mã', async () => {
    const dto = newMember();
    const challenge = await service.requestRegisterOtp(dto);
    const claims = jwt.decode(challenge.challengeToken) as Record<string, string>;
    expect(Object.keys(claims).sort()).toEqual(['data', 'exp', 'iat', 'jti', 'purpose']);
    const readable = JSON.stringify(claims) + Buffer.from(claims.data, 'base64url').toString();
    for (const hidden of [dto.phone, dto.email!, 'argon2', 'otpHash', sentCode()]) {
      expect(readable).not.toContain(hidden);
    }
  });

  it('từ chối dữ liệu đăng ký không do máy chủ niêm phong', async () => {
    const challenge = await service.requestRegisterOtp(newMember());
    const claims = jwt.decode(challenge.challengeToken) as Record<string, string>;
    const raw = Buffer.from(claims.data, 'base64url');
    raw[raw.length - 1] ^= 1;
    for (const data of [raw.toString('base64url'), '', undefined]) {
      const forged = await jwt.signAsync({ purpose: 'register-otp', jti: claims.jti, data });
      await expect(
        service.verifyRegisterOtp({ challengeToken: forged, code: sentCode() }),
      ).rejects.toThrow('Phiên xác minh không hợp lệ');
    }
  });

  it('chỉ trả devOtp khi NODE_ENV là development/test và bật REGISTER_OTP_DEV_PREVIEW', async () => {
    const preview = async (env: Parameters<typeof setEnv>[0]) => {
      setEnv(env);
      return 'devOtp' in (await service.requestRegisterOtp(newMember()));
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await expect(preview({ NODE_ENV: 'test', REGISTER_OTP_DEV_PREVIEW: 'true' })).resolves.toBe(true);
    await expect(preview({ NODE_ENV: 'development' })).resolves.toBe(false);
    await expect(preview({ REGISTER_OTP_DEV_PREVIEW: 'true' })).resolves.toBe(false);
    await expect(
      preview({ NODE_ENV: 'production', REGISTER_OTP_DEV_PREVIEW: 'true' }),
    ).resolves.toBe(false);
  });

  it('bản xem thử đăng ký được bằng số điện thoại khi chưa có kênh gửi', async () => {
    setEnv({ NODE_ENV: 'development', REGISTER_OTP_DEV_PREVIEW: 'true' });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    mail.isConfigured.mockReturnValue(false);
    const challenge = await service.requestRegisterOtp(newMember(false));
    await expect(
      service.verifyRegisterOtp({
        challengeToken: challenge.challengeToken,
        code: challenge.devOtp!,
      }),
    ).resolves.toHaveProperty('accountCode');
  });

  it('không có kênh gửi trả 503, có kênh mà thiếu email trả 400, gửi lỗi trả 503', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    mail.isConfigured.mockReturnValue(false);
    await expect(statusOf(service.requestRegisterOtp(newMember()))).resolves.toBe(503);

    mail.isConfigured.mockReturnValue(true);
    await expect(service.requestRegisterOtp(newMember(false))).rejects.toThrow(
      'Vui lòng nhập email để nhận mã xác minh',
    );
    expect(mail.send).not.toHaveBeenCalled();

    mail.send.mockRejectedValueOnce(new Error('SMTP hỏng'));
    await expect(statusOf(service.requestRegisterOtp(newMember()))).resolves.toBe(503);
  });

  it('Resend trả lỗi thì báo 503 thay vì coi như đã gửi', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    setEnv({ NODE_ENV: 'production', RESEND_API_KEY: 'khoa-thu-nghiem' });
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const dto = newMember();
    await expect(statusOf(service.requestRegisterOtp(dto))).resolves.toBe(503);
    await expect(statusOf(service.requestRegisterOtp(dto))).resolves.toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('một hộp thư chỉ nhận tối đa 5 mã trong 15 phút', async () => {
    const dto = newMember();
    for (let i = 0; i < 5; i++) await service.requestRegisterOtp(dto);
    await expect(statusOf(service.requestRegisterOtp(dto))).resolves.toBe(429);
    expect(mail.send).toHaveBeenCalledTimes(5);
  });

  it('chưa có kênh gửi (503) không đốt lượt reg:ip', async () => {
    const ip = `${run}-no-channel`;
    mail.isConfigured.mockReturnValue(false);
    for (let i = 0; i < 11; i++) {
      await expect(statusOf(service.requestRegisterOtp(newMember(), ip))).resolves.toBe(503);
    }

    mail.isConfigured.mockReturnValue(true);
    await expect(statusOf(service.requestRegisterOtp(newMember(), ip))).resolves.toBe(200);
  });

  it('gửi SMTP lỗi (503) nhả lại lượt reg:mail nhưng vẫn giữ giới hạn theo IP (reg:ip)', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const ip = `${run}-smtp-retry`;
    const dto = newMember();

    mail.send.mockRejectedValue(new Error('SMTP tạm ngưng'));
    for (let i = 0; i < 5; i++) {
      await expect(statusOf(service.requestRegisterOtp(dto, ip))).resolves.toBe(503);
    }

    mail.send.mockResolvedValue(undefined);
    await expect(statusOf(service.requestRegisterOtp(dto, ip))).resolves.toBe(200);

    const dto2 = newMember();
    const ip2 = `${run}-smtp-quota`;
    for (let i = 0; i < 4; i++) {
      await expect(statusOf(service.requestRegisterOtp(dto2, ip2))).resolves.toBe(200);
    }
    mail.send.mockRejectedValueOnce(new Error('SMTP lỗi lần 5'));
    await expect(statusOf(service.requestRegisterOtp(dto2, ip2))).resolves.toBe(503);

    await expect(statusOf(service.requestRegisterOtp(dto2, ip2))).resolves.toBe(200);
    await expect(statusOf(service.requestRegisterOtp(dto2, ip2))).resolves.toBe(429);
    expect(mail.send).toHaveBeenCalledTimes(12);
  });

  it('gửi SMTP lỗi (503) không hoàn lượt IP để chặn lợi dụng email bị từ chối lách giới hạn IP', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const ip = `${run}-smtp-ip-limit`;

    mail.send.mockRejectedValue(new Error('Người nhận bị từ chối'));
    for (let i = 0; i < 10; i++) {
      await expect(statusOf(service.requestRegisterOtp(newMember(), ip))).resolves.toBe(503);
    }

    await expect(statusOf(service.requestRegisterOtp(newMember(), ip))).resolves.toBe(429);
    expect(mail.send).toHaveBeenCalledTimes(10);
  });

  it('RESEND_API_KEY chỉ chứa khoảng trắng được bỏ qua và fallback đúng sang SMTP / 503', async () => {
    setEnv({ NODE_ENV: 'production', RESEND_API_KEY: '   ' });
    const fetchMock = jest.spyOn(globalThis, 'fetch');

    mail.isConfigured.mockReturnValue(true);
    await expect(statusOf(service.requestRegisterOtp(newMember()))).resolves.toBe(200);
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    mail.isConfigured.mockReturnValue(false);
    await expect(statusOf(service.requestRegisterOtp(newMember()))).resolves.toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('đăng ký không qua mã bị chặn ngoài môi trường phát triển và kiểm thử', async () => {
    for (const env of ['production', 'staging', undefined]) {
      setEnv({ NODE_ENV: env });
      await expect(statusOf(service.register(newMember()))).resolves.toBe(403);
    }
    setEnv({ NODE_ENV: 'development' });
    await expect(service.register(newMember())).resolves.toHaveProperty('accountCode');
  });

  it('đăng nhập Google: chặn IP sau 20 lượt thất bại, không tính lỗi do máy chủ', async () => {
    const ip = `${run}-that-bai`;
    const unavailableIp = `${run}-chua-cau-hinh`;
    for (let i = 0; i < LoginRateLimitService.IP_MAX_ATTEMPTS + 1; i++) {
      await expect(
        statusOf(service.googleLogin({ idToken: 'token-sai' }, unavailableIp)),
      ).resolves.toBe(503);
    }

    jest.spyOn(google, 'verify').mockRejectedValue(new UnauthorizedException());
    for (let i = 0; i < LoginRateLimitService.IP_MAX_ATTEMPTS; i++) {
      await expect(statusOf(service.googleLogin({ idToken: 'token-sai' }, ip))).resolves.toBe(401);
    }
    await expect(statusOf(service.googleLogin({ idToken: 'token-sai' }, ip))).resolves.toBe(429);
  });

  it('đăng nhập Google thành công không trừ vào hạn mức của IP', async () => {
    const ip = `${run}-thanh-cong`;
    jest.spyOn(google, 'verify').mockResolvedValue({ sub: `sub-${run}`, email: null });
    for (let i = 0; i < LoginRateLimitService.IP_MAX_ATTEMPTS + 2; i++) {
      await expect(service.googleLogin({ idToken: 'token-dung' }, ip)).resolves.toMatchObject({
        needPhone: true,
      });
    }
  });
});
