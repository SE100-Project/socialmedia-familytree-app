/**
 * Sinh hash argon2id cho mật khẩu dev seed legacy.
 * Chạy một lần để lấy hash, rồi dán vào docs/archive/seed_dev.sql.
 *
 * Cách dùng:
 *   node scripts/gen_seed_hashes.cjs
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

const PASSWORDS = [
  { label: 'TK-001 truongho@giapha.vn', password: 'Dev@123456' },
  { label: 'TK-002 truongchi@giapha.vn', password: 'Dev@123456' },
  { label: 'TK-003 thanhvien@giapha.vn', password: 'Dev@123456' },
];

const OPTIONS = {
  algorithm: argon2.Algorithm.Argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 4,
};

async function main() {
  console.log('Sinh hash argon2id cho seed dev (mật khẩu: Dev@123456)\n');
  for (const { label, password } of PASSWORDS) {
    const hash = await argon2.hash(password, OPTIONS);
    console.log(`-- ${label}`);
    console.log(`'${hash}'`);
    console.log();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
