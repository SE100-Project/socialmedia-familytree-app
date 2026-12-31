import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient, RoleType } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import {
  decryptTotpSecret,
  DEV_TOTP_ENCRYPTION_KEY,
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
} from '../common/totp';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { MailTransport } from '../notifications/mail.transport';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

const PASSWORD = 'MatKhauCu@123';
const NEW_PASSWORD = 'MatKhauMoi@456';
const SETUP_CODE = 'ma-khoi-tao-thu-nghiem';
const JWT_SECRET = 'recovery-test-secret-1234567890';

describePg('Khôi phục mật khẩu, phiên đăng nhập và mã khởi tạo trên PostgreSQL (UC-03, UC-07)', () => {
  const schema = `test_recovery_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const mail = {
    isConfigured: jest.fn(() => true),
    send: jest.fn(async (_input: { to: string; text: string }) => undefined),
    discardTransporter: jest.fn(),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let jwt: JwtService;
  let baseUrl: string;
  let passwordHash: string;
  let counter = 0;

  async function call(method: string, url: string, body?: unknown, token?: string) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  async function account(overrides: object = {}) {
    counter += 1;
    const suffix = String(counter).padStart(3, '0');
    return prisma.account.create({
      data: {
        accountCode: `RC${suffix}`,
        phone: `0930000${suffix}`,
        email: `thanhvien${suffix}@example.test`,
        passwordHash,
        ...overrides,
      },
    });
  }

  const login = async (phone: string, password = PASSWORD) =>
    call('POST', '/auth/login', { identifier: phone, password });
  const tokenOf = async (phone: string, password = PASSWORD) => {
    const res = await login(phone, password);
    expect(res.status).toBe(200);
    return res.body.accessToken as string;
  };
  const me = async (token: string) => (await call('GET', '/auth/me', undefined, token)).status;
  const requestEmail = (identifier: string) =>
    call('POST', '/auth/forgot-password/request-email', { identifier });

  /** Email gửi nền: chờ đến khi có đủ số email rồi đọc token trong liên kết. */
  async function mailedToken(count = 1): Promise<string> {
    for (let i = 0; i < 100 && mail.send.mock.calls.length < count; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(mail.send).toHaveBeenCalledTimes(count);
    const { text } = mail.send.mock.calls[count - 1][0];
    return /\/forgot-password#token=([0-9a-f]{64})/.exec(text)![1];
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('schema', schema);
    const apiRoot = path.resolve(__dirname, '../..');
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js', { paths: [apiRoot] }), 'migrate', 'deploy'],
      { cwd: apiRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' },
    );
    prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: JWT_SECRET,
              CLAN_SETUP_CODE: SETUP_CODE,
            }),
          ],
        }),
        PrismaModule,
        AuditModule,
        NotificationsModule,
        GenealogyModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(MailTransport)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    jwt = moduleRef.get(JwtService);
    passwordHash = await hash(PASSWORD);
  }, 60_000);

  beforeEach(async () => {
    mail.send.mockClear();
    mail.isConfigured.mockReturnValue(true);
    // Mọi request trong bộ test cùng một IP
    await prisma.loginRateLimit.deleteMany();
  });

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('đổi mật khẩu đăng xuất mọi phiên khác, phiên hiện tại dùng tiếp token mới', async () => {
    const acc = await account();
    const [here, other] = [await tokenOf(acc.phone), await tokenOf(acc.phone)];
    // Token cấp trước khi có số phiên vẫn dùng được cho đến khi đổi mật khẩu
    const legacy = await jwt.signAsync({ sub: acc.id });
    expect(await me(legacy)).toBe(200);

    const changed = await call(
      'POST',
      '/auth/change-password',
      { oldPassword: PASSWORD, newPassword: NEW_PASSWORD },
      here,
    );
    expect(changed.status).toBe(200);
    expect(await me(changed.body.accessToken)).toBe(200);
    for (const token of [here, other, legacy]) expect(await me(token)).toBe(401);
    expect((await login(acc.phone)).status).toBe(401);
    expect(await me(await tokenOf(acc.phone, NEW_PASSWORD))).toBe(200);
  });

  it('liên kết qua email đặt lại được mật khẩu đúng một lần, đăng xuất mọi thiết bị và mở chặn đăng nhập', async () => {
    const acc = await account();
    const session = await tokenOf(acc.phone);
    for (let i = 0; i < 5; i += 1) await login(acc.phone, 'sai-mat-khau');
    expect((await login(acc.phone)).status).toBe(429);

    expect((await requestEmail(acc.phone)).status).toBe(200);
    const resetToken = await mailedToken();
    expect(mail.send.mock.calls[0][0].to).toBe(acc.email);
    // CSDL chỉ giữ hash của token
    const stored = await prisma.passwordResetRequest.findMany({ where: { accountId: acc.id } });
    expect(JSON.stringify(stored)).not.toContain(resetToken);

    // Hai request cùng lúc với một token: chỉ một request đổi được
    const results = await Promise.all(
      ['LanMot@12345', 'LanHai@12345'].map((newPassword) =>
        call('POST', '/auth/reset-password', { resetToken, newPassword }),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 400]);
    const winner = results[0].status === 200 ? 'LanMot@12345' : 'LanHai@12345';
    expect(await me(session)).toBe(401);
    expect(await me(await tokenOf(acc.phone, winner))).toBe(200);
  });

  it('yêu cầu email trả cùng một nội dung dù tài khoản không tồn tại, không có email, bị khóa hay dùng Google', async () => {
    const real = await account();
    const noEmail = await account({ email: null });
    const locked = await account({ status: 'LOCKED' });
    const google = await account({
      authType: 'GOOGLE',
      passwordHash: null,
      googleSub: 'google-sub-khoi-phuc',
    });
    const expected = await requestEmail(real.email!);
    expect(expected.status).toBe(200);
    await mailedToken();
    for (const identifier of [
      '0939999999',
      'khongtontai@example.test',
      'chuoi bat ky',
      noEmail.phone,
      locked.phone,
      google.phone,
    ]) {
      expect(await requestEmail(identifier)).toEqual(expected);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('liên kết mới thay liên kết cũ; một hộp thư nhận tối đa 3 email dù đổi cách nhập', async () => {
    const acc = await account();
    await requestEmail(acc.phone);
    const first = await mailedToken(1);
    await requestEmail(acc.email!);
    const second = await mailedToken(2);
    const reset = (resetToken: string) =>
      call('POST', '/auth/reset-password', { resetToken, newPassword: NEW_PASSWORD });
    expect((await reset(first)).status).toBe(400);

    await requestEmail(acc.phone);
    await mailedToken(3);
    expect((await requestEmail(acc.email!)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mail.send).toHaveBeenCalledTimes(3);
    expect((await reset(second)).status).toBe(400);
    expect((await requestEmail(acc.phone)).status).toBe(200);
    expect((await requestEmail(acc.phone)).status).toBe(429);
  });

  it('hai lần gửi email chồng nhau không hủy liên kết của nhau: liên kết mới nhất vẫn dùng được', async () => {
    const acc = await account();
    let finishFirstMail!: () => void;
    mail.send.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (finishFirstMail = () => resolve(undefined))),
    );
    await requestEmail(acc.phone);
    const first = await mailedToken(1);
    await requestEmail(acc.email!);
    const second = await mailedToken(2);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Email của yêu cầu trước gửi xong sau cùng
    finishFirstMail();
    await new Promise((resolve) => setTimeout(resolve, 200));

    const reset = async (resetToken: string) =>
      (await call('POST', '/auth/reset-password', { resetToken, newPassword: NEW_PASSWORD })).status;
    expect(await reset(first)).toBe(400);
    expect(await reset(second)).toBe(200);
  });

  it('liên kết hết hạn, hoặc đã đổi mật khẩu sau khi nhận liên kết, thì không dùng được', async () => {
    const expired = await account();
    await requestEmail(expired.phone);
    const expiredToken = await mailedToken(1);
    await prisma.passwordResetRequest.updateMany({
      where: { accountId: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const changed = await account();
    await requestEmail(changed.phone);
    const staleToken = await mailedToken(2);
    await call(
      'POST',
      '/auth/change-password',
      { oldPassword: PASSWORD, newPassword: NEW_PASSWORD },
      await tokenOf(changed.phone),
    );
    for (const resetToken of [expiredToken, staleToken]) {
      const res = await call('POST', '/auth/reset-password', {
        resetToken,
        newPassword: 'KhongDuoc@123',
      });
      expect(res.status).toBe(400);
    }
  });

  it('gửi email lỗi thì phản hồi không đổi và không hủy liên kết cũ; chưa cấu hình SMTP thì báo 503', async () => {
    const acc = await account();
    expect((await requestEmail(acc.phone)).status).toBe(200);
    const firstToken = await mailedToken(1);

    mail.send.mockRejectedValueOnce(new Error('SMTP hỏng'));
    expect((await requestEmail(acc.phone)).status).toBe(200);
    await mailedToken(2);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const stored = await prisma.passwordResetRequest.findMany({
      where: { accountId: acc.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(stored).toHaveLength(2);
    expect(stored[0].usedAt).toBeNull();
    expect(stored[1].usedAt).not.toBeNull();
    expect(
      (
        await call('POST', '/auth/reset-password', {
          resetToken: firstToken,
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBe(200);

    mail.isConfigured.mockReturnValue(false);
    expect((await requestEmail(acc.phone)).status).toBe(503);
  });

  it('khôi phục bằng Google Authenticator bị chặn sau 5 lần sai và không lộ tài khoản nào đã kích hoạt', async () => {
    const acc = await account();
    const session = await tokenOf(acc.phone);
    const { secret } = (await call('POST', '/auth/totp/setup', { currentPassword: PASSWORD }, session)).body;
    const step = Math.floor(Date.now() / 30_000);
    await call(
      'POST',
      '/auth/totp/verify-setup',
      { code: generateTotpCode(secret, step - 1) },
      session,
    );
    const verify = (identifier: string, code: string) =>
      call('POST', '/auth/forgot-password/verify-totp', { identifier, code });

    const right = generateTotpCode(secret, Math.floor(Date.now() / 30_000));
    const wrong = right === '111111' ? '222222' : '111111';
    const withoutTotp = await account();
    const failure = await verify(acc.phone, wrong);
    expect(failure.status).toBe(400);
    expect((await verify(withoutTotp.phone, wrong)).body.message).toBe(failure.body.message);
    expect((await verify('0938888888', wrong)).body.message).toBe(failure.body.message);

    // Đổi sang nhập bằng email không được thêm lượt
    await verify(acc.phone, wrong);
    await verify(acc.phone, wrong);
    await verify(acc.email!, wrong);
    await verify(acc.email!, wrong);
    expect((await verify(acc.phone, right)).status).toBe(429);
    expect((await verify(acc.email!, right)).status).toBe(429);
  });

  it('thiết lập Google Authenticator cần đúng mật khẩu; nhập sai không làm mất khóa đang dùng', async () => {
    const acc = await account();
    const session = await tokenOf(acc.phone);
    const setup = (body?: unknown) => call('POST', '/auth/totp/setup', body, session);
    const stored = () => prisma.totpCredential.findUnique({ where: { accountId: acc.id } });

    expect((await setup({})).status).toBe(400);
    expect((await setup({ currentPassword: 'sai-mat-khau' })).status).toBe(400);
    expect(await stored()).toBeNull();

    const { secret } = (await setup({ currentPassword: PASSWORD })).body;
    const code = generateTotpCode(secret, Math.floor(Date.now() / 30_000));
    expect((await call('POST', '/auth/totp/verify-setup', { code }, session)).status).toBe(200);
    const active = await stored();
    expect(active?.verified).toBe(true);

    // Nhập đúng ở trên đã xóa bộ đếm: còn đủ 5 lượt, sau đó mật khẩu đúng cũng phải chờ
    for (let i = 0; i < 5; i += 1) {
      expect((await setup({ currentPassword: 'sai-mat-khau' })).status).toBe(400);
    }
    expect((await setup({ currentPassword: PASSWORD })).status).toBe(429);
    expect(
      (
        await call(
          'POST',
          '/auth/change-password',
          { oldPassword: PASSWORD, newPassword: NEW_PASSWORD },
          session,
        )
      ).status,
    ).toBe(429);
    expect(await stored()).toEqual(active);
    expect(await me(session)).toBe(200);
  });

  it('một mã Google Authenticator gửi đồng thời nhiều lần chỉ dùng được một lần', async () => {
    const acc = await account();
    const secret = generateTotpSecret();
    await prisma.totpCredential.create({
      data: {
        accountId: acc.id,
        secretEncrypted: encryptTotpSecret(secret, DEV_TOTP_ENCRYPTION_KEY),
        verified: true,
      },
    });
    const code = generateTotpCode(secret, Math.floor(Date.now() / 30_000));
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        call('POST', '/auth/forgot-password/verify-totp', { identifier: acc.phone, code }),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 400, 400, 400]);
  });

  it('khóa mã hóa bằng JWT_ACCESS_SECRET cũ vẫn dùng được và được mã hóa lại bằng khóa riêng', async () => {
    const acc = await account();
    const secret = generateTotpSecret();
    const { id } = await prisma.totpCredential.create({
      data: {
        accountId: acc.id,
        secretEncrypted: encryptTotpSecret(secret, JWT_SECRET),
        verified: true,
      },
    });
    const verify = (code: string) =>
      call('POST', '/auth/forgot-password/verify-totp', { identifier: acc.phone, code });
    const step = Math.floor(Date.now() / 30_000);
    expect((await verify(generateTotpCode(secret, step))).status).toBe(200);
    const migrated = await prisma.totpCredential.findUniqueOrThrow({ where: { id } });
    expect(decryptTotpSecret(migrated.secretEncrypted, DEV_TOTP_ENCRYPTION_KEY)).toBe(secret);

    // Khóa không giải mã được thì báo như mã sai, không trả lỗi 500
    await prisma.totpCredential.update({
      where: { id },
      data: { secretEncrypted: encryptTotpSecret(secret, 'mot-khoa-khac'), lastTimeStep: null },
    });
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const broken = await verify(generateTotpCode(secret, step));
      expect(broken.status).toBe(400);
      expect(JSON.stringify(logged.mock.calls)).toContain(id);
      expect(JSON.stringify(logged.mock.calls)).not.toContain(secret);
    } finally {
      logged.mockRestore();
    }
  });

  it('đăng nhập sai, tài khoản không tồn tại và tài khoản Google nhận cùng một thông báo', async () => {
    const acc = await account();
    const wrong = await login(acc.phone, 'sai-mat-khau');
    const unknown = await login('0938888887', 'sai-mat-khau');
    const google = await account({
      authType: 'GOOGLE',
      passwordHash: null,
      googleSub: `google-${randomUUID()}`,
    });
    const googleOnly = await login(google.phone, 'sai-mat-khau');
    expect([wrong.status, unknown.status, googleOnly.status]).toEqual([401, 401, 401]);
    expect(unknown.body.message).toBe(wrong.body.message);
    expect(googleOnly.body.message).toBe(wrong.body.message);
  });

  it('khởi tạo dòng họ cần đúng mã, chặn sau 5 lần sai và không giữ mã trong nhật ký', async () => {
    const outsider = await tokenOf((await account()).phone);
    const founderAccount = await account();
    const founder = await tokenOf(founderAccount.phone);
    const create = (token: string, setupCode?: string) =>
      call(
        'POST',
        '/clans',
        {
          name: 'Họ Thử',
          setupCode,
          ancestor: { fullName: 'Cụ Tổ', gender: 'MALE' },
          creator: { fullName: 'Người Lập', gender: 'MALE' },
        },
        token,
      );

    expect((await call('GET', '/clans/init-status', undefined, founder)).body).toEqual({
      initialized: false,
      canInitialize: true,
      requiresSetupCode: true,
      reason: null,
    });
    expect((await create(outsider)).status).toBe(403);
    for (let i = 0; i < 4; i += 1) expect((await create(outsider, `sai-${i}`)).status).toBe(403);
    expect((await create(outsider, SETUP_CODE)).status).toBe(429);
    expect(await prisma.clan.count()).toBe(0);

    const created = await create(founder, ` ${SETUP_CODE} `);
    expect(created.status).toBe(201);
    expect(
      await prisma.roleAssignment.count({
        where: { accountId: founderAccount.id, type: RoleType.CLAN_HEAD },
      }),
    ).toBe(1);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain(SETUP_CODE);
    expect((await call('GET', '/clans/init-status', undefined, outsider)).body).toMatchObject({
      initialized: true,
      canInitialize: true,
      requiresSetupCode: true,
    });
    expect((await call('GET', '/clans/init-status', undefined, founder)).body).toMatchObject({
      initialized: true,
      canInitialize: false,
      requiresSetupCode: false,
    });
  });

  it('token xác minh đăng ký không dùng được như access token', async () => {
    const challenge = await jwt.signAsync({ purpose: 'register-otp', jti: randomUUID() });
    expect(await me(challenge)).toBe(401);
  });
});
