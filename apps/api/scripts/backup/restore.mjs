// Phục hồi bản sao lưu vào CSDL trống rồi đối chiếu. Cách dùng và cấu hình: docs/backup.md
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import {
  BackupError,
  S3Store,
  compareDatabase,
  completeSnapshotIds,
  describeDatabase,
  dumpKey,
  fileKey,
  formatBytes,
  formatSeconds,
  fundBalances,
  mapLimit,
  maskSecrets,
  openBackupStore,
  readManifest,
  requireDatabaseUrl,
  runMain,
  runPgTool,
  s3ConfigFromEnv,
  serverMajor,
  sha256,
  summaryRows,
} from './lib.mjs';

const FILE_CONCURRENCY = 3;

async function readVerified(store, key, expected) {
  const object = await store.get(key);
  if (!object) throw new BackupError(`Bản sao lưu thiếu ${key}.`);
  if (object.body.byteLength !== expected.size || sha256(object.body) !== expected.sha256) {
    throw new BackupError(`${key} trong bản sao lưu đã bị hỏng hoặc bị sửa.`);
  }
  return object.body;
}

async function restoreDatabase(prisma, databaseUrl, manifest, dump) {
  const major = await serverMajor(prisma);
  if (major < manifest.postgresMajor) {
    throw new BackupError(
      `Máy chủ đích là PostgreSQL ${major}, cần từ ${manifest.postgresMajor} trở lên.`,
    );
  }
  const [{ count }] = await prisma.$queryRaw`
    SELECT count(*)::int AS count FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'S')`;
  if (count > 0) {
    throw new BackupError('CSDL đích đã có dữ liệu. Tạo một CSDL trống rồi phục hồi vào đó.');
  }
  const database = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  await runPgTool(
    'pg_restore',
    major,
    databaseUrl,
    [
      `--dbname=${database}`,
      '--schema=public',
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
      '--single-transaction',
    ],
    dump,
  );
}

async function verifyDatabase(prisma, manifest) {
  return prisma.$transaction(
    async (tx) => {
      const actual = { ...(await describeDatabase(tx)), fundBalances: await fundBalances(tx) };
      return { actual, problems: compareDatabase(manifest, actual) };
    },
    { isolationLevel: 'RepeatableRead', maxWait: 30_000, timeout: 30 * 60_000 },
  );
}

/** Chỉ thêm tệp còn thiếu: tệp đã có ở kho đích không bao giờ bị ghi đè hay xóa. */
async function restoreFiles(store, target, manifest) {
  let added = 0;
  const conflicts = [];
  await mapLimit(manifest.files, FILE_CONCURRENCY, async (file) => {
    const existing = await target.size(file.key);
    if (existing === file.size) return;
    if (existing !== null) {
      conflicts.push(file.key);
      return;
    }
    const body = await readVerified(store, fileKey(file.key), file);
    await target.put(file.key, body, file.contentType);
    added += 1;
  });
  return { added, conflicts };
}

await runMain(async () => {
  const startedAt = Date.now();
  const env = process.env;
  maskSecrets(env, ['RESTORE_DATABASE_URL'], ['RESTORE_STORAGE_', 'BACKUP_STORAGE_']);

  const { values: options } = parseArgs({
    options: {
      from: { type: 'string', default: 'latest' },
      list: { type: 'boolean', default: false },
      'skip-files': { type: 'boolean', default: false },
    },
  });

  const targetConfig =
    options.list || options['skip-files'] ? null : s3ConfigFromEnv(env, 'RESTORE_STORAGE_');
  const store = openBackupStore(env, targetConfig);
  const ids = completeSnapshotIds((await store.list('snapshots/')).keys());
  if (options.list) {
    console.log(ids.length > 0 ? ids.join('\n') : 'Chưa có bản sao lưu nào.');
    return;
  }
  const id = options.from === 'latest' ? ids.at(-1) : options.from;
  if (!id) throw new BackupError('Chưa có bản sao lưu nào.');

  const databaseUrl = requireDatabaseUrl(env, 'RESTORE_DATABASE_URL');
  const manifest = await readManifest(store, id);
  if (!options['skip-files'] && manifest.files.length > 0 && !targetConfig) {
    throw new BackupError(
      `Bản sao lưu có ${manifest.files.length} tệp. Đặt RESTORE_STORAGE_* để phục hồi tệp, hoặc thêm --skip-files.`,
    );
  }

  const dump = await readVerified(store, dumpKey(id), manifest.dump);
  console.log(`Phục hồi bản ${id} (CSDL ${formatBytes(dump.byteLength)})`);

  const problems = [];
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    await restoreDatabase(prisma, databaseUrl, manifest, dump);
    console.log(`  CSDL xong sau ${formatSeconds(Date.now() - startedAt)}`);

    const { actual, problems: databaseProblems } = await verifyDatabase(prisma, manifest);
    problems.push(...databaseProblems);
    const after = new Map(summaryRows(actual.tables));
    for (const [label, count] of summaryRows(manifest.tables)) {
      console.log(`  ${label}: bản sao lưu ${count}, phục hồi ${after.get(label)}`);
    }
  } finally {
    await prisma.$disconnect();
  }

  if (targetConfig) {
    const { added, conflicts } = await restoreFiles(store, new S3Store(targetConfig), manifest);
    console.log(`  Tệp: ${manifest.files.length}, đã thêm ${added}`);
    problems.push(...conflicts.map((key) => `Tệp ${key}: kho đích đã có tệp khác cùng tên`));
  }
  if (manifest.missing.length > 0) {
    console.warn(`Cảnh báo: ${manifest.missing.length} tệp đã mất từ trước khi sao lưu.`);
  }

  console.log(`Tổng thời gian: ${formatSeconds(Date.now() - startedAt)}`);
  if (problems.length > 0) {
    throw new BackupError(`Bản phục hồi không khớp bản sao lưu:\n- ${problems.join('\n- ')}`);
  }
  console.log('Đối chiếu khớp: nội dung mọi bảng, số dư quỹ, ràng buộc, index, trigger và hàm.');
});
