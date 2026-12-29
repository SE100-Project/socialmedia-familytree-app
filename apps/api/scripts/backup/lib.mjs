import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export const MANIFEST_VERSION = 1;
const SNAPSHOT_ID = /^\d{8}T\d{6}Z$/;

/** Lỗi do cấu hình hoặc dữ liệu, chỉ cần in thông báo, không cần in stack. */
export class BackupError extends Error {}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// ───────── CẤU HÌNH ─────────

function read(env, name) {
  return env[name]?.trim() || '';
}

export function requireDatabaseUrl(env, name) {
  const value = read(env, name);
  if (!value) throw new BackupError(`Chưa đặt ${name}.`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new BackupError(`${name} không phải địa chỉ PostgreSQL hợp lệ.`);
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new BackupError(`${name} không phải địa chỉ PostgreSQL hợp lệ.`);
  }
  if (url.hostname.split('.')[0].endsWith('-pooler') || url.searchParams.get('pgbouncer')) {
    throw new BackupError(
      `${name} đang trỏ qua bộ gộp kết nối. Dùng địa chỉ kết nối trực tiếp (Neon: bỏ "-pooler" trong tên máy).`,
    );
  }
  return value;
}

/** Đổi địa chỉ kiểu Prisma thành biến PG*: pg_dump không hiểu `?schema=`, và mật khẩu không nằm trên dòng lệnh. */
export function pgEnv(databaseUrl) {
  const url = new URL(databaseUrl);
  const env = {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGCONNECT_TIMEOUT: '30',
  };
  const passThrough = {
    sslmode: 'PGSSLMODE',
    channel_binding: 'PGCHANNELBINDING',
    options: 'PGOPTIONS',
  };
  for (const [param, name] of Object.entries(passThrough)) {
    const value = url.searchParams.get(param);
    if (value) env[name] = value;
  }
  return env;
}

/** Trả `null` khi không đặt biến nào; đặt thiếu thì báo lỗi thay vì âm thầm bỏ qua. */
export function s3ConfigFromEnv(env, prefix) {
  const config = {
    endpoint: read(env, `${prefix}ENDPOINT`),
    bucket: read(env, `${prefix}BUCKET`),
    accessKeyId: read(env, `${prefix}ACCESS_KEY`),
    secretAccessKey: read(env, `${prefix}SECRET_KEY`),
  };
  const missing = Object.entries({
    ENDPOINT: config.endpoint,
    BUCKET: config.bucket,
    ACCESS_KEY: config.accessKeyId,
    SECRET_KEY: config.secretAccessKey,
  }).filter(([, value]) => !value);
  if (missing.length === 4) return null;
  if (missing.length > 0) {
    throw new BackupError(`Chưa đặt ${missing.map(([name]) => prefix + name).join(', ')}.`);
  }
  return {
    ...config,
    region: read(env, `${prefix}REGION`) || 'us-east-1',
    forcePathStyle: read(env, `${prefix}FORCE_PATH_STYLE`).toLowerCase() !== 'false',
  };
}

function sameBucket(a, b) {
  return (
    a.bucket === b.bucket &&
    a.endpoint.replace(/\/+$/, '').toLowerCase() === b.endpoint.replace(/\/+$/, '').toLowerCase()
  );
}

/** Nơi cất bản sao lưu: thư mục (BACKUP_DIR) hoặc bucket riêng (BACKUP_STORAGE_*). */
export function openBackupStore(env, sourceConfig = null) {
  const dir = read(env, 'BACKUP_DIR');
  const config = s3ConfigFromEnv(env, 'BACKUP_STORAGE_');
  if (dir && config)
    throw new BackupError('Chỉ đặt một trong hai: BACKUP_DIR hoặc BACKUP_STORAGE_*.');
  if (dir) return new LocalStore(dir);
  if (!config)
    throw new BackupError('Chưa đặt nơi cất bản sao lưu: BACKUP_DIR hoặc BACKUP_STORAGE_*.');
  if (sourceConfig && sameBucket(config, sourceConfig)) {
    throw new BackupError('Bản sao lưu phải nằm ở bucket khác với bucket của ứng dụng.');
  }
  return new S3Store(config);
}

/** Nhật ký GitHub Actions của repo công khai ai cũng đọc được, nên che cả từng phần của địa chỉ kết nối. */
export function maskSecrets(env, urlNames, storagePrefixes) {
  if (env.GITHUB_ACTIONS !== 'true') return;
  const values = new Set();
  for (const name of urlNames) {
    if (!read(env, name)) continue;
    try {
      const pg = pgEnv(read(env, name));
      for (const key of ['PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) values.add(pg[key]);
    } catch {
      values.add(read(env, name));
    }
  }
  for (const prefix of storagePrefixes) {
    for (const name of ['ENDPOINT', 'BUCKET', 'ACCESS_KEY', 'SECRET_KEY']) {
      values.add(read(env, prefix + name));
    }
  }
  // Che chuỗi quá ngắn hoặc quá phổ biến sẽ làm nhật ký không đọc được
  for (const value of values) {
    if (value.length >= 6 && value !== 'localhost') {
      console.log(`::add-mask::${value.replaceAll('%', '%25')}`);
    }
  }
}

// ───────── NƠI LƯU TỆP ─────────

export class LocalStore {
  constructor(root) {
    this.root = path.resolve(root);
  }

  resolve(key) {
    const target = path.resolve(this.root, key);
    if (!target.startsWith(this.root + path.sep))
      throw new BackupError(`Khóa tệp không hợp lệ: ${key}`);
    return target;
  }

  async get(key) {
    try {
      return { body: await readFile(this.resolve(key)), contentType: null };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async size(key) {
    try {
      return (await stat(this.resolve(key))).size;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Ghi ra tệp tạm rồi đổi tên, để tiến trình bị ngắt không để lại tệp dở dang mang tên thật. */
  async put(key, body) {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp`;
    try {
      await writeFile(temporary, body);
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async delete(key) {
    await rm(this.resolve(key), { force: true });
  }

  /** @returns {Promise<Map<string, number>>} khóa → dung lượng */
  async list(prefix) {
    const result = new Map();
    let entries;
    try {
      entries = await readdir(this.resolve(prefix), { recursive: true, withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return result;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(entry.parentPath, entry.name);
      const key = path.relative(this.root, full).split(path.sep).join('/');
      result.set(key, (await stat(full)).size);
    }
    return result;
  }
}

export class S3Store {
  constructor(config) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 4,
      requestHandler: { connectionTimeout: 10_000, socketTimeout: 60_000 },
    });
  }

  /** Chỉ coi là "không có tệp" khi kho trả đúng lỗi đó; sai tên bucket hay sai quyền phải báo lỗi. */
  async orNull(promise) {
    try {
      return await promise;
    } catch (error) {
      if (error.name === 'NoSuchKey' || error.name === 'NotFound') return null;
      throw error;
    }
  }

  async get(key) {
    const response = await this.orNull(
      this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key })),
    );
    if (!response) return null;
    return {
      body: Buffer.from(await response.Body.transformToByteArray()),
      contentType: response.ContentType ?? null,
    };
  }

  async size(key) {
    const response = await this.orNull(
      this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })),
    );
    return response ? (response.ContentLength ?? 0) : null;
  }

  async put(key, body, contentType) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: body.byteLength,
        ContentType: contentType ?? 'application/octet-stream',
      }),
    );
  }

  async delete(key) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async list(prefix) {
    const result = new Map();
    let token;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const item of page.Contents ?? []) result.set(item.Key, item.Size ?? 0);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return result;
  }
}

// ───────── DANH MỤC BẢN SAO LƯU ─────────

export const dumpKey = (id) => `snapshots/${id}/db.dump`;
export const manifestKey = (id) => `snapshots/${id}/manifest.json`;
export const fileKey = (storageKey) => `files/${storageKey}`;

export function newSnapshotId(now = new Date()) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

function snapshotIdOf(key) {
  const id = key.split('/')[1];
  return SNAPSHOT_ID.test(id) ? id : null;
}

/** Bản có manifest là bản đã xong, vì manifest được ghi sau cùng. Trả về cũ trước, mới sau. */
export function completeSnapshotIds(keys) {
  return [...keys]
    .filter((key) => key.endsWith('/manifest.json'))
    .map(snapshotIdOf)
    .filter(Boolean)
    .sort();
}

export async function readManifest(store, id) {
  if (!SNAPSHOT_ID.test(id)) {
    throw new BackupError(`Mã bản sao lưu không hợp lệ: ${id}. Dùng --list để xem các mã đang có.`);
  }
  const object = await store.get(manifestKey(id));
  if (!object) throw new BackupError(`Không tìm thấy bản sao lưu ${id}.`);
  const manifest = JSON.parse(object.body.toString('utf8'));
  if (manifest.version !== MANIFEST_VERSION) {
    throw new BackupError(
      `Bản sao lưu ${id} dùng định dạng ${manifest.version}, script này chỉ đọc được ${MANIFEST_VERSION}.`,
    );
  }
  return manifest;
}

/** Chọn những gì được xóa sau khi giữ lại `keep` bản mới nhất. Bản dở dang chỉ xóa khi đã cũ hơn bản được giữ. */
export function planPrune({ snapshotKeys, fileKeys, keep, keptManifests }) {
  const complete = completeSnapshotIds(snapshotKeys);
  // Không có bản nào để đối chiếu thì mọi tệp đều trông như thừa, nên không xóa gì
  if (complete.length === 0) return { snapshots: [], files: [] };
  const kept = new Set(complete.slice(-keep));
  const oldestKept = [...kept][0];
  const snapshots = [...snapshotKeys].filter((key) => {
    const id = snapshotIdOf(key);
    return id !== null && !kept.has(id) && id < oldestKept;
  });
  const used = new Set(
    keptManifests.flatMap((manifest) => manifest.files.map((f) => fileKey(f.key))),
  );
  return {
    // Xóa manifest trước: nếu bị ngắt giữa chừng, phần còn lại được coi là bản dở dang
    snapshots: snapshots.sort((a, b) => Number(b.endsWith('.json')) - Number(a.endsWith('.json'))),
    files: [...fileKeys].filter((key) => !used.has(key)),
  };
}

// ───────── CÔNG CỤ POSTGRESQL ─────────

function localMajor(tool) {
  const result = spawnSync(tool, ['--version'], { encoding: 'utf8' });
  return result.status === 0 ? Number(/(\d+)(?:\.\d+)?/.exec(result.stdout)?.[1]) : null;
}

/**
 * Chạy pg_dump / pg_restore đúng phiên bản chính của máy chủ: bản cũ hơn bị từ chối, bản mới hơn sinh lệnh
 * mà máy chủ cũ không hiểu. Máy không có sẵn đúng bản thì dùng image postgres chính thức qua Docker.
 */
export async function runPgTool(tool, major, databaseUrl, args, input = null) {
  const env = pgEnv(databaseUrl);
  let command = tool;
  let commandArgs = args;
  if (localMajor(tool) !== major) {
    const network = process.platform === 'linux' ? ['--network', 'host'] : [];
    if (process.platform !== 'linux' && ['localhost', '127.0.0.1', '::1'].includes(env.PGHOST)) {
      env.PGHOST = 'host.docker.internal';
    }
    command = 'docker';
    commandArgs = [
      'run',
      '--rm',
      '-i',
      ...network,
      ...Object.keys(env).flatMap((name) => ['-e', name]),
      `postgres:${major}-alpine`,
      tool,
      ...args,
    ];
  }

  const child = spawn(command, commandArgs, { env: { ...process.env, ...env } });
  const output = [];
  let errors = '';
  child.stdout.on('data', (chunk) => output.push(chunk));
  child.stderr.on('data', (chunk) => (errors += chunk));
  // Công cụ dừng sớm thì ống dẫn vào bị đóng; mã thoát bên dưới mới là lỗi cần báo
  child.stdin.on('error', () => {});
  child.stdin.end(input ?? undefined);
  const code = await new Promise((resolve, reject) => {
    child.on('error', (error) =>
      reject(
        error.code === 'ENOENT'
          ? new BackupError(`Cần ${tool} ${major} hoặc Docker để chạy.`)
          : error,
      ),
    );
    child.on('close', resolve);
  });
  if (code !== 0) throw new BackupError(`${tool} lỗi (mã ${code}):\n${errors.trim()}`);
  return Buffer.concat(output);
}

// ───────── ĐỐI CHIẾU ─────────

export async function serverMajor(db) {
  const [row] = await db.$queryRaw`SELECT current_setting('server_version_num')::int AS version`;
  return Math.floor(row.version / 10_000);
}

/**
 * Số dòng và mã băm nội dung của từng bảng, cùng tên các ràng buộc, index, trigger, hàm trong schema public.
 * Chạy trong transaction chỉ đọc; đặt múi giờ và kiểu ngày để hai máy chủ in ra cùng một chuỗi.
 */
export async function describeDatabase(tx) {
  await tx.$executeRawUnsafe(`SET LOCAL TimeZone = 'UTC'`);
  await tx.$executeRawUnsafe(`SET LOCAL DateStyle = 'ISO, YMD'`);

  const tables = {};
  const names = await tx.$queryRaw`
    SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
  for (const { name } of names) {
    const [row] = await tx.$queryRawUnsafe(
      `SELECT count(*)::int AS rows,
              md5(coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), '')) AS hash
       FROM (SELECT md5(t::text) AS h FROM public."${name.replaceAll('"', '""')}" t) hashed`,
    );
    tables[name] = { rows: row.rows, hash: row.hash };
  }

  const objects = await tx.$queryRaw`
    SELECT 'index ' || indexname AS name FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL
    SELECT 'constraint ' || c.relname || '.' || k.conname
      FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
      WHERE k.connamespace = 'public'::regnamespace AND k.contype IN ('p', 'u', 'f', 'c', 'x')
    UNION ALL
    SELECT 'trigger ' || c.relname || '.' || t.tgname || CASE t.tgenabled WHEN 'D' THEN ' (tắt)' ELSE '' END
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'function ' || p.oid::regprocedure::text
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace`;
  return { tables, objects: objects.map((row) => row.name.replace('public.', '')).sort() };
}

/** Số dư từng quỹ, tính như `fund-ledger.ts`: số dư đầu + thu − chi. */
export async function fundBalances(tx) {
  const rows = await tx.$queryRaw`
    SELECT f."id",
           (f."openingBalance" + coalesce(sum(CASE t."type" WHEN 'INCOME' THEN t."amount" ELSE -t."amount" END), 0))::text
             AS balance
    FROM public."Fund" f LEFT JOIN public."FundTransaction" t ON t."fundId" = f."id"
    GROUP BY f."id"`;
  return Object.fromEntries(rows.map((row) => [row.id, row.balance]));
}

/** Liệt kê mọi điểm khác nhau giữa manifest và CSDL vừa phục hồi; mảng rỗng nghĩa là khớp hoàn toàn. */
export function compareDatabase(expected, actual) {
  const problems = [];
  for (const name of new Set([...Object.keys(expected.tables), ...Object.keys(actual.tables)])) {
    const before = expected.tables[name];
    const after = actual.tables[name];
    if (!before) problems.push(`Bảng ${name}: thừa, không có trong bản sao lưu`);
    else if (!after) problems.push(`Bảng ${name}: thiếu`);
    else if (before.rows !== after.rows)
      problems.push(`Bảng ${name}: cần ${before.rows} dòng, có ${after.rows}`);
    else if (before.hash !== after.hash) problems.push(`Bảng ${name}: đủ dòng nhưng nội dung khác`);
  }
  const have = new Set(actual.objects);
  const want = new Set(expected.objects);
  for (const name of want) if (!have.has(name)) problems.push(`Thiếu ${name}`);
  for (const name of have) if (!want.has(name)) problems.push(`Thừa ${name}`);
  for (const [id, balance] of Object.entries(expected.fundBalances)) {
    if (actual.fundBalances[id] !== balance) problems.push(`Số dư quỹ ${id} khác bản sao lưu`);
  }
  return problems;
}

/** Các con số NFR-06 yêu cầu đối chiếu. Không in số tiền vì nhật ký có thể công khai. */
export function summaryRows(tables) {
  const rows = (name) => tables[name]?.rows ?? 0;
  return [
    ['Hồ sơ', rows('MemberProfile')],
    ['Quan hệ', rows('Relationship')],
    ['Quỹ', rows('Fund')],
    ['Giao dịch quỹ', rows('FundTransaction')],
    ['Chứng từ', rows('FinancialVoucher')],
    ['Nhật ký', rows('AuditLog')],
  ];
}

// ───────── TIỆN ÍCH ─────────

export async function mapLimit(items, limit, task) {
  const queue = items.entries();
  const results = new Array(items.length);
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (const [index, item] of queue) results[index] = await task(item);
    }),
  );
  return results;
}

export function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatSeconds(ms) {
  return `${(ms / 1000).toFixed(1)} giây`;
}

export async function runMain(main) {
  try {
    await main();
  } catch (error) {
    // Lỗi từ CSDL (Prisma) và kho tệp (AWS SDK) đã đủ rõ; stack chỉ cần khi script có lỗi
    const expected = error instanceof BackupError || error.clientVersion || error.$metadata;
    console.error(expected ? `Lỗi: ${error.message.trim()}` : error);
    process.exitCode = 1;
  }
}
