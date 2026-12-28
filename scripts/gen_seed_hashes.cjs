/**
 * Sinh hash argon2id cho mật khẩu dev seed legacy.
 * Chạy một lần để lấy hash, rồi dán vào docs/archive/seed_dev.sql.
 *
 * Cách dùng:
 *   SEED_DEV_PASSWORD="<mat-khau-dev>" node scripts/gen_seed_hashes.cjs
 *
 * Yêu cầu: @node-rs/argon2 đã được cài (dependencies của apps/api).
 */

'use strict';

const path = require('node:path');
const { createRequire } = require('node:module');

let argon2;
try {
  argon2 = require('@node-rs/argon2');
} catch {
  const apiRequire = createRequire(path.join(__dirname, '..', 'apps', 'api', 'package.json'));
  argon2 = apiRequire('@node-rs/argon2');
}

const SEED_ACCOUNTS = [
  'TK-001 truongho@giapha.vn',
  'TK-002 truongchi@giapha.vn',
  'TK-003 thanhvien@giapha.vn',
];

const OPTIONS = {
  algorithm: argon2.Algorithm.Argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 4,
};

async function main() {
  const devSecret = process.env.SEED_DEV_PASSWORD;
  if (!devSecret) {
    console.error('Vui lòng đặt biến môi trường SEED_DEV_PASSWORD trước khi chạy script.');
    process.exit(1);
  }

  console.log('Sinh hash argon2id cho seed dev\n');
  for (const label of SEED_ACCOUNTS) {
    const hash = await argon2.hash(devSecret, OPTIONS);
    console.log(`-- ${label}`);
    console.log(`'${hash}'`);
    console.log();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
