import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const API_DIR = resolve(__dirname, '../..');
const SEED_PATH = resolve(API_DIR, 'prisma/seed.ts');

describe('prisma/seed.ts hardening (PR 2A / P1)', () => {
  it.each(['production', 'PRODUCTION', '  production  '])(
    'từ chối chạy khi NODE_ENV=%p trước khi kết nối CSDL',
    (nodeEnv) => {
      const result = spawnSync(
        process.execPath,
        ['--experimental-strip-types', SEED_PATH],
        {
          cwd: API_DIR,
          env: {
            ...process.env,
            NODE_ENV: nodeEnv,
            SEED_TOTP_SECRET: '',
            DATABASE_URL: 'postgresql://invalid:invalid@127.0.0.1:1/nonexistent',
          },
          encoding: 'utf8',
          timeout: 15_000,
        },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'Từ chối chạy prisma/seed.ts trên môi trường production',
      );
    },
  );

  it.each(['not-base32!', '1890'])(
    'từ chối chạy khi SEED_TOTP_SECRET=%p chứa ký tự ngoài Base32 trước khi kết nối CSDL',
    (seedTotpSecret) => {
      const result = spawnSync(
        process.execPath,
        ['--experimental-strip-types', SEED_PATH],
        {
          cwd: API_DIR,
          env: {
            ...process.env,
            NODE_ENV: 'development',
            SEED_TOTP_SECRET: seedTotpSecret,
            DATABASE_URL: 'postgresql://invalid:invalid@127.0.0.1:1/nonexistent',
          },
          encoding: 'utf8',
          timeout: 15_000,
        },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('SEED_TOTP_SECRET không đúng định dạng Base32');
    },
  );

  it.each(['====', 'A'])(
    'từ chối chạy khi SEED_TOTP_SECRET=%p giải mã Base32 ra rỗng trước khi kết nối CSDL',
    (seedTotpSecret) => {
      const result = spawnSync(
        process.execPath,
        ['--experimental-strip-types', SEED_PATH],
        {
          cwd: API_DIR,
          env: {
            ...process.env,
            NODE_ENV: 'development',
            SEED_TOTP_SECRET: seedTotpSecret,
            DATABASE_URL: 'postgresql://invalid:invalid@127.0.0.1:1/nonexistent',
          },
          encoding: 'utf8',
          timeout: 15_000,
        },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('SEED_TOTP_SECRET không hợp lệ');
    },
  );

  it('đọc TOTP_ENCRYPTION_KEY, chỉ tạo TOTP mẫu khi có SEED_TOTP_SECRET, dùng chung DEV_TOTP_ENCRYPTION_KEY, không fallback JWT_ACCESS_SECRET và không hardcode secret RFC mẫu', () => {
    const source = readFileSync(SEED_PATH, 'utf8');
    const envExample = readFileSync(resolve(API_DIR, '../../.env.example'), 'utf8');

    expect(source).toContain('TOTP_ENCRYPTION_KEY');
    expect(source).toContain('SEED_TOTP_SECRET');
    expect(source).toContain('DEV_TOTP_ENCRYPTION_KEY');
    expect(source).not.toContain('process.env.JWT_ACCESS_SECRET');
    expect(source).not.toContain('JBSWY3DPEHPK3PXP');
    expect(envExample).toContain('SEED_TOTP_SECRET=');
  });
});
