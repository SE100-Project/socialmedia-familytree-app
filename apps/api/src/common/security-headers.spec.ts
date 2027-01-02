import type { Request, Response } from 'express';
import { securityHeadersMiddleware } from './security-headers';

function makeMockRes() {
  const headers = new Map<string, string>();
  const res = {
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    setHeader: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    },
  };
  return { res: res as unknown as Response, headers };
}

describe('securityHeadersMiddleware', () => {
  const previousNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });

  it('gắn đủ các security header và bật HSTS ở môi trường production', () => {
    process.env.NODE_ENV = 'production';
    const { res, headers } = makeMockRes();
    const next = jest.fn();

    securityHeadersMiddleware({} as Request, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(headers.get('permissions-policy')).toBe(
      'camera=(self), microphone=(self), geolocation=()',
    );
    expect(headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('không gắn HSTS ở môi trường test/development và không ghi đè header đặt trước', () => {
    process.env.NODE_ENV = 'development';
    const { res, headers } = makeMockRes();
    headers.set('x-frame-options', 'SAMEORIGIN');
    const next = jest.fn();

    securityHeadersMiddleware({} as Request, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(headers.has('strict-transport-security')).toBe(false);
  });
});
