import type { AddressInfo } from 'node:net';
import { Controller, Get, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureApp } from '../app.setup';
import { AppLogger } from './app-logger';
import { currentRequestId } from './request-context';

@Controller()
class DemoController {
  @Get('things/:id')
  async thing() {
    await new Promise((resolve) => setTimeout(resolve, 5));
    new Logger('Demo').warn('đang xử lý');
    return { requestId: currentRequestId() };
  }

  @Get('health')
  health() {
    return { status: 'ok' };
  }
}

@Module({ controllers: [DemoController] })
class DemoModule {}

jest.setTimeout(20_000);

describe('Mã yêu cầu và log JSON', () => {
  const previousEnv = process.env.NODE_ENV;
  let app: NestExpressApplication;
  let output: string[];

  async function start(nodeEnv: string): Promise<string> {
    process.env.NODE_ENV = nodeEnv;
    output = [];
    const capture = (chunk: unknown) => {
      output.push(String(chunk));
      return true;
    };
    jest.spyOn(process.stdout, 'write').mockImplementation(capture);
    jest.spyOn(process.stderr, 'write').mockImplementation(capture);
    app = await NestFactory.create<NestExpressApplication>(DemoModule, { logger: new AppLogger() });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  }

  const logs = () =>
    output
      .join('')
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Record<string, any>);

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose', 'fatal']);
    process.env.NODE_ENV = previousEnv;
  });

  it('máy chủ thật: header, log của service và dòng tổng kết dùng chung một mã, không lộ đường dẫn thật', async () => {
    const url = await start('production');
    const res = await fetch(`${url}/things/ma-bi-mat?q=ten-nguoi`);
    const id = res.headers.get('x-request-id');
    expect((await res.json()).requestId).toBe(id);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const mine = logs().filter((line) => line.requestId === id);
    expect(mine).toEqual([
      expect.objectContaining({ level: 'warn', context: 'Demo', message: 'đang xử lý' }),
      expect.objectContaining({
        context: 'HTTP',
        message: {
          method: 'GET',
          route: '/api/things/:id',
          statusCode: 200,
          durationMs: expect.any(Number),
        },
      }),
    ]);
    expect(output.join('')).not.toMatch(/ma-bi-mat|ten-nguoi/);
  });

  it('qua proxy thì ghi số chặng để chọn TRUST_PROXY, không ghi địa chỉ IP', async () => {
    const url = await start('production');
    await fetch(`${url}/things/1`, {
      headers: { 'x-forwarded-for': '203.0.113.7, 198.51.100.10' },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const line = logs().find((entry) => entry.context === 'HTTP');
    expect(line?.message).toMatchObject({ forwardedHops: 2 });
    expect(output.join('')).not.toMatch(/203\.0\.113|198\.51\.100/);
  });

  it('không tính phần trống trong X-Forwarded-For là một chặng', async () => {
    const url = await start('production');
    for (const header of ['', ' , ', '203.0.113.7, ,']) {
      await fetch(`${url}/things/1`, { headers: { 'x-forwarded-for': header } });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const hops = logs()
      .filter((entry) => entry.context === 'HTTP')
      .map((entry) => entry.message.forwardedHops);
    expect(hops).toEqual([undefined, undefined, 1]);
  });

  it('mỗi yêu cầu chạy cùng lúc giữ đúng mã của mình', async () => {
    const url = await start('production');
    const ids = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const res = await fetch(`${url}/things/1`);
        expect((await res.json()).requestId).toBe(res.headers.get('x-request-id'));
        return res.headers.get('x-request-id');
      }),
    );
    expect(new Set(ids).size).toBe(10);
  });

  it('giữ mã proxy gửi nếu đúng dạng, thay mã khác nếu lạ, không ghi log health', async () => {
    const url = await start('production');
    const send = async (id: string) =>
      (await fetch(`${url}/health`, { headers: { 'x-request-id': id } })).headers.get(
        'x-request-id',
      );
    expect(await send('proxy-abc_123456')).toBe('proxy-abc_123456');
    expect(await send('a b"}')).toMatch(/^[0-9a-f-]{36}$/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(logs().filter((line) => line.context === 'HTTP')).toEqual([]);
  });

  it('môi trường phát triển giữ log dạng chữ và không ghi từng yêu cầu', async () => {
    const url = await start('development');
    await fetch(`${url}/things/1`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(logs()).toEqual([]);
    expect(output.join('')).toContain('đang xử lý');
    expect(output.join('')).not.toContain('durationMs');
  });
});
