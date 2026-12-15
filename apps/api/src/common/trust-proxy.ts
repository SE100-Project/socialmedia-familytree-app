/**
 * Chuyển biến môi trường `TRUST_PROXY` thành giá trị cho Express `app.set('trust proxy', ...)` (NFR-02).
 * - Không đặt / rỗng / `false` → `false`: không tin proxy nào, `req.ip` là địa chỉ kết nối trực tiếp.
 * - `true` → bị từ chối (trả `false`): tin mọi proxy cho phép client tự giả IP qua `X-Forwarded-For`.
 * - Số nguyên dương (vd `1`) → số hop proxy tin cậy.
 * - Chuỗi khác (vd `loopback`, `10.0.0.0/8,127.0.0.1`) → danh sách subnet/IP proxy tin cậy.
 */
export function parseTrustProxy(value?: string | null): false | number | string {
  const raw = value?.trim();
  if (!raw) return false;

  const lowered = raw.toLowerCase();
  if (lowered === 'false' || lowered === 'true') return false;

  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops > 0 ? hops : false;
  }

  return raw;
}
