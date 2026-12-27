/**
 * Môi trường phát triển hoặc kiểm thử, phải được khai báo tường minh qua NODE_ENV.
 * Mọi giá trị khác, kể cả chưa đặt, được coi như máy chủ thật để không vô tình mở tiện ích dành cho lập trình viên.
 */
export function isDevOrTestEnv(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv === 'development' || nodeEnv === 'test';
}
