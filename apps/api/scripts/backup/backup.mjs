// Sao lưu CSDL và tệp ảnh, chứng từ. Cách dùng và cấu hình: docs/backup.md
import { PrismaClient } from '@prisma/client';
import {
  BackupError,
  MANIFEST_VERSION,
  S3Store,
  completeSnapshotIds,
  describeDatabase,
  dumpKey,
  fileKey,
  formatBytes,
  formatSeconds,
  fundBalances,
  manifestKey,
  mapLimit,
  maskSecrets,
  newSnapshotId,
  openBackupStore,
  planPrune,
  readManifest,
  requireDatabaseUrl,
  runMain,
  runPgTool,
  s3ConfigFromEnv,
  serverMajor,
  sha256,
  summaryRows,
} from './lib.mjs';

const DEFAULT_KEEP = 14;
const DUMP_TIMEOUT_MS = 30 * 60_000;
/** Mỗi tệp tối đa 100 MB và được giữ trọn trong bộ nhớ, nên không chép quá nhiều tệp cùng lúc. */
const FILE_CONCURRENCY = 3;

function readKeep(env) {
  const raw = env.BACKUP_KEEP?.trim();
  if (!raw) return DEFAULT_KEEP;
  if (!/^[1-9]\d*$/.test(raw)) throw new BackupError('BACKUP_KEEP phải là số nguyên từ 1 trở lên.');
  return Number(raw);
}

/** pg_dump dùng chung ảnh chụp với transaction này, nên bản dump, số liệu đối chiếu và danh sách tệp khớp nhau. */
async function captureDatabase(databaseUrl) {
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const major = await serverMajor(prisma);
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const [{ snapshot }] = await tx.$queryRaw`SELECT pg_export_snapshot() AS snapshot`;
        const dump = await runPgTool('pg_dump', major, databaseUrl, [
          '--format=custom',
          '--schema=public',
          '--no-owner',
          '--no-acl',
          `--snapshot=${snapshot}`,
        ]);
        const description = await describeDatabase(tx);
        const keys = await tx.$queryRaw`
          SELECT "storageKey" AS key FROM public."MediaAsset" WHERE "status" = 'READY'
          UNION SELECT "thumbnailKey" FROM public."MediaAsset" WHERE "status" = 'READY' AND "thumbnailKey" IS NOT NULL
          UNION SELECT "storageUrl" FROM public."FinancialVoucher"
          ORDER BY 1`;
        return {
          major,
          dump,
          ...description,
          fundBalances: await fundBalances(tx),
          fileKeys: keys.map((row) => row.key),
        };
      },
      { isolationLevel: 'RepeatableRead', maxWait: 30_000, timeout: DUMP_TIMEOUT_MS },
    );
  } finally {
    await prisma.$disconnect();
  }
}

/** Tệp đã tải lên không bao giờ đổi nội dung, nên tệp đã có ở bản trước thì dùng lại. */
async function copyFiles({ keys, source, store, previous }) {
  const known = new Map((previous?.files ?? []).map((file) => [file.key, file]));
  const stored = await store.list('files/');
  let copied = 0;
  let copiedBytes = 0;
  const files = await mapLimit(keys, FILE_CONCURRENCY, async (key) => {
    const old = known.get(key);
    if (old && stored.get(fileKey(key)) === old.size) return old;
    const object = await source.get(key);
    if (!object) return null;
    await store.put(fileKey(key), object.body, object.contentType);
    copied += 1;
    copiedBytes += object.body.byteLength;
    return {
      key,
      size: object.body.byteLength,
      sha256: sha256(object.body),
      contentType: object.contentType,
    };
  });
  return {
    files: files.filter(Boolean),
    missing: keys.filter((_, index) => !files[index]),
    copied,
    copiedBytes,
  };
}

async function prune(store, keep) {
  const snapshotKeys = [...(await store.list('snapshots/')).keys()];
  const kept = completeSnapshotIds(snapshotKeys).slice(-keep);
  const keptManifests = await mapLimit(kept, FILE_CONCURRENCY, (id) => readManifest(store, id));
  const fileKeys = [...(await store.list('files/')).keys()];
  const plan = planPrune({ snapshotKeys, fileKeys, keep, keptManifests });
  for (const key of [...plan.snapshots, ...plan.files]) await store.delete(key);
  return { kept: kept.length, removed: plan.snapshots.length + plan.files.length };
}

await runMain(async () => {
  const startedAt = Date.now();
  const env = process.env;
  maskSecrets(env, ['DATABASE_URL'], ['STORAGE_', 'BACKUP_STORAGE_']);

  const databaseUrl = requireDatabaseUrl(env, 'DATABASE_URL');
  const sourceConfig = s3ConfigFromEnv(env, 'STORAGE_');
  const store = openBackupStore(env, sourceConfig);
  const keep = readKeep(env);

  const previousIds = completeSnapshotIds((await store.list('snapshots/')).keys());
  const previous = previousIds.length > 0 ? await readManifest(store, previousIds.at(-1)) : null;

  const id = newSnapshotId();
  const {
    major,
    dump,
    tables,
    objects,
    fundBalances: balances,
    fileKeys,
  } = await captureDatabase(databaseUrl);
  if (fileKeys.length > 0 && !sourceConfig) {
    throw new BackupError(
      `CSDL có ${fileKeys.length} tệp nhưng chưa đặt STORAGE_* để đọc kho tệp.`,
    );
  }
  await store.put(dumpKey(id), dump);

  const result = await copyFiles({
    keys: fileKeys,
    source: sourceConfig ? new S3Store(sourceConfig) : null,
    store,
    previous,
  });

  const manifest = {
    version: MANIFEST_VERSION,
    id,
    postgresMajor: major,
    dump: { size: dump.byteLength, sha256: sha256(dump) },
    tables,
    objects,
    fundBalances: balances,
    files: result.files,
    missing: result.missing,
  };
  await store.put(
    manifestKey(id),
    Buffer.from(JSON.stringify(manifest, null, 2)),
    'application/json',
  );

  console.log(`Đã sao lưu ${id} trong ${formatSeconds(Date.now() - startedAt)}`);
  for (const [label, count] of summaryRows(tables)) console.log(`  ${label}: ${count}`);
  console.log(`  CSDL: ${Object.keys(tables).length} bảng, ${formatBytes(dump.byteLength)}`);
  console.log(
    `  Tệp: ${result.files.length}, chép mới ${result.copied} (${formatBytes(result.copiedBytes)})`,
  );

  const pruned = await prune(store, keep);
  console.log(`  Đang giữ ${pruned.kept} bản, đã dọn ${pruned.removed} tệp cũ`);

  if (result.missing.length > 0) {
    // Tệp mất từ trước đã báo ở lần đầu; chỉ báo lỗi khi mất thêm, để lịch chạy không đỏ mãi vì một tệp cũ
    const reported = new Set(previous?.missing ?? []);
    const added = result.missing.filter((key) => !reported.has(key)).length;
    const message = `${result.missing.length} tệp có trong CSDL nhưng không còn trong kho (mới thêm ${added}). Danh sách ở mục "missing" của ${manifestKey(id)}.`;
    if (added > 0) throw new BackupError(`Bản sao lưu đã lưu xong, nhưng ${message}`);
    console.warn(`Cảnh báo: ${message}`);
  }
});
