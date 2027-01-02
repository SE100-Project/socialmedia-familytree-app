import type { CookieOptions, Request, Response } from 'express';
import { isDevOrTestEnv } from '../common/runtime-env';

export const REFRESH_COOKIE_NAME = 'gp_rt';
export const REFRESH_COOKIE_PATH = '/api/auth';

/** Phân tích header Cookie thủ công, không thêm phụ thuộc bên ngoài. */
export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (!key) continue;
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }

  return result;
}

/** Đọc refresh token từ cookie HttpOnly trên request hiện tại. */
export function readRefreshCookie(req?: Request): string | null {
  const header = req?.headers?.cookie;
  const raw = typeof header === 'string' ? header : Array.isArray(header) ? header.join('; ') : '';
  const cookies = parseCookieHeader(raw);
  const value = cookies[REFRESH_COOKIE_NAME]?.trim();
  return value ? value : null;
}

/** Tính tùy chọn cookie HttpOnly theo môi trường chạy và COOKIE_SAME_SITE. */
export function resolveRefreshCookieOptions(maxAgeMs?: number): CookieOptions {
  const sameSite: CookieOptions['sameSite'] =
    process.env.COOKIE_SAME_SITE?.trim().toLowerCase() === 'none' ? 'none' : 'lax';
  const secure = !isDevOrTestEnv() || sameSite === 'none';

  const options: CookieOptions = {
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
    sameSite,
    secure,
  };

  if (maxAgeMs !== undefined) {
    options.maxAge = maxAgeMs;
  }

  return options;
}

/** Gắn cookie refresh token vào response khi Express response khả dụng. */
export function setRefreshCookie(
  res: Response | undefined,
  rawToken: string,
  maxAgeMs: number,
): void {
  if (!res || typeof res.cookie !== 'function') return;
  res.cookie(REFRESH_COOKIE_NAME, rawToken, resolveRefreshCookieOptions(maxAgeMs));
}

/** Xóa cookie refresh token trên trình duyệt. */
export function clearRefreshCookie(res: Response | undefined): void {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie(REFRESH_COOKIE_NAME, resolveRefreshCookieOptions());
}
