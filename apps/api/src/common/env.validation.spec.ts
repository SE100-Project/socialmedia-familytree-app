import { validateEnv } from './env.validation';
import { isDevOrTestEnv } from './runtime-env';
import { DEV_TOTP_ENCRYPTION_KEY } from './totp';

const base = {
  DATABASE_URL: 'postgresql://u:mat-khau-csdl@localhost:5432/giapha?schema=public',
  JWT_ACCESS_SECRET: 'local-development-secret-change-me',
};
const production = {
  ...base,
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'k'.repeat(48),
  WEB_ORIGIN: 'https://giapha.example.test',
  TOTP_ENCRYPTION_KEY: 't'.repeat(48),
};

describe('validateEnv: kiểm tra biến môi trường khi khởi động', () => {
  it('máy phát triển chỉ cần NODE_ENV, DATABASE_URL và JWT_ACCESS_SECRET', () => {
    const env = { ...base, NODE_ENV: 'development' };
    expect(validateEnv(env)).toBe(env);
  });

  it('chưa đặt NODE_ENV thì không khởi động và chỉ rõ cách sửa', () => {
    expect(() => validateEnv(base)).toThrow('thêm NODE_ENV=development vào apps/api/.env');
    expect(() => validateEnv({ ...base, NODE_ENV: '  ' })).toThrow('NODE_ENV chưa được đặt');
  });

  it('gom mọi lỗi vào một thông báo và không in giá trị bí mật', () => {
    let message = '';
    try {
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'mysql://u:mat-khau-csdl@localhost/giapha',
        JWT_ACCESS_SECRET: 'khoa-qua-ngan',
        PORT: '70000',
      });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('DATABASE_URL phải là địa chỉ PostgreSQL');
    expect(message).toContain('JWT_ACCESS_SECRET phải là chuỗi ngẫu nhiên từ 32 ký tự');
    expect(message).toContain('PORT phải là số nguyên');
    expect(message).toContain('WEB_ORIGIN chưa được đặt');
    expect(message).not.toContain('mat-khau-csdl');
    expect(message).not.toContain('khoa-qua-ngan');
  });

  it('production chấp nhận cấu hình đầy đủ và từ chối khóa mẫu có trong kho mã', () => {
    expect(validateEnv(production)).toBe(production);
    for (const sample of [
      'doi-chuoi-nay-thanh-chuoi-ngau-nhien-dai',
      'local-development-secret-change-me',
    ]) {
      expect(() => validateEnv({ ...production, JWT_ACCESS_SECRET: sample })).toThrow(
        'không dùng lại chuỗi mẫu',
      );
    }
  });

  it('production bắt buộc có TOTP_ENCRYPTION_KEY riêng, khác khóa ký token', () => {
    const { TOTP_ENCRYPTION_KEY: _omitted, ...withoutKey } = production;
    expect(() => validateEnv(withoutKey)).toThrow('TOTP_ENCRYPTION_KEY chưa được đặt');
    for (const key of ['ngan', DEV_TOTP_ENCRYPTION_KEY, production.JWT_ACCESS_SECRET]) {
      expect(() => validateEnv({ ...production, TOTP_ENCRYPTION_KEY: key })).toThrow(
        'TOTP_ENCRYPTION_KEY phải là chuỗi ngẫu nhiên',
      );
    }
  });

  it('WEB_ORIGIN nhận nhiều địa chỉ, sai một địa chỉ là báo lỗi', () => {
    const list = 'https://giapha.example.test, https://www.giapha.example.test/';
    expect(validateEnv({ ...production, WEB_ORIGIN: list })).toBeTruthy();
    for (const bad of ['https://giapha.example.test, *', 'giapha.example.test']) {
      expect(() => validateEnv({ ...production, WEB_ORIGIN: bad })).toThrow('WEB_ORIGIN phải là');
    }
    expect(() => validateEnv({ ...production, WEB_ORIGIN: ' , ' })).toThrow(
      'WEB_ORIGIN chưa được đặt',
    );
  });

  it('JWT_ACCESS_TTL thiếu đơn vị hoặc bằng 0 bị từ chối', () => {
    const env = { ...base, NODE_ENV: 'development' };
    for (const ttl of ['15m', '1 h', '7d']) {
      expect(validateEnv({ ...env, JWT_ACCESS_TTL: ttl })).toBeTruthy();
    }
    for (const ttl of ['900', '15 phut', '0s', '0m']) {
      expect(() => validateEnv({ ...env, JWT_ACCESS_TTL: ttl })).toThrow('JWT_ACCESS_TTL phải có');
    }
  });

  it('NODE_ENV lạ được kiểm như máy chủ thật', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'staging' })).toThrow('WEB_ORIGIN chưa được đặt');
  });
});

describe('isDevOrTestEnv', () => {
  it.each(['development', '  development  ', 'test', ' test '])(
    'chấp nhận %p sau khi cắt khoảng trắng',
    (nodeEnv) => {
      expect(isDevOrTestEnv(nodeEnv)).toBe(true);
    },
  );

  it.each(['production', '  production  ', 'staging', '', '   ', undefined, 'DEVELOPMENT'])(
    'từ chối %p',
    (nodeEnv) => {
      expect(isDevOrTestEnv(nodeEnv)).toBe(false);
    },
  );
});
