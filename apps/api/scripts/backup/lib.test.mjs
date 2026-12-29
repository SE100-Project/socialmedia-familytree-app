import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  LocalStore,
  compareDatabase,
  completeSnapshotIds,
  mapLimit,
  newSnapshotId,
  openBackupStore,
  pgEnv,
  planPrune,
  readManifest,
  requireDatabaseUrl,
  s3ConfigFromEnv,
} from './lib.mjs';

const s3Env = (prefix, bucket, endpoint = 'https://kho.example') => ({
  [`${prefix}ENDPOINT`]: endpoint,
  [`${prefix}BUCKET`]: bucket,
  [`${prefix}ACCESS_KEY`]: 'khoa',
  [`${prefix}SECRET_KEY`]: 'bi-mat',
});

test('đổi địa chỉ Prisma sang biến PG*, bỏ tham số pg_dump không hiểu', () => {
  assert.deepEqual(
    pgEnv(
      'postgresql://nguoi%40dung:m%2Fk@may.example/gia%20pha?schema=public&sslmode=require&connection_limit=5',
    ),
    {
      PGHOST: 'may.example',
      PGPORT: '5432',
      PGUSER: 'nguoi@dung',
      PGPASSWORD: 'm/k',
      PGDATABASE: 'gia pha',
      PGCONNECT_TIMEOUT: '30',
      PGSSLMODE: 'require',
    },
  );
});

test('từ chối địa chỉ qua bộ gộp kết nối và không in địa chỉ ra lỗi', () => {
  const check = (DATABASE_URL) => () => requireDatabaseUrl({ DATABASE_URL }, 'DATABASE_URL');
  assert.throws(check('postgresql://u:p@ep-abc-pooler.vung.neon.tech/db'), /gộp kết nối/);
  assert.throws(check('postgresql://u:p@may/db?pgbouncer=true'), /gộp kết nối/);
  assert.throws(check(''), /Chưa đặt DATABASE_URL/);
  assert.throws(check('mysql://u:mat-khau@may/db'), (error) => !error.message.includes('mat-khau'));
  assert.doesNotThrow(check('postgresql://u:p@ep-abc.vung.neon.tech/db'));
});

test('cấu hình kho đặt thiếu thì báo đúng biến còn thiếu', () => {
  assert.equal(s3ConfigFromEnv({}, 'STORAGE_'), null);
  assert.throws(
    () => s3ConfigFromEnv({ ...s3Env('STORAGE_', 'anh'), STORAGE_SECRET_KEY: ' ' }, 'STORAGE_'),
    /Chưa đặt STORAGE_SECRET_KEY\./,
  );
});

test('nơi cất bản sao lưu phải rõ ràng và tách khỏi bucket của ứng dụng', () => {
  const source = s3ConfigFromEnv(s3Env('STORAGE_', 'anh', 'https://KHO.example/'), 'STORAGE_');
  assert.throws(() => openBackupStore({}), /Chưa đặt nơi cất/);
  assert.throws(
    () => openBackupStore({ BACKUP_DIR: 'x', ...s3Env('BACKUP_STORAGE_', 'luu') }),
    /một trong hai/,
  );
  assert.throws(() => openBackupStore(s3Env('BACKUP_STORAGE_', 'anh'), source), /bucket khác/);
  assert.doesNotThrow(() => openBackupStore(s3Env('BACKUP_STORAGE_', 'luu'), source));
});

test('mã bản sao lưu xếp theo chữ cái cũng là xếp theo thời gian', () => {
  assert.equal(newSnapshotId(new Date('2026-12-28T14:05:09.123Z')), '20261228T140509Z');
});

test('bản chưa có manifest không được coi là bản sao lưu', () => {
  assert.deepEqual(
    completeSnapshotIds([
      'snapshots/20261228T000000Z/db.dump',
      'snapshots/20261227T000000Z/manifest.json',
      'snapshots/20261226T000000Z/manifest.json',
      'snapshots/ghi-chu/manifest.json',
    ]),
    ['20261226T000000Z', '20261227T000000Z'],
  );
});

test('dọn bản cũ: giữ tệp còn dùng, không đụng bản đang chạy dở', () => {
  const plan = planPrune({
    snapshotKeys: [
      'snapshots/20261224T000000Z/db.dump',
      'snapshots/20261225T000000Z/db.dump',
      'snapshots/20261225T000000Z/manifest.json',
      'snapshots/20261226T000000Z/db.dump',
      'snapshots/20261226T000000Z/manifest.json',
      'snapshots/20261227T000000Z/db.dump',
      'snapshots/20261227T000000Z/manifest.json',
      'snapshots/20261228T000000Z/db.dump',
    ],
    fileKeys: ['files/a', 'files/b', 'files/c'],
    keep: 2,
    keptManifests: [{ files: [{ key: 'a' }] }, { files: [{ key: 'a' }, { key: 'c' }] }],
  });
  assert.deepEqual(plan.snapshots, [
    'snapshots/20261225T000000Z/manifest.json',
    'snapshots/20261224T000000Z/db.dump',
    'snapshots/20261225T000000Z/db.dump',
  ]);
  assert.deepEqual(plan.files, ['files/b']);
});

test('không có bản sao lưu nào hoàn chỉnh thì không dọn gì', () => {
  assert.deepEqual(
    planPrune({
      snapshotKeys: ['snapshots/20261228T000000Z/db.dump'],
      fileKeys: ['files/a'],
      keep: 14,
      keptManifests: [],
    }),
    { snapshots: [], files: [] },
  );
});

test('từ chối mã bản sao lưu sai định dạng trước khi đọc kho', async () => {
  const store = { get: () => assert.fail('không được đọc kho') };
  for (const id of ['../files', '2026-12-28', '20261228T142442Z/..']) {
    await assert.rejects(readManifest(store, id), /không hợp lệ.*--list/);
  }
});

test('đối chiếu bắt được mọi kiểu lệch', () => {
  const expected = {
    tables: { A: { rows: 2, hash: 'x' }, B: { rows: 1, hash: 'y' }, C: { rows: 0, hash: 'z' } },
    objects: ['trigger A.khong_sua', 'index A_pkey'],
    fundBalances: { quy: '1000' },
  };
  assert.deepEqual(compareDatabase(expected, structuredClone(expected)), []);
  assert.deepEqual(
    compareDatabase(expected, {
      tables: { A: { rows: 1, hash: 'x' }, B: { rows: 1, hash: 'khac' }, D: { rows: 0, hash: '' } },
      objects: ['index A_pkey', 'trigger A.khong_sua (tắt)'],
      fundBalances: { quy: '900' },
    }),
    [
      'Bảng A: cần 2 dòng, có 1',
      'Bảng B: đủ dòng nhưng nội dung khác',
      'Bảng C: thiếu',
      'Bảng D: thừa, không có trong bản sao lưu',
      'Thiếu trigger A.khong_sua',
      'Thừa trigger A.khong_sua (tắt)',
      'Số dư quỹ quy khác bản sao lưu',
    ],
  );
});

test('thư mục sao lưu: ghi, đọc, liệt kê và chặn khóa thoát ra ngoài', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'giapha-sao-luu-'));
  try {
    const store = new LocalStore(root);
    assert.equal((await store.list('files/')).size, 0);
    assert.equal(await store.get('files/khong-co'), null);
    await store.put('files/clans/1/a.pdf', Buffer.from('abc'));
    assert.equal(await store.size('files/clans/1/a.pdf'), 3);
    assert.deepEqual([...(await store.list('files/'))], [['files/clans/1/a.pdf', 3]]);
    await store.delete('files/clans/1/a.pdf');
    assert.equal(await store.size('files/clans/1/a.pdf'), null);
    await assert.rejects(store.put('files/../../ngoai', Buffer.from('')), /không hợp lệ/);
    // Ghi lỗi (ở đây tên đích đang là thư mục) thì không để lại tệp tạm
    await mkdir(path.join(root, 'files/trung-ten'));
    await assert.rejects(store.put('files/trung-ten', Buffer.from('abc')));
    assert.equal((await store.list('files/')).size, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('mapLimit giữ thứ tự kết quả và không vượt số việc chạy cùng lúc', async () => {
  let running = 0;
  let peak = 0;
  const result = await mapLimit([5, 1, 3, 2], 2, async (value) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, value));
    running -= 1;
    return value * 10;
  });
  assert.deepEqual(result, [50, 10, 30, 20]);
  assert.equal(peak, 2);
});
