import type { Request, Response } from 'express';
import { createHttpRateLimitMiddleware } from './http-rate-limit';

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    method: 'GET',
    url: '/api/posts',
    originalUrl: '/api/posts',
    ip: '198.51.100.10',
    ...overrides,
  } as Request;
}

function makeRes() {
  const headers = new Map<string, string>();
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const res = {
    setHeader: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    },
    status,
    json,
  };
  return { res: res as unknown as Response, headers, status, json };
}

describe('createHttpRateLimitMiddleware', () => {
  it('cho phép request trong ngưỡng và trả 429 kèm Retry-After khi vượt ngưỡng', () => {
    let currentTime = 1_700_000_000_000;
    const middleware = createHttpRateLimitMiddleware({
      enabled: true,
      maxRequests: 2,
      windowMs: 10_000,
      now: () => currentTime,
    });

    const next = jest.fn();
    const first = makeRes();
    middleware(makeReq(), first.res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(first.headers.get('x-ratelimit-limit')).toBe('2');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('1');

    const second = makeRes();
    middleware(makeReq(), second.res, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(second.headers.get('x-ratelimit-remaining')).toBe('0');

    const third = makeRes();
    middleware(makeReq(), third.res, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(third.status).toHaveBeenCalledWith(429);
    expect(third.headers.get('retry-after')).toBe('10');
    expect(third.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 429,
        code: 'RATE_LIMITED',
        path: '/api/posts',
      }),
    );

    // Sau khi hết cửa sổ thời gian, bộ đếm được đặt lại
    currentTime += 10_001;
    const afterWindow = makeRes();
    middleware(makeReq(), afterWindow.res, next);
    expect(next).toHaveBeenCalledTimes(3);
    expect(afterWindow.headers.get('x-ratelimit-remaining')).toBe('1');
  });

  it('bỏ qua OPTIONS và /api/health/live', () => {
    const middleware = createHttpRateLimitMiddleware({
      enabled: true,
      maxRequests: 1,
      windowMs: 60_000,
    });
    const next = jest.fn();

    for (let i = 0; i < 5; i += 1) {
      middleware(makeReq({ method: 'OPTIONS' }), makeRes().res, next);
      middleware(
        makeReq({ url: '/api/health/live', originalUrl: '/api/health/live' }),
        makeRes().res,
        next,
      );
    }
    expect(next).toHaveBeenCalledTimes(10);
  });
});
