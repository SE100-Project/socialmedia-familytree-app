import { isDevOrTestEnv } from './runtime-env';

const MIN_SECRET_LENGTH = 32;

/** Chuỗi mẫu nằm công khai trong kho mã, không được dùng để ký token trên máy chủ thật. */
const SAMPLE_SECRETS = new Set([
  'doi-chuoi-nay-thanh-chuoi-ngau-nhien-dai',
  'local-development-secret-change-me',
  'ci-test-secret-change-me',
]);

function read(env: Record<string, unknown>, key: string): string {
  const raw = env[key];
  return typeof raw === 'string' ? raw.trim() : raw === undefined || raw === null ? '' : String(raw);
}

function isUrlWithProtocol(value: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * Kiểm tra biến môi trường khi khởi động (ConfigModule.forRoot({ validate })).
 * Gom mọi lỗi vào một thông báo; chỉ nêu tên biến, không in giá trị vì có thể là bí mật.
 */
export function validateEnv(env: Record<string, unknown>): Record<string, unknown> {
  const errors: string[] = [];
  const nodeEnv = read(env, 'NODE_ENV');

  if (!nodeEnv) {
    errors.push(
      'NODE_ENV chưa được đặt. Chạy trên máy cá nhân thì thêm NODE_ENV=development vào apps/api/.env; máy chủ thật thì đặt NODE_ENV=production.',
    );
  }

  const databaseUrl = read(env, 'DATABASE_URL');
  if (!databaseUrl) {
    errors.push('DATABASE_URL chưa được đặt.');
  } else if (!isUrlWithProtocol(databaseUrl, ['postgresql:', 'postgres:'])) {
    errors.push('DATABASE_URL phải là địa chỉ PostgreSQL (postgresql://...).');
  }

  const jwtSecret = read(env, 'JWT_ACCESS_SECRET');
  if (!jwtSecret) {
    errors.push('JWT_ACCESS_SECRET chưa được đặt.');
  }

  const port = read(env, 'PORT');
  if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
    errors.push('PORT phải là số nguyên từ 1 đến 65535.');
  }

  const webOrigin = read(env, 'WEB_ORIGIN');
  if (webOrigin && !isUrlWithProtocol(webOrigin, ['http:', 'https:'])) {
    errors.push('WEB_ORIGIN phải là địa chỉ http:// hoặc https://.');
  }

  if (nodeEnv && !isDevOrTestEnv(nodeEnv)) {
    if (jwtSecret && (jwtSecret.length < MIN_SECRET_LENGTH || SAMPLE_SECRETS.has(jwtSecret))) {
      errors.push(
        `JWT_ACCESS_SECRET phải là chuỗi ngẫu nhiên từ ${MIN_SECRET_LENGTH} ký tự, không dùng lại chuỗi mẫu.`,
      );
    }
    if (!webOrigin) {
      errors.push('WEB_ORIGIN chưa được đặt (dùng cho CORS và liên kết trong email).');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Cấu hình môi trường chưa hợp lệ:\n- ${errors.join('\n- ')}`);
  }
  return env;
}
