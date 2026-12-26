export const DEFAULT_WEB_ORIGIN = 'http://localhost:5173';

/**
 * WEB_ORIGIN nhận một hoặc nhiều địa chỉ, cách nhau bằng dấu phẩy.
 * Địa chỉ đầu tiên là trang chính, dùng cho liên kết trong email; tất cả đều được phép gọi API (CORS).
 */
export function parseWebOrigins(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}
