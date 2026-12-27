import { createHash } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthUser, JwtAuthGuard } from './auth.guard';
import { LoginRateLimitService } from './login-rate-limit.service';
import { TokenRevocationService } from './token-revocation.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { generateTotpCode } from '../common/totp';

describe('AuthService Integration Test', () => {
  const personal = { displayName: 'Người Kiểm Thử', gender: 'FEMALE' as const, birthDate: '1995-08-20' };
  const originalMethods = {
    reserveAttempt: LoginRateLimitService.prototype.reserveAttempt,
    recordFailure: LoginRateLimitService.prototype.recordFailure,
    revoke: TokenRevocationService.prototype.revoke,
  };
  let service: AuthService;
  let prisma: PrismaService;
  let jwt: JwtService;
  let config: ConfigService;
  let tokenRevocation: TokenRevocationService;
  let loginRateLimit: LoginRateLimitService;

  // Jest chạy các file test song song trên cùng một database: chỉ dọn đúng các key rate-limit và token
  // mà suite này tạo ra, không xóa cả bảng (tránh làm hỏng bộ đếm của client-ip.spec.ts đang chạy song song).
  const touchedRateLimitKeys = new Set<string>(['id:stale-sub-threshold-test', 'ip:198.51.100.77']);
  const revokedTokensInSuite = new Set<string>();
  const trackEntries = (entries: { key: string }[]) =>
    entries.forEach((entry) => touchedRateLimitKeys.add(entry.key));
  const cleanupSpies = [
    jest
      .spyOn(LoginRateLimitService.prototype, 'reserveAttempt')
      .mockImplementation(async function (this: LoginRateLimitService, entries, now) {
        trackEntries(entries);
        return originalMethods.reserveAttempt.call(this, entries, now);
      }),
    jest.spyOn(LoginRateLimitService.prototype, 'recordFailure').mockImplementation(async function (
      this: LoginRateLimitService,
      entries,
      now,
    ) {
      trackEntries(entries);
      return originalMethods.recordFailure.call(this, entries, now);
    }),
    jest.spyOn(TokenRevocationService.prototype, 'revoke').mockImplementation(async function (
      this: TokenRevocationService,
      token,
      exp,
    ) {
      revokedTokensInSuite.add(createHash('sha256').update(token).digest('hex'));
      return originalMethods.revoke.call(this, token, exp);
    }),
  ];

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'test-jwt-secret-very-secure-12345678' })],
        }),
        JwtModule.register({
          secret: 'test-jwt-secret-very-secure-12345678',
          signOptions: { expiresIn: '15m' },
        }),
        PrismaModule,
      ],
      providers: [AuthService, TokenRevocationService, LoginRateLimitService],
    }).compile();

    service = module.get<AuthService>(AuthService);
    prisma = module.get<PrismaService>(PrismaService);
    jwt = module.get<JwtService>(JwtService);
    config = module.get<ConfigService>(ConfigService);
    tokenRevocation = module.get<TokenRevocationService>(TokenRevocationService);
    loginRateLimit = module.get<LoginRateLimitService>(LoginRateLimitService);
  });

  const lockedPhone = '0966554433';
  const emptyEmailPhone = '0966554499';

  const testPhone = '0988776655';
  const testEmail = 'authtest@giapha.vn';
  const testPass = 'Password123@';
  const newPass = 'NewPassword456@';

  const googlePhone = '0977665544';
  const googleSub = 'google-sub-unique-id-99999';
  const googleEmail = 'googleuser999@gmail.com';
  const mockGoogleToken = `mock_google_id_token_${googleSub}_${googleEmail}`;

  afterAll(async () => {
    // Cleanup test data
    const phones = [testPhone, googlePhone, lockedPhone, emptyEmailPhone];
    for (const p of phones) {
      const acc = await prisma.account.findUnique({ where: { phone: p } });
      if (acc) {
        await prisma.passwordResetRequest.deleteMany({ where: { accountId: acc.id } });
        await prisma.totpCredential.deleteMany({ where: { accountId: acc.id } });
        await prisma.account.delete({ where: { id: acc.id } });
      }
    }
    await prisma.revokedToken.deleteMany({
      where: { tokenHash: { in: [...revokedTokensInSuite] } },
    });
    await prisma.loginRateLimit.deleteMany({ where: { key: { in: [...touchedRateLimitKeys] } } });
    cleanupSpies.forEach((spy) => spy.mockRestore());
    await prisma.$disconnect();
  });

  it('UC-01: Đăng ký tài khoản mới thành công', async () => {
    const res = await service.register({
      ...personal,
      phone: testPhone,
      email: testEmail,
      password: testPass,
    });

    expect(res).toBeDefined();
    expect(res.phone).toBe(testPhone);
    expect(res.accountCode).toHaveLength(8);
  });

  it('UC-01: Lưu họ tên, giới tính, ngày sinh tự khai và trả về qua cập nhật thông tin cá nhân', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    expect(acc.displayName).toBe('Người Kiểm Thử');
    expect(acc.gender).toBe('FEMALE');
    expect(acc.birthDate?.toISOString().slice(0, 10)).toBe('1995-08-20');

    const res = await service.updatePersonalInfo(acc.id, {
      displayName: '  Nguyễn   Thảo Vy ',
      gender: 'FEMALE',
      birthDate: '1996-01-02',
    });
    expect(res.data).toEqual({ displayName: 'Nguyễn Thảo Vy', gender: 'FEMALE', birthDate: '1996-01-02' });
  });

  it('UC-01: Từ chối ngày sinh ở tương lai', async () => {
    const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    await expect(
      service.updatePersonalInfo(acc.id, { displayName: 'Nguyễn Thảo Vy', gender: 'FEMALE', birthDate: future }),
    ).rejects.toThrow(BadRequestException);
  });

  it('UC-01 / B1-05: Chặn đăng ký trùng số điện thoại hoặc email (409 Conflict)', async () => {
    await expect(
      service.register({
        ...personal,
        phone: testPhone,
        email: 'another-email@giapha.vn',
        password: testPass,
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      service.register({
        ...personal,
        phone: '0988776600',
        email: testEmail.toUpperCase(),
        password: testPass,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('UC-01 / FR-01: Đăng ký với email trống/chỉ khoảng trắng lưu email = null', async () => {
    const res = await service.register({
      ...personal,
      phone: emptyEmailPhone,
      email: '   ',
      password: testPass,
    });
    const acc = await prisma.account.findUniqueOrThrow({ where: { id: res.id } });
    expect(acc.email).toBeNull();
  });

  it('UC-02: Đăng nhập thành công bằng Số điện thoại', async () => {
    const res = await service.login({
      identifier: testPhone,
      password: testPass,
    });

    expect(res.accessToken).toBeDefined();
    expect(res.user.phone).toBe(testPhone);
  });

  it('UC-02: Đăng nhập thành công bằng Email', async () => {
    const res = await service.login({
      identifier: testEmail,
      password: testPass,
    });

    expect(res.accessToken).toBeDefined();
    expect(res.user.email).toBe(testEmail);
  });

  it('UC-03: Đổi mật khẩu chủ động thành công', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    const res = await service.changePassword(acc.id, {
      oldPassword: testPass,
      newPassword: newPass,
    });

    expect(res.success).toBe(true);

    // Thử đăng nhập lại bằng mật khẩu mới
    const loginRes = await service.login({
      identifier: testPhone,
      password: newPass,
    });
    expect(loginRes.accessToken).toBeDefined();
  });

  it('CSDL v1.2 §6.2: Thiết lập và Kích hoạt Google Authenticator (TOTP)', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });

    // Bước 1: Setup
    const setup = await service.setupTotp(acc.id, { currentPassword: newPass });
    expect(setup.secret).toBeDefined();
    expect(setup.uri).toContain('otpauth://totp/GiaPhaSo:');

    // Bước 2: Sinh mã OTP và kích hoạt (ở step hiện tại)
    const timeStep = Math.floor(Date.now() / 1000 / 30);
    const code = generateTotpCode(setup.secret, timeStep);

    const verifyRes = await service.verifyTotpSetup(acc.id, { code });
    expect(verifyRes.success).toBe(true);
  });

  it('UC-03: Quên mật khẩu qua TOTP và đặt lại mật khẩu thành công', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });

    // Thiết lập TOTP mới
    const setup = await service.setupTotp(acc.id, { currentPassword: newPass });

    // Cố định đồng hồ: qua mốc 30 giây giữa chừng thì mã của bước trước bị lùi 2 bước và bị từ chối
    const fixedNow = Date.now();
    const currentStep = Math.floor(fixedNow / 1000 / 30);
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    let forgotRes: Awaited<ReturnType<AuthService['forgotPasswordVerifyTotp']>>;
    try {
      // Kích hoạt với lastTimeStep là 1 bước trước đó để step hiện tại chưa bị tính là replay
      await service.verifyTotpSetup(acc.id, {
        code: generateTotpCode(setup.secret, currentStep - 1),
      });

      // Bước 1: Gửi SĐT + mã TOTP hợp lệ tại currentStep để lấy resetToken
      forgotRes = await service.forgotPasswordVerifyTotp({
        identifier: testPhone,
        code: generateTotpCode(setup.secret, currentStep),
      });
    } finally {
      nowSpy.mockRestore();
    }
    expect(forgotRes.resetToken).toBeDefined();
    expect(forgotRes.expiresInMinutes).toBe(15);

    // Bước 2: Đặt lại mật khẩu mới bằng resetToken
    const brandNewPass = 'BrandNewPass789@';
    const resetRes = await service.resetPassword({
      resetToken: forgotRes.resetToken,
      newPassword: brandNewPass,
    });
    expect(resetRes.success).toBe(true);

    // Bước 3: Đăng nhập thành công với mật khẩu mới vừa đổi
    const loginBrandNew = await service.login({
      identifier: testPhone,
      password: brandNewPass,
    });
    expect(loginBrandNew.accessToken).toBeDefined();
  });

  it('production, staging và môi trường chưa đặt NODE_ENV không chấp nhận token Google giả lập', async () => {
    const previous = process.env.NODE_ENV;
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { status: 400 }));
    try {
      for (const env of ['production', 'staging', undefined]) {
        if (env === undefined) {
          delete process.env.NODE_ENV;
        } else {
          process.env.NODE_ENV = env;
        }
        await expect(service.googleLogin({ idToken: mockGoogleToken })).rejects.toThrow(
          'Máy chủ chưa bật đăng nhập bằng Google',
        );
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previous;
      }
      fetchMock.mockRestore();
    }
  });

  it('CSDL v1.2 §6.2: Xác thực tài khoản qua Google Sign-In', async () => {
    // 1. Đăng nhập lần đầu khi chưa có số điện thoại -> Yêu cầu nhập SĐT
    const firstLogin = await service.googleLogin({
      idToken: mockGoogleToken,
    });
    expect('needPhone' in firstLogin && firstLogin.needPhone).toBe(true);

    // 2. Cung cấp số điện thoại để hoàn tất đăng ký tài khoản Google
    const registerGoogle = await service.googleLogin({
      idToken: mockGoogleToken,
      phone: googlePhone,
    });
    expect('accessToken' in registerGoogle).toBe(true);
    if ('user' in registerGoogle && registerGoogle.user) {
      expect(registerGoogle.user.phone).toBe(googlePhone);
      expect(registerGoogle.user.email).toBe(googleEmail);
    }

    // Kiểm tra trong DB: passwordHash phải là NULL và authType là GOOGLE
    const googleAcc = await prisma.account.findUniqueOrThrow({ where: { googleSub } });
    expect(googleAcc.passwordHash).toBeNull();
    expect(googleAcc.authType).toBe('GOOGLE');

    // 3. Đăng nhập lần tiếp theo với cùng Google Token -> Đăng nhập thành công ngay lập tức
    const reLogin = await service.googleLogin({
      idToken: mockGoogleToken,
    });
    expect('accessToken' in reLogin).toBe(true);
  });

  it('B1-05: Chặn đăng nhập khi tài khoản bị khóa (status = LOCKED)', async () => {
    // Đăng ký tài khoản thử nghiệm
    await service.register({
      ...personal,
      phone: lockedPhone,
      password: testPass,
    });
    await prisma.account.update({
      where: { phone: lockedPhone },
      data: { status: 'LOCKED' },
    });

    await expect(
      service.login({
        identifier: lockedPhone,
        password: testPass,
      }),
    ).rejects.toThrow(new UnauthorizedException('Tài khoản đã bị khóa'));
  });

  it('NFR-02 / B1-05: Giới hạn tần suất đăng nhập (HTTP 429 sau 5 lần nhập sai)', async () => {
    const brutePhone = '0911223344';
    await service.resetLoginRateLimit(brutePhone);

    // Thử sai 5 lần
    for (let i = 0; i < 5; i++) {
      await expect(
        service.login({
          identifier: brutePhone,
          password: 'WrongPassword123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    }

    // Lần thứ 6 bị chặn với mã HTTP 429 TOO_MANY_REQUESTS
    try {
      await service.login({
        identifier: brutePhone,
        password: 'WrongPassword123',
      });
      throw new Error('Mong đợi ngoại lệ HTTP 429 nhưng hàm không ném lỗi');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }

    await service.resetLoginRateLimit(brutePhone);
  });

  it('B1-05 / NFR-02: JwtAuthGuard từ chối truy cập ngay lập tức nếu tài khoản bị khóa', async () => {
    const guard = new JwtAuthGuard(jwt, prisma);

    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    const token = await jwt.signAsync({ sub: acc.id, sv: acc.sessionVersion });

    const mockCtx = (authToken: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            headers: { authorization: `Bearer ${authToken}` },
          }),
        }),
      }) as any;

    // Khi tài khoản ACTIVE -> Guard cho phép
    await expect(guard.canActivate(mockCtx(token))).resolves.toBe(true);

    // Khóa tài khoản
    await prisma.account.update({
      where: { id: acc.id },
      data: { status: 'LOCKED' },
    });

    // Guard từ chối ngay lập tức
    await expect(guard.canActivate(mockCtx(token))).rejects.toThrow(
      new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại'),
    );

    // Phục hồi tài khoản ACTIVE cho các luồng khác
    await prisma.account.update({
      where: { id: acc.id },
      data: { status: 'ACTIVE' },
    });
  });

  it('B1-05: GET /auth/me trả đủ hợp đồng FE-1 (profileId, clanId, profileLinks, roles[]) cho cả người mới và Trưởng họ', async () => {
    const guard = new JwtAuthGuard(jwt, prisma);
    const controller = new AuthController(service);

    // 1. Tài khoản mới đăng ký (chưa liên kết hồ sơ) -> profileId=null, clanId=null, roles=[]
    const unlinkedAcc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    const unlinkedToken = await jwt.signAsync({ sub: unlinkedAcc.id, sv: unlinkedAcc.sessionVersion });
    const unlinkedReq: { headers: { authorization: string }; user?: AuthUser } = {
      headers: { authorization: `Bearer ${unlinkedToken}` },
    };
    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => unlinkedReq }),
      } as any),
    ).resolves.toBe(true);

    const unlinkedMe = await controller.me(unlinkedReq.user!);
    expect(unlinkedMe.id).toBe(unlinkedAcc.id);
    expect(unlinkedMe.accountCode).toBe(unlinkedAcc.accountCode);
    expect(unlinkedMe.phone).toBe(testPhone);
    expect(unlinkedMe.status).toBe('ACTIVE');
    expect(unlinkedMe.profileId).toBeNull();
    expect(unlinkedMe.clanId).toBeNull();
    expect(unlinkedMe.profileLinks).toEqual([]);
    expect(unlinkedMe.roles).toEqual([]);

    // 2. Tài khoản Trưởng họ từ seed (đã liên kết hồ sơ + có vai trò CLAN_HEAD)
    const headAcc = await prisma.account.findUniqueOrThrow({ where: { phone: '0901000001' } });
    const headToken = await jwt.signAsync({ sub: headAcc.id, sv: headAcc.sessionVersion });
    const headReq: { headers: { authorization: string }; user?: AuthUser } = {
      headers: { authorization: `Bearer ${headToken}` },
    };
    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => headReq }),
      } as any),
    ).resolves.toBe(true);

    const headMe = await controller.me(headReq.user!);
    expect(headMe.id).toBe(headAcc.id);
    expect(headMe.profileId).toBeTruthy();
    expect(headMe.clanId).toBeTruthy();
    expect(headMe.profileLinks.length).toBeGreaterThanOrEqual(1);
    expect(headMe.roles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'CLAN_HEAD',
          clanId: headMe.clanId,
          branchId: null,
        }),
      ]),
    );
  });

  it('NFR-02: Chống lách rate-limit xuyên qua SĐT/Email và chia sẻ bền vững giữa nhiều API instance (PostgreSQL)', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    await service.resetLoginRateLimit(testPhone);
    await service.resetLoginRateLimit(testEmail);
    await service.resetLoginRateLimit(`acc:${acc.id}`);

    // Mô phỏng instance B độc lập (sau load balancer hoặc sau restart) dùng chung PostgreSQL
    const instanceBAuth = new AuthService(
      prisma,
      jwt,
      config,
      new TokenRevocationService(prisma),
      new LoginRateLimitService(prisma),
    );

    // 3 lần sai bằng SĐT trên instance A + 2 lần sai bằng Email trên instance B = 5 lần sai
    for (let i = 0; i < 3; i++) {
      await expect(
        service.login({ identifier: testPhone, password: 'WrongPassword!' }),
      ).rejects.toThrow(UnauthorizedException);
    }
    for (let i = 0; i < 2; i++) {
      await expect(
        instanceBAuth.login({ identifier: testEmail, password: 'WrongPassword!' }),
      ).rejects.toThrow(UnauthorizedException);
    }

    // Lần thứ 6 trên instance B vẫn phải bị chặn 429
    try {
      await instanceBAuth.login({ identifier: testEmail, password: 'WrongPassword!' });
      throw new Error('Mong đợi HTTP 429 nhưng không ném lỗi');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }

    await service.resetLoginRateLimit(testPhone);
    await service.resetLoginRateLimit(testEmail);
    await service.resetLoginRateLimit(`acc:${acc.id}`);
  });

  it('NFR-02: Giới hạn tần suất theo IP client khi dò nhiều định danh khác nhau và dọn bản ghi dưới 5 lần theo TTL', async () => {
    const sprayIp = '198.51.100.42';
    await service.resetLoginRateLimit(`ip:${sprayIp}`);

    // Thử sai 20 SĐT khác nhau từ cùng một IP (mỗi SĐT chỉ 1 lần < 5)
    for (let i = 0; i < LoginRateLimitService.IP_MAX_ATTEMPTS; i++) {
      const phone = `09180000${String(i).padStart(2, '0')}`;
      await expect(
        service.login({ identifier: phone, password: 'WrongPassword!' }, sprayIp),
      ).rejects.toThrow(UnauthorizedException);
    }

    // Lần thứ 21 từ cùng IP bị chặn 429 dù là SĐT hoàn toàn mới
    try {
      await service.login({ identifier: '0918000099', password: 'WrongPassword!' }, sprayIp);
      throw new Error('Mong đợi HTTP 429 theo IP nhưng không ném lỗi');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    }

    // Kiểm chứng cơ chế TTL cleanup dọn cả các bản ghi có số lần thử < 5 (blockedUntil = null)
    const staleKey = 'id:stale-sub-threshold-test';
    const expiredAt = new Date(Date.now() - 60_000);
    await prisma.loginRateLimit.upsert({
      where: { key: staleKey },
      create: { key: staleKey, attempts: 2, windowEndsAt: expiredAt, blockedUntil: null },
      update: { attempts: 2, windowEndsAt: expiredAt, blockedUntil: null },
    });

    const deletedCount = await loginRateLimit.pruneExpired();
    expect(deletedCount).toBeGreaterThanOrEqual(1);

    const afterPrune = await prisma.loginRateLimit.findUnique({ where: { key: staleKey } });
    expect(afterPrune).toBeNull();

    await service.resetLoginRateLimit(`ip:${sprayIp}`);
  });

  it('NFR-02: Giữ lượt thử nguyên tử trước khi kiểm tra mật khẩu — 10 request đồng thời chỉ 5 được thử', async () => {
    // Dùng tài khoản có thật để mỗi request thực sự chạy argon2 verify (mở rộng cửa sổ race)
    const racePhone = testPhone;
    const raceAcc = await prisma.account.findUniqueOrThrow({ where: { phone: racePhone } });
    const raceKeys = [`id:${racePhone}`, `id:${testEmail}`, `acc:${raceAcc.id}`];
    await loginRateLimit.reset(raceKeys);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        service.login({ identifier: racePhone, password: 'WrongPassword!' }),
      ),
    );

    const unauthorized = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof UnauthorizedException,
    );
    const tooMany = results.filter(
      (r) =>
        r.status === 'rejected' &&
        r.reason instanceof HttpException &&
        r.reason.getStatus() === HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(unauthorized).toHaveLength(LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS);
    expect(tooMany).toHaveLength(10 - LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS);

    const rec = await prisma.loginRateLimit.findUniqueOrThrow({
      where: { key: `id:${racePhone}` },
    });
    expect(rec.attempts).toBe(LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS);
    expect(rec.blockedUntil).not.toBeNull();
    // Thời điểm ghi bằng raw SQL phải khớp giờ UTC mà Prisma ORM đọc, bất kể múi giờ phiên PostgreSQL
    const blockedMs = rec.blockedUntil!.getTime() - Date.now();
    expect(blockedMs).toBeGreaterThan(0);
    expect(blockedMs).toBeLessThanOrEqual(LoginRateLimitService.BLOCK_MS);

    await loginRateLimit.reset(raceKeys);
  });

  it('NFR-02: reserveAttempt bị chặn ở một key thì rollback lượt đã giữ của các key khác', async () => {
    const blockedIp = '198.51.100.77';
    const freshKey = 'id:0918777002';
    await loginRateLimit.reset([`ip:${blockedIp}`, freshKey]);
    await prisma.loginRateLimit.create({
      data: {
        key: `ip:${blockedIp}`,
        attempts: LoginRateLimitService.IP_MAX_ATTEMPTS,
        windowEndsAt: new Date(Date.now() + 10 * 60_000),
        blockedUntil: new Date(Date.now() + 10 * 60_000),
      },
    });

    await expect(
      service.login({ identifier: '0918777002', password: 'WrongPassword!' }, blockedIp),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });

    // Key định danh mới không bị cộng oan vì transaction đã rollback
    await expect(
      prisma.loginRateLimit.findUnique({ where: { key: freshKey } }),
    ).resolves.toBeNull();

    await loginRateLimit.reset([`ip:${blockedIp}`, freshKey]);
  });

  it('NFR-02: Đăng nhập thành công trả lại lượt đã giữ cho IP (IP chỉ đếm lần thất bại)', async () => {
    const ip = '198.51.100.88';
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    await loginRateLimit.reset([`ip:${ip}`, `id:${testPhone}`, `acc:${acc.id}`]);

    await expect(
      service.login({ identifier: testPhone, password: 'WrongPassword!' }, ip),
    ).rejects.toThrow(UnauthorizedException);
    const res = await service.login({ identifier: testPhone, password: 'BrandNewPass789@' }, ip);
    expect(res.accessToken).toBeDefined();

    const ipRec = await prisma.loginRateLimit.findUniqueOrThrow({ where: { key: `ip:${ip}` } });
    expect(ipRec.attempts).toBe(1);
    expect(ipRec.blockedUntil).toBeNull();
    await expect(
      prisma.loginRateLimit.findUnique({ where: { key: `id:${testPhone}` } }),
    ).resolves.toBeNull();

    await loginRateLimit.reset([`ip:${ip}`]);
  });

  it('UC-02 / FR-02 / NFR-02: Đăng xuất (logout) lưu hash token trong PostgreSQL và thu hồi JWT trên mọi instance', async () => {
    const guardNodeA = new JwtAuthGuard(jwt, prisma, tokenRevocation);
    // Mô phỏng instance B độc lập dùng chung PostgreSQL (không chia sẻ RAM)
    const guardNodeB = new JwtAuthGuard(jwt, prisma, new TokenRevocationService(prisma));

    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    const token = await jwt.signAsync({ sub: acc.id, sv: acc.sessionVersion });

    const mockCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { authorization: `Bearer ${token}` },
        }),
      }),
    } as any;

    // Trước khi đăng xuất -> hợp lệ trên cả 2 instance
    await expect(guardNodeA.canActivate(mockCtx)).resolves.toBe(true);
    await expect(guardNodeB.canActivate(mockCtx)).resolves.toBe(true);

    // Gọi logout trên instance A
    const logoutRes = await service.logout(token);
    expect(logoutRes.success).toBe(true);

    // Sau khi đăng xuất -> cả instance A và instance B đều từ chối 401 ngay ở request kế tiếp
    await expect(guardNodeA.canActivate(mockCtx)).rejects.toThrow(
      new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại'),
    );
    await expect(guardNodeB.canActivate(mockCtx)).rejects.toThrow(
      new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại'),
    );
  });

  it('UC-02 / FR-02: Mỗi phiên có jti riêng — 2 lần đăng nhập trong cùng một giây ra 2 JWT khác nhau, đăng xuất phiên này không thu hồi phiên kia', async () => {
    const acc = await prisma.account.findUniqueOrThrow({ where: { phone: testPhone } });
    await loginRateLimit.reset([`id:${testPhone}`, `acc:${acc.id}`]);

    // Cố định đồng hồ để iat/exp của hai token trùng nhau
    const fixedNow = Date.now();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
    let tokenA: string;
    let tokenB: string;
    try {
      tokenA = (await service.login({ identifier: testPhone, password: 'BrandNewPass789@' }))
        .accessToken;
      tokenB = (await service.login({ identifier: testPhone, password: 'BrandNewPass789@' }))
        .accessToken;
    } finally {
      nowSpy.mockRestore();
    }

    const payloadA = jwt.decode(tokenA) as { sub: string; iat: number; jti?: string };
    const payloadB = jwt.decode(tokenB) as { sub: string; iat: number; jti?: string };
    expect(payloadA.iat).toBe(payloadB.iat);
    expect(payloadA.jti).toEqual(expect.any(String));
    expect(payloadB.jti).toEqual(expect.any(String));
    expect(payloadA.jti).not.toBe(payloadB.jti);
    expect(tokenA).not.toBe(tokenB);

    const guard = new JwtAuthGuard(jwt, prisma, tokenRevocation);
    const ctx = (token: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ headers: { authorization: `Bearer ${token}` } }),
        }),
      }) as any;

    await service.logout(tokenA);
    await expect(guard.canActivate(ctx(tokenA))).rejects.toThrow(UnauthorizedException);
    await expect(guard.canActivate(ctx(tokenB))).resolves.toBe(true);
  });
});
