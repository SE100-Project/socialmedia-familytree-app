import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseTrustProxy } from '../common/trust-proxy';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginRateLimitService } from './login-rate-limit.service';
import { TokenRevocationService } from './token-revocation.service';

describe('NFR-02: IP client cho giới hạn đăng nhập chỉ tin proxy được cấu hình', () => {
  it('parseTrustProxy: mặc định không tin proxy, từ chối true, nhận số hop, IP proxy cụ thể và dải IP', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('  ')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('TRUE')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('172.30.0.20')).toBe('172.30.0.20');
    expect(parseTrustProxy('10.0.0.0/8,127.0.0.1')).toBe('10.0.0.0/8,127.0.0.1');
  });

  async function loginWithForwardedFor(
    trustProxy: string | undefined,
    forwardedFor = '1.2.3.4',
  ): Promise<string | undefined> {
    const login = jest.fn().mockResolvedValue({ accessToken: 'x' });
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: { login } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', parseTrustProxy(trustProxy));
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    try {
      const url = `${await app.getUrl()}/api/auth/login`.replace('[::1]', '127.0.0.1');
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': forwardedFor },
        body: JSON.stringify({ identifier: '0912345678', password: 'secret123' }),
      });
      expect(res.status).toBe(200);
      expect(login).toHaveBeenCalledTimes(1);
      return login.mock.calls[0][1];
    } finally {
      await app.close();
    }
  }

  it('Không cấu hình TRUST_PROXY: bỏ qua X-Forwarded-For giả, dùng IP kết nối trực tiếp', async () => {
    await expect(loginWithForwardedFor(undefined)).resolves.toBe('127.0.0.1');
  });

  it('TRUST_PROXY=true bị từ chối: vẫn dùng IP kết nối trực tiếp', async () => {
    await expect(loginWithForwardedFor('true')).resolves.toBe('127.0.0.1');
  });

  it('TRUST_PROXY chỉ tin IP proxy Docker (172.30.0.20): kết nối trực tiếp từ 127.0.0.1 không thể giả X-Forwarded-For', async () => {
    await expect(loginWithForwardedFor('172.30.0.20', '203.0.113.55')).resolves.toBe('127.0.0.1');
  });

  it('TRUST_PROXY=loopback: proxy cục bộ tin cậy nên lấy IP client từ X-Forwarded-For và bỏ qua phần tử giả phía trước', async () => {
    await expect(loginWithForwardedFor('loopback', '1.2.3.4')).resolves.toBe('1.2.3.4');
    await expect(loginWithForwardedFor('loopback', '9.9.9.9, 198.51.100.10')).resolves.toBe(
      '198.51.100.10',
    );
  });

  it('Qua proxy tin cậy (TRUST_PROXY=127.0.0.1): hai IP client khác nhau có bộ đếm rate-limit riêng và không lách được bằng X-Forwarded-For giả', async () => {
    const moduleRef = await Test.createTestingModule({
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
      controllers: [AuthController],
      providers: [AuthService, TokenRevocationService, LoginRateLimitService],
    }).compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', parseTrustProxy('127.0.0.1'));
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');

    const prisma = moduleRef.get(PrismaService);
    const rateLimit = moduleRef.get(LoginRateLimitService);
    const clientIpA = '198.51.100.10';
    const clientIpB = '198.51.100.20';
    const seedMemberPhone = '0901000003';
    const usedIdentifiers = Array.from(
      { length: LoginRateLimitService.IP_MAX_ATTEMPTS + 2 },
      (_, i) => `09175550${String(i).padStart(2, '0')}`,
    );
    const cleanupKeys = [
      `ip:${clientIpA}`,
      `ip:${clientIpB}`,
      `id:${seedMemberPhone}`,
      ...usedIdentifiers.map((phone) => `id:${phone}`),
    ];

    try {
      await rateLimit.reset(cleanupKeys);
      const url = `${await app.getUrl()}/api/auth/login`.replace('[::1]', '127.0.0.1');

      // Client A đi qua proxy tin cậy và thử sai đủ 20 lần với các SĐT khác nhau
      for (let i = 0; i < LoginRateLimitService.IP_MAX_ATTEMPTS; i++) {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': clientIpA,
          },
          body: JSON.stringify({
            identifier: usedIdentifiers[i],
            password: 'WrongPassword123!',
          }),
        });
        expect(res.status).toBe(401);
      }

      // Lần thứ 21 từ Client A bị chặn 429
      const blockedA = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIpA,
        },
        body: JSON.stringify({
          identifier: usedIdentifiers[LoginRateLimitService.IP_MAX_ATTEMPTS],
          password: 'WrongPassword123!',
        }),
      });
      expect(blockedA.status).toBe(429);

      // Client A tự thêm IP giả phía trước header, proxy tin cậy (xfwd: true) nối thêm IP thật ở cuối -> vẫn bị 429
      const spoofedA = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': `203.0.113.99, ${clientIpA}`,
        },
        body: JSON.stringify({
          identifier: usedIdentifiers[LoginRateLimitService.IP_MAX_ATTEMPTS + 1],
          password: 'WrongPassword123!',
        }),
      });
      expect(spoofedA.status).toBe(429);

      // Client B đi qua cùng proxy tin cậy vẫn có bộ đếm riêng -> đăng nhập hợp lệ trả 200 OK
      const allowedB = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIpB,
        },
        body: JSON.stringify({
          identifier: seedMemberPhone,
          password: 'Dev@123456',
        }),
      });
      expect(allowedB.status).toBe(200);
      const bodyB = (await allowedB.json()) as { accessToken?: string };
      expect(bodyB.accessToken).toBeTruthy();

      // Client B nhập sai mật khẩu cũng nhận 401 (không bị ảnh hưởng bởi bộ đếm đã chạm ngưỡng của Client A)
      const wrongPassB = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIpB,
        },
        body: JSON.stringify({
          identifier: usedIdentifiers[LoginRateLimitService.IP_MAX_ATTEMPTS + 1],
          password: 'WrongPassword123!',
        }),
      });
      expect(wrongPassB.status).toBe(401);
    } finally {
      await rateLimit.reset(cleanupKeys);
      await prisma.$disconnect();
      await app.close();
    }
  });
});
