// Diễn tập sao lưu và phục hồi trên PostgreSQL, MinIO tạm; không đụng tới dữ liệu nào có sẵn.
// Cần Docker và bản build của API: pnpm --filter api build && pnpm --filter api backup:drill
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { S3Store, completeSnapshotIds, dumpKey, formatSeconds, readManifest } from './lib.mjs';

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const POSTGRES_IMAGE = process.env.DRILL_POSTGRES_IMAGE || 'postgres:16-alpine';
// Cùng image với docker-compose.yml
const MINIO_IMAGE = process.env.DRILL_MINIO_IMAGE || 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';
const RUN_ID = `giapha-dien-tap-${process.pid}`;
const S3_USER = 'dien-tap';
const S3_PASSWORD = randomBytes(12).toString('hex');
/** Dùng chung cho API gốc và API trên bản phục hồi, như khi phục hồi thật. */
const SECRETS = {
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  TOTP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
};
/** Mật khẩu của tài khoản mẫu trong prisma/seed.ts */
const LOGIN = { identifier: '0901000001', password: 'Dev@123456' };

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? '  đạt ' : '  LỖI '} ${label}${ok || !detail ? '' : `\n${detail}`}`);
  if (!ok) failures += 1;
}

function docker(...args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`docker ${args[0]}: ${result.stderr}`);
  return result.stdout.trim();
}

function startContainer(name, port, args) {
  docker('run', '-d', '--name', `${RUN_ID}-${name}`, '-p', `127.0.0.1::${port}`, ...args);
  return docker('port', `${RUN_ID}-${name}`, String(port)).split('\n')[0].split(':').at(-1);
}

const hasExited = (child) => child.exitCode !== null || child.signalCode !== null;

async function waitFor(label, probe, stopped = () => false, seconds = 60) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (stopped()) throw new Error(`${label} đã dừng`);
    if (await probe().catch(() => false)) return;
    await sleep(500);
  }
  throw new Error(`${label} không sẵn sàng sau ${seconds} giây`);
}

async function run(script, env, ...args) {
  const child = spawn(process.execPath, [...script, ...args], {
    cwd: API_ROOT,
    // Dữ liệu ở đây là giả, không cần che trong nhật ký GitHub Actions
    env: { ...process.env, GITHUB_ACTIONS: '', ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const code = await new Promise((resolve) => child.on('close', resolve));
  return { code, output };
}

async function mustRun(label, ...args) {
  const result = await run(...args);
  if (result.code !== 0) throw new Error(`${label} lỗi:\n${result.output}`);
  return result.output;
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

let api = null;
async function stopApi() {
  if (!api) return;
  const { child } = api;
  api = null;
  // Tiến trình đã thoát thì không phát lại 'close', chờ sẽ treo và bỏ sót bước xóa container
  if (hasExited(child)) return;
  const closed = new Promise((resolve) => child.once('close', resolve));
  child.kill();
  await closed;
}

/** Tắt email và lượt dọn tệp, đúng như hướng dẫn mở bản phục hồi trong docs/backup.md. */
async function startApi(databaseUrl, storage) {
  const port = await freePort();
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: API_ROOT,
    env: {
      ...process.env,
      ...SECRETS,
      ...storage,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: databaseUrl,
      WEB_ORIGIN: 'http://localhost:5173',
      EMAIL_OUTBOX_INTERVAL_SECONDS: '0',
      MEDIA_CLEANUP_INTERVAL_MINUTES: '0',
      RESEND_API_KEY: '',
      SMTP_HOST: '',
    },
  });
  let log = '';
  child.stdout.on('data', (chunk) => (log += chunk));
  child.stderr.on('data', (chunk) => (log += chunk));
  api = { child };
  const base = `http://127.0.0.1:${port}/api`;
  try {
    await waitFor(
      'API',
      async () => (await fetch(`${base}/health`)).ok,
      () => hasExited(child),
    );
  } catch (error) {
    throw new Error(`${error.message}\n${log.slice(-2000)}`);
  }
  let token = '';
  const call = async (method, route, body) => {
    const response = await fetch(base + route, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  token = (await call('POST', '/auth/login', LOGIN)).accessToken;
  return call;
}

async function upload(call, fileName, mimeType, body, purpose) {
  const { mediaId, uploadUrl } = await call('POST', '/media/presign-upload', {
    fileName,
    mimeType,
    sizeBytes: body.byteLength,
    purpose,
  });
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': mimeType },
    body,
  });
  if (!response.ok) throw new Error(`Tải tệp lên lỗi ${response.status}`);
  await call('POST', `/media/${mediaId}/complete`, {});
  return mediaId;
}

function expense(fundId, amount, description, voucherMediaIds) {
  return {
    fundId,
    amount,
    description,
    voucherMediaIds,
    occurredDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
    beneficiaryName: 'Hội khuyến học',
  };
}

/** Những gì người dùng nhìn thấy; phải giống hệt nhau trước và sau khi phục hồi. */
async function readAsUser(call, transactionId, mediaIds) {
  const files = {};
  for (const mediaId of mediaIds) {
    const { url } = await call('GET', `/media/${mediaId}/url`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Đọc tệp lỗi ${response.status}`);
    const body = Buffer.from(await response.arrayBuffer());
    files[mediaId] = [
      createHash('sha256').update(body).digest('hex'),
      response.headers.get('content-type'),
    ];
  }
  const tree = await call('GET', '/tree');
  tree.edges.sort((a, b) => a.id.localeCompare(b.id)); // API không cam kết thứ tự đường nối
  return {
    tree,
    funds: await call('GET', '/funds'),
    transaction: await call('GET', `/fund-transactions/${transactionId}`),
    history: await call('GET', `/fund-transactions/${transactionId}/history`),
    files,
  };
}

/**
 * Trả về điểm khác đầu tiên, `null` nếu giống. Link ký tạm và hạn của link đổi theo từng lần gọi nên bỏ qua.
 * Danh sách mã (vd `parentMemberIds` của cây) không có thứ tự cố định nên được sắp lại trước khi so.
 */
function firstDifference(a, b, at = '') {
  if (/url$|expires/i.test(at)) return null;
  if (
    [a, b].every((list) => Array.isArray(list) && list.every((item) => typeof item === 'string'))
  ) {
    a = [...a].sort();
    b = [...b].sort();
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return a === b ? null : `${at}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`;
  }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const difference = firstDifference(a[key], b[key], `${at}.${key}`);
    if (difference) return difference;
  }
  return null;
}

async function main() {
  const startedAt = Date.now();
  console.log('Chuẩn bị PostgreSQL, MinIO và dữ liệu mẫu');
  const pgPort = startContainer('db', 5432, [
    '-e=POSTGRES_USER=giapha',
    '-e=POSTGRES_PASSWORD=giapha',
    '-e=POSTGRES_DB=nguon',
    POSTGRES_IMAGE,
    '-c',
    'fsync=off',
  ]);
  const s3Port = startContainer('s3', 9000, [
    '--tmpfs=/data',
    `-e=MINIO_ROOT_USER=${S3_USER}`,
    `-e=MINIO_ROOT_PASSWORD=${S3_PASSWORD}`,
    MINIO_IMAGE,
    'server',
    '/data',
  ]);
  const db = (name) => `postgresql://giapha:giapha@127.0.0.1:${pgPort}/${name}?schema=public`;
  const endpoint = `http://127.0.0.1:${s3Port}`;
  const s3 = (bucket) =>
    new S3Store({
      endpoint,
      bucket,
      region: 'us-east-1',
      forcePathStyle: true,
      accessKeyId: S3_USER,
      secretAccessKey: S3_PASSWORD,
    });
  const s3Env = (prefix, bucket) => ({
    [`${prefix}ENDPOINT`]: endpoint,
    [`${prefix}PUBLIC_ENDPOINT`]: endpoint,
    [`${prefix}BUCKET`]: bucket,
    [`${prefix}ACCESS_KEY`]: S3_USER,
    [`${prefix}SECRET_KEY`]: S3_PASSWORD,
    [`${prefix}REGION`]: 'us-east-1',
    [`${prefix}FORCE_PATH_STYLE`]: 'true',
  });

  await waitFor('MinIO', async () => (await fetch(`${endpoint}/minio/health/live`)).ok);
  for (const bucket of ['nguon', 'sao-luu', 'phuc-hoi']) {
    await s3(bucket).client.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  // Máy chủ tạm lúc khởi tạo chỉ nghe socket nội bộ, nên kết nối TCP được là đã sẵn sàng
  const admin = new PrismaClient({ datasourceUrl: db('nguon'), log: [] });
  await waitFor('PostgreSQL', async () => (await admin.$queryRaw`SELECT 1`).length === 1);
  await admin.$executeRawUnsafe('CREATE DATABASE phuc_hoi');

  const prismaCli = require.resolve('prisma/build/index.js');
  await mustRun('Migration', [prismaCli], { DATABASE_URL: db('nguon') }, 'migrate', 'deploy');
  await mustRun('Dữ liệu mẫu', ['--experimental-strip-types', 'prisma/seed.ts'], {
    DATABASE_URL: db('nguon'),
    NODE_ENV: 'development',
  });

  let call = await startApi(db('nguon'), s3Env('STORAGE_', 'nguon'));
  const image = await sharp({
    create: { width: 900, height: 600, channels: 3, background: '#7a4b2a' },
  })
    .png()
    .toBuffer();
  const pdf = Buffer.from(`%PDF-1.4\n% Hóa đơn diễn tập ${RUN_ID}\n%%EOF\n`);
  const fundId = (await admin.fund.findFirstOrThrow()).id;
  const imageId = await upload(call, 'hoa-don.png', 'image/png', image, 'VOUCHER');
  const pdfId = await upload(call, 'bien-nhan.pdf', 'application/pdf', pdf, 'VOUCHER');
  const { id: reversedId } = await call(
    'POST',
    '/fund-transactions/expenses',
    expense(fundId, 1_200_000, 'Chi nhầm, sẽ đảo', [imageId]),
  );
  await call('POST', `/fund-transactions/${reversedId}/reverse`, { reason: 'Ghi nhầm số tiền' });

  const backupEnv = {
    DATABASE_URL: db('nguon'),
    ...s3Env('STORAGE_', 'nguon'),
    ...s3Env('BACKUP_STORAGE_', 'sao-luu'),
    BACKUP_DIR: '',
    BACKUP_KEEP: '',
  };
  const restoreEnv = {
    RESTORE_DATABASE_URL: db('phuc_hoi'),
    ...s3Env('RESTORE_STORAGE_', 'phuc-hoi'),
    ...s3Env('BACKUP_STORAGE_', 'sao-luu'),
    BACKUP_DIR: '',
  };
  const backup = (env = {}) => run(['scripts/backup/backup.mjs'], { ...backupEnv, ...env });
  const restore = (...args) => run(['scripts/backup/restore.mjs'], restoreEnv, ...args);
  const store = s3('sao-luu');
  const snapshots = async () => completeSnapshotIds((await store.list('snapshots/')).keys());

  console.log('Sao lưu');
  const first = await backup();
  check('Bản đầu tiên', first.code === 0, first.output);
  const { id: transactionId } = await call(
    'POST',
    '/fund-transactions/expenses',
    expense(fundId, 3_500_000, 'Khen thưởng học sinh giỏi', [pdfId]),
  );
  const thumbnailOwner = await upload(call, 'anh.png', 'image/png', image, 'POST_MEDIA');
  await sleep(1100); // mã bản sao lưu tính theo giây
  const second = await backup();
  check(
    'Bản thứ hai chỉ chép tệp mới (ảnh và ảnh thu nhỏ)',
    second.code === 0 && second.output.includes('chép mới 2 '),
    second.output,
  );
  const before = await readAsUser(call, transactionId, [imageId, pdfId, thumbnailOwner]);
  await stopApi();

  console.log('Phục hồi');
  const restoreStartedAt = Date.now();
  const restored = await restore();
  check('Phục hồi và đối chiếu', restored.code === 0, restored.output);
  console.log(restored.output.trim().replace(/^/gm, '    '));

  call = await startApi(db('phuc_hoi'), s3Env('STORAGE_', 'phuc-hoi'));
  const recoveryMs = Date.now() - restoreStartedAt;
  const after = await readAsUser(call, transactionId, [imageId, pdfId, thumbnailOwner]);
  check('Có cây gia phả để so sánh', after.tree.nodes.length > 0);
  for (const [part, label] of Object.entries({
    tree: 'Cây gia phả giống trước',
    funds: 'Sổ quỹ và số dư giống trước',
    transaction: 'Giao dịch và chứng từ giống trước',
    history: 'Lịch sử điều chỉnh giống trước',
    files: 'Ảnh, chứng từ tải về giống từng byte',
  })) {
    const difference = firstDifference(before[part], after[part]);
    check(label, difference === null, difference ?? '');
  }
  const target = new PrismaClient({ datasourceUrl: db('phuc_hoi'), log: [] });
  const blocked = await target.$executeRaw`DELETE FROM "AuditLog"`.then(
    () => false,
    () => true,
  );
  check('Nhật ký ở bản phục hồi vẫn không xóa được', blocked);
  await upload(call, 'moi.png', 'image/png', image, 'VOUCHER');
  check('Ghi dữ liệu mới vào bản phục hồi', true);
  await stopApi();
  await target.$disconnect();

  console.log('Tình huống lỗi');
  const again = await restore();
  check(
    'Từ chối phục hồi vào CSDL đã có dữ liệu',
    again.code === 1 && again.output.includes('đã có dữ liệu'),
    again.output,
  );

  const latest = (await snapshots()).at(-1);
  const goodDump = (await store.get(dumpKey(latest))).body;
  const badDump = Buffer.from(goodDump);
  badDump[Math.floor(badDump.length / 2)] ^= 0xff;
  await store.put(dumpKey(latest), badDump);
  const tampered = await restore();
  check(
    'Từ chối bản sao lưu bị hỏng',
    tampered.code === 1 && tampered.output.includes('bị hỏng'),
    tampered.output,
  );
  await store.put(dumpKey(latest), goodDump);

  const { storageKey } = await admin.mediaAsset.findUniqueOrThrow({ where: { id: pdfId } });
  await s3('nguon').delete(storageKey);
  await sleep(1100);
  const sourceLost = await backup();
  check(
    'Tệp gốc bị mất vẫn còn trong bản sao lưu',
    sourceLost.code === 0 && (await store.size(`files/${storageKey}`)) === pdf.byteLength,
    sourceLost.output,
  );
  await store.delete(`files/${storageKey}`);
  await sleep(1100);
  const missing = await backup();
  await sleep(1100);
  const missingAgain = await backup();
  check(
    'Tệp mất ở cả hai nơi: lần đầu báo lỗi, các lần sau chỉ cảnh báo',
    missing.code === 1 && missingAgain.code === 0 && missingAgain.output.includes('Cảnh báo'),
    missing.output + missingAgain.output,
  );

  await sleep(1100);
  const pruned = await backup({ BACKUP_KEEP: '1' });
  const left = await snapshots();
  const manifest = await readManifest(store, left.at(-1));
  check(
    'Dọn bản cũ, giữ đủ tệp của bản còn lại',
    pruned.code === 0 &&
      left.length === 1 &&
      (await store.list('files/')).size === manifest.files.length,
    pruned.output,
  );
  await admin.$disconnect();

  console.log(`Từ lúc bắt đầu phục hồi đến lúc đăng nhập được: ${formatSeconds(recoveryMs)}`);
  console.log(`Cả buổi diễn tập: ${formatSeconds(Date.now() - startedAt)}`);
}

try {
  await main();
} catch (error) {
  console.error(error);
  failures += 1;
} finally {
  await stopApi();
  spawnSync('docker', ['rm', '-fv', `${RUN_ID}-db`, `${RUN_ID}-s3`]);
}
if (failures > 0) {
  console.error(`Diễn tập không đạt: ${failures} lỗi`);
  process.exitCode = 1;
} else {
  console.log('Diễn tập đạt');
}
