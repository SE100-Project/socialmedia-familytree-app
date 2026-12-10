import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseTrustProxy } from '../common/trust-proxy';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

describe('NFR-02: IP client cho giới hạn đăng nhập chỉ tin proxy được cấu hình', () => {
  it('parseTrustProxy: mặc định không tin proxy, từ chối true, nhận số hop và dải IP', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('  ')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('TRUE')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('10.0.0.0/8,127.0.0.1')).toBe('10.0.0.0/8,127.0.0.1');
  });

  async function loginWithForwardedFor(
    trustProxy: string | undefined,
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
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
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

  it('TRUST_PROXY=loopback: proxy cục bộ tin cậy nên lấy IP client từ X-Forwarded-For', async () => {
    await expect(loginWithForwardedFor('loopback')).resolves.toBe('1.2.3.4');
  });
});
