import type { Request, Response } from 'express';
import {
  clearRefreshCookie,
  parseCookieHeader,
  readRefreshCookie,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  resolveRefreshCookieOptions,
  setRefreshCookie,
} from './refresh-cookie';

describe('refresh-cookie helpers', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSameSite = process.env.COOKIE_SAME_SITE;

  afterEach(() => {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;

    if (prevSameSite === undefined) delete process.env.COOKIE_SAME_SITE;
    else process.env.COOKIE_SAME_SITE = prevSameSite;
  });

  it('phân tích đúng header Cookie nhiều cặp và chịu được chuỗi percent-encoding lỗi', () => {
    expect(parseCookieHeader(undefined)).toEqual({});
    expect(parseCookieHeader('')).toEqual({});
    expect(parseCookieHeader(`foo=bar; ${REFRESH_COOKIE_NAME}=abc%2F123; bad=%E0%A4%A; empty=`)).toEqual({
      foo: 'bar',
      [REFRESH_COOKIE_NAME]: 'abc/123',
      bad: '%E0%A4%A',
      empty: '',
    });
  });

  it('đọc refresh cookie từ req.headers.cookie và bỏ qua giá trị rỗng', () => {
    expect(readRefreshCookie(undefined)).toBeNull();
    expect(readRefreshCookie({ headers: {} } as Request)).toBeNull();
    expect(
      readRefreshCookie({ headers: { cookie: `${REFRESH_COOKIE_NAME}=   ` } } as Request),
    ).toBeNull();
    expect(
      readRefreshCookie({
        headers: { cookie: `other=1; ${REFRESH_COOKIE_NAME}=token-xyz` },
      } as Request),
    ).toBe('token-xyz');
  });

  it('thiết lập cờ HttpOnly, path, sameSite và secure đúng theo môi trường', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.COOKIE_SAME_SITE;
    expect(resolveRefreshCookieOptions(60_000)).toEqual({
      httpOnly: true,
      path: REFRESH_COOKIE_PATH,
      sameSite: 'lax',
      secure: false,
      maxAge: 60_000,
    });

    process.env.COOKIE_SAME_SITE = 'none';
    expect(resolveRefreshCookieOptions()).toEqual({
      httpOnly: true,
      path: REFRESH_COOKIE_PATH,
      sameSite: 'none',
      secure: true,
    });

    process.env.NODE_ENV = 'production';
    delete process.env.COOKIE_SAME_SITE;
    expect(resolveRefreshCookieOptions()).toEqual({
      httpOnly: true,
      path: REFRESH_COOKIE_PATH,
      sameSite: 'lax',
      secure: true,
    });
  });

  it('gọi res.cookie và res.clearCookie với đúng cấu hình, an toàn khi res undefined', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.COOKIE_SAME_SITE;

    expect(() => setRefreshCookie(undefined, 'tok', 1000)).not.toThrow();
    expect(() => clearRefreshCookie(undefined)).not.toThrow();

    const cookie = jest.fn();
    const clearCookie = jest.fn();
    const res = { cookie, clearCookie } as unknown as Response;

    setRefreshCookie(res, 'raw-rt', 3600);
    expect(cookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, 'raw-rt', {
      httpOnly: true,
      path: REFRESH_COOKIE_PATH,
      sameSite: 'lax',
      secure: false,
      maxAge: 3600,
    });

    clearRefreshCookie(res);
    expect(clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      path: REFRESH_COOKIE_PATH,
      sameSite: 'lax',
      secure: false,
    });
  });
});
