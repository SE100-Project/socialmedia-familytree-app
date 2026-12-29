import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { DATABASE_CHECK_TIMEOUT_MS, HealthController } from './health.controller';

describe('HealthController', () => {
  const queryRaw = jest.fn();
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw: queryRaw } }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/health`;
  }, 20_000);

  afterAll(() => app.close());

  const statusOf = async (path: string) => (await fetch(url + path)).status;

  it('CSDL sống: cả ba đường dẫn trả 200', async () => {
    queryRaw.mockResolvedValue([{ ok: 1 }]);
    expect(await Promise.all(['', '/ready', '/live'].map(statusOf))).toEqual([200, 200, 200]);
  });

  it('CSDL lỗi: chưa sẵn sàng (503) nhưng tiến trình vẫn sống', async () => {
    queryRaw.mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await Promise.all(['', '/ready', '/live'].map(statusOf))).toEqual([503, 503, 200]);
  });

  it('/live cho biết commit đang chạy khi máy chủ có cung cấp', async () => {
    const previous = process.env.RENDER_GIT_COMMIT;
    const live = async () => (await fetch(`${url}/live`)).json();
    try {
      delete process.env.RENDER_GIT_COMMIT;
      expect(await live()).toEqual({ status: 'ok' });
      process.env.RENDER_GIT_COMMIT = '518b908aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      expect(await live()).toEqual({ status: 'ok', commit: '518b908' });
    } finally {
      if (previous === undefined) delete process.env.RENDER_GIT_COMMIT;
      else process.env.RENDER_GIT_COMMIT = previous;
    }
  });

  it('CSDL treo: trả 503 sau thời hạn thay vì chờ mãi', async () => {
    queryRaw.mockReturnValue(new Promise(() => undefined));
    const startedAt = performance.now();
    expect(await statusOf('/ready')).toBe(503);
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(DATABASE_CHECK_TIMEOUT_MS - 50);
  });
});
