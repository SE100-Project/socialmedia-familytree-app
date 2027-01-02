import type { NextFunction, Request, Response } from 'express';
import { isDevOrTestEnv } from './runtime-env';

/**
 * Gắn các HTTP security header cơ bản cho toàn bộ phản hồi API (không phụ thuộc thư viện ngoài).
 * - Không ghi đè nếu route đã đặt giá trị riêng.
 * - Cross-Origin-Resource-Policy dùng `cross-origin` vì API phục vụ frontend tách domain (Vercel/Render)
 *   và bảo vệ truy cập bằng CORS allowlist + Bearer token.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  if (!res.getHeader('X-Content-Type-Options')) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  if (!res.getHeader('X-Frame-Options')) {
    res.setHeader('X-Frame-Options', 'DENY');
  }
  if (!res.getHeader('Referrer-Policy')) {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!res.getHeader('Cross-Origin-Resource-Policy')) {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
  if (!res.getHeader('Permissions-Policy')) {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  }
  if (!isDevOrTestEnv() && !res.getHeader('Strict-Transport-Security')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}
