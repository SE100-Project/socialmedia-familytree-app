import type { AddressInfo } from 'node:net';
import { Body, Controller, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureApp } from './app.setup';

@Controller('echo')
class EchoController {
  @Post()
  echo(@Body() body: Record<string, unknown>) {
    return { size: JSON.stringify(body).length };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

// Lần khởi tạo Nest và Swagger đầu tiên có thể vượt 5 giây trên máy đang bận
jest.setTimeout(20_000);

describe('configureApp: CORS, Swagger và lỗi từ nội dung gửi lên', () => {
  const previous = { NODE_ENV: process.env.NODE_ENV, WEB_ORIGIN: process.env.WEB_ORIGIN };
  let app: NestExpressApplication;

  async function start(nodeEnv: string, webOrigin?: string): Promise<string> {
    process.env.NODE_ENV = nodeEnv;
    if (webOrigin === undefined) delete process.env.WEB_ORIGIN;
    else process.env.WEB_ORIGIN = webOrigin;
    app = await NestFactory.create<NestExpressApplication>(EchoModule, { logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  }

  const allowedOrigin = async (url: string, origin: string) =>
    (await fetch(`${url}/echo`, { method: 'OPTIONS', headers: { Origin: origin } })).headers.get(
      'access-control-allow-origin',
    );

  afterEach(async () => {
    await app.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('production đóng Swagger, gắn security headers và chỉ cho các địa chỉ trong WEB_ORIGIN', async () => {
    const url = await start('production', 'https://a.example.test, https://b.example.test/');
    for (const path of ['/docs', '/docs-json']) {
      const res = await fetch(url + path);
      expect(res.status).toBe(404);
      expect(res.headers.has('x-powered-by')).toBe(false);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
    }
    expect(await allowedOrigin(url, 'https://a.example.test')).toBe('https://a.example.test');
    expect(await allowedOrigin(url, 'https://b.example.test')).toBe('https://b.example.test');
    expect(await allowedOrigin(url, 'https://la.example.test')).toBeNull();
  });

  it('development mở Swagger và dùng địa chỉ mặc định khi chưa đặt WEB_ORIGIN', async () => {
    const url = await start('development');
    expect((await fetch(`${url}/docs-json`)).status).toBe(200);
    expect(await allowedOrigin(url, 'http://localhost:5173')).toBe('http://localhost:5173');
  });

  it('nội dung quá lớn trả 413, JSON hỏng trả 400', async () => {
    const url = await start('test');
    const post = (body: string) =>
      fetch(`${url}/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    const tooLarge = await post(JSON.stringify({ text: 'x'.repeat(200_000) }));
    expect(tooLarge.status).toBe(413);
    expect((await tooLarge.json()).message).toBe('Nội dung gửi lên quá lớn.');
    expect((await post('{hỏng')).status).toBe(400);
    expect((await post('{"ok":1}')).status).toBe(201);
  });
});
