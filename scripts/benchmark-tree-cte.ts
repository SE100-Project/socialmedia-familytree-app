/**
 * Task B3-00 (NFR-03): Benchmark PostgreSQL Recursive CTE (`WITH RECURSIVE`)
 * cho truy vấn cây gia phả qua `prisma.$queryRaw`.
 *
 * Yêu cầu môi trường:
 * - Node.js >= 22 (hỗ trợ chạy trực tiếp TypeScript)
 * - PostgreSQL 16 đã chạy migrations Prisma (`pnpm db:up` & `pnpm --filter api prisma:deploy`)
 *
 * Cách chạy từ thư mục gốc repo:
 *   node scripts/benchmark-tree-cte.ts
 *   node scripts/benchmark-tree-cte.ts --scales=1000,5000 --runs=15 --explain --verify-cycle
 *
 * Tuỳ chọn:
 *   --scales=<csv>     Các mốc số lượng hồ sơ cần đo (mặc định: 1000)
 *   --depths=<csv>     Các độ sâu maxDepth cần đo (mặc định: 3,5,20)
 *   --runs=<K>         Số lần chạy warm cho mỗi bài đo (mặc định: 15)
 *   --warmup=<W>       Số lần warm-up trước khi thu mẫu (mặc định: 2)
 *   --seed=<S>         Seed PRNG tất định để tái lập dữ liệu (mặc định: 20260316)
 *   --explain          In kế hoạch thực thi EXPLAIN (ANALYZE, BUFFERS) & danh sách index
 *   --verify-cycle     Kiểm chứng chống vòng lặp bằng cạnh ngược trong transaction rollback
 *                      (CẢNH BÁO: lấy ACCESS EXCLUSIVE lock trên bảng "Relationship"; mặc định chỉ cho phép DB local)
 *   --allow-remote     Cho phép chạy --verify-cycle trên DATABASE_URL không phải localhost/127.0.0.1/::1
 *   --keep             Giữ lại clan test BENCH_TREE_CTE_* sau khi chạy
 *   --cleanup-only     Chỉ xoá các clan test BENCH_TREE_CTE_* còn sót rồi thoát
 *   --dry-run          Chỉ sinh cây giả lập trong bộ nhớ và in thống kê, không kết nối DB
 *   --help             Hiển thị trợ giúp
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type {
  Gender,
  MemberStatus,
  PrismaClient as PrismaClientType,
  RelationType,
} from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

// Tải @prisma/client từ workspace apps/api để chạy mượt trực tiếp từ thư mục gốc monorepo
function loadPrismaClient(): new () => PrismaClientType {
  const apiRequire = createRequire(resolve(REPO_ROOT, 'apps/api/package.json'));
  const { PrismaClient } = apiRequire('@prisma/client') as {
    PrismaClient: new () => PrismaClientType;
  };
  return PrismaClient;
}

type GenderValue = Extract<Gender, 'MALE' | 'FEMALE'>;
type MemberStatusValue = Extract<MemberStatus, 'ALIVE' | 'DECEASED'>;
type RelationTypeValue = RelationType;

interface ProfileSeed {
  id: string;
  clanId: string;
  branchId: string | null;
  fullName: string;
  gender: GenderValue;
  status: MemberStatusValue;
  generation: number;
  birthDate: Date;
}

interface RelationshipSeed {
  id: string;
  type: RelationTypeValue;
  fromId: string;
  toId: string;
  active: boolean;
}

interface GenerationStat {
  bloodline: number;
  spouses: number;
}

interface SyntheticTree {
  rootId: string;
  rootSpouseId: string;
  branchRootId: string;
  deepestLeafId: string;
  profiles: ProfileSeed[];
  relationships: RelationshipSeed[];
  generationStats: Map<number, GenerationStat>;
  parentChildCount: number;
  spouseCount: number;
}

interface DescendantRow {
  id: string;
  branchId: string | null;
  fullName: string;
  gender: string;
  status: string;
  generation: number | null;
  depth: number;
  parentId: string | null;
  path: string[];
}

interface SubtreeSpouseRow {
  id: string;
  branchId: string | null;
  fullName: string;
  gender: string;
  status: string;
  generation: number | null;
  depth: number;
  parentId: string | null;
  isSpouse: boolean;
  partnerId: string | null;
}

interface TimingStats {
  rowCount: number;
  maxDepthObserved: number;
  coldMs: number;
  minMs: number;
  p50Ms: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

interface PgIndexRow {
  tablename: string;
  indexname: string;
  indexdef: string;
}

const BENCH_CLAN_PREFIX = 'BENCH_TREE_CTE_';
const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function extractDatabaseHost(databaseUrl: string): string | null {
  try {
    const parsed = new URL(databaseUrl);
    const rawHost = parsed.hostname || parsed.searchParams.get('host') || '';
    const normalized = rawHost
      .trim()
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
    return normalized.length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

function assertSafeForVerifyCycle(databaseUrl: string, allowRemote: boolean): void {
  if (allowRemote) return;
  const host = extractDatabaseHost(databaseUrl);
  if (!host || !LOCAL_DB_HOSTS.has(host)) {
    throw new Error(
      `Đã chặn --verify-cycle vì DATABASE_URL trỏ tới host "${host ?? '<không xác định>'}" ` +
        'không phải local (localhost / 127.0.0.1 / ::1). ' +
        'Cờ --verify-cycle thực thi ALTER TABLE "Relationship" DISABLE TRIGGER và giữ ACCESS EXCLUSIVE lock ' +
        'trên toàn bảng "Relationship". Nếu chắc chắn muốn chạy trên DB remote, hãy truyền thêm --allow-remote.',
    );
  }
}

function loadEnvIfNeeded(): void {
  if (process.env.DATABASE_URL) return;

  const candidates = [resolve(REPO_ROOT, 'apps/api/.env'), resolve(REPO_ROOT, '.env')];
  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue;
    const raw = readFileSync(envPath, 'utf8');
    for (const lineRaw of raw.split(/\r?\n/)) {
      const line = lineRaw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
    if (process.env.DATABASE_URL) return;
  }
}

/**
 * PRNG tất định (mulberry32) để cùng seed luôn sinh cùng cấu trúc phả hệ.
 */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createDeterministicUuid(rng: () => number): string {
  const hex = (n: number) => Math.floor(rng() * n).toString(16);
  const block = (len: number) => {
    let out = '';
    for (let i = 0; i < len; i++) out += hex(16);
    return out;
  };
  const variant = ['8', '9', 'a', 'b'][Math.floor(rng() * 4)];
  return `${block(8)}-${block(4)}-4${block(3)}-${variant}${block(3)}-${block(12)}`;
}

function printHelp(): void {
  console.log(`
Benchmark PostgreSQL Recursive CTE — Task B3-00 (NFR-03)

Cách dùng:
  node scripts/benchmark-tree-cte.ts [options]

Tuỳ chọn:
  --scales=<csv>     Các mốc số lượng hồ sơ (mặc định: 1000)
  --depths=<csv>     Các mức maxDepth cần đo (mặc định: 3,5,20)
  --runs=<K>         Số lần đo warm mỗi kịch bản (mặc định: 15)
  --warmup=<W>       Số lần chạy làm nóng trước khi đo (mặc định: 2)
  --seed=<S>         Seed tất định cho bộ sinh dữ liệu (mặc định: 20260316)
  --explain          In EXPLAIN (ANALYZE, BUFFERS) và danh sách index liên quan
  --verify-cycle     Kiểm chứng mảng path chống vòng lặp trên cạnh ngược (rollback).
                     CẢNH BÁO: Thực thi ALTER TABLE "Relationship" DISABLE TRIGGER, giữ ACCESS EXCLUSIVE
                     lock trên toàn bảng "Relationship". Mặc định bị chặn nếu DB không phải local.
  --allow-remote     Cho phép chạy --verify-cycle trên DATABASE_URL không phải localhost/127.0.0.1/::1
  --keep             Không xoá dữ liệu test sau khi benchmark kết thúc
  --cleanup-only     Chỉ dọn các dòng họ ${BENCH_CLAN_PREFIX}* cũ rồi thoát
  --dry-run          Chỉ sinh dữ liệu trong bộ nhớ và in thống kê, không kết nối DB
  --help             Hiển thị trợ giúp
`);
}

function parsePositiveIntCsv(raw: string, flagName: string): number[] {
  const values = raw
    .split(',')
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (values.length === 0) {
    throw new Error(`Giá trị ${flagName}="${raw}" không hợp lệ (cần số nguyên dương).`);
  }
  return values;
}

function computeStats(
  samples: number[],
  coldMs: number,
  rowCount: number,
  maxDepthObserved: number,
): TimingStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const p50Ms = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);

  return {
    rowCount,
    maxDepthObserved,
    coldMs,
    minMs: sorted[0],
    p50Ms,
    avgMs: sum / sorted.length,
    p95Ms: sorted[p95Idx],
    maxMs: sorted[sorted.length - 1],
  };
}

function formatStatsRow(label: string, stats: TimingStats): string {
  return (
    `  ${label.padEnd(40)} | ` +
    `rows=${String(stats.rowCount).padStart(4)} | ` +
    `maxD=${String(stats.maxDepthObserved).padStart(2)} | ` +
    `cold=${stats.coldMs.toFixed(2).padStart(7)}ms | ` +
    `min=${stats.minMs.toFixed(2).padStart(6)}ms | ` +
    `p50=${stats.p50Ms.toFixed(2).padStart(6)}ms | ` +
    `avg=${stats.avgMs.toFixed(2).padStart(6)}ms | ` +
    `p95=${stats.p95Ms.toFixed(2).padStart(6)}ms | ` +
    `max=${stats.maxMs.toFixed(2).padStart(6)}ms`
  );
}

/**
 * Sinh cây gia phả giả lập khớp chính xác `targetProfiles` hồ sơ,
 * trải dài 7 thế hệ (>= 5 thế hệ theo yêu cầu B3-00 / NFR-03),
 * gồm đủ cả quan hệ `PARENT_CHILD` (từ cả cha và mẹ) lẫn `SPOUSE`.
 */
function buildSyntheticTree(
  clanId: string,
  branchIds: string[],
  targetProfiles: number,
  seed: number,
): SyntheticTree {
  if (targetProfiles < 50) {
    throw new Error('targetProfiles phải >= 50 để đảm bảo trải dài ít nhất 5–7 thế hệ.');
  }

  const rng = createRng(seed);
  const nextId = () => createDeterministicUuid(rng);

  // Trọng số thành viên huyết thống qua 7 thế hệ (G1 -> G7)
  const bloodlineWeights =
    targetProfiles >= 3000 ? [1, 4, 16, 64, 240, 820, 1650] : [1, 4, 12, 36, 96, 200, 260];
  const spouseRatioByGen = [1.0, 1.0, 0.85, 0.8, 0.75, 0.65, 0.25];

  const estimatedPerGen = bloodlineWeights.map((w, i) => {
    const spouses = i === 0 ? 1 : Math.round(w * spouseRatioByGen[i]);
    return w + spouses;
  });
  const fixedEarly = estimatedPerGen[0] + estimatedPerGen[1]; // G1 (2) + G2 (8) = 10
  const remainingEst = estimatedPerGen.slice(2).reduce((a, b) => a + b, 0);
  const scaleFactor = (targetProfiles - fixedEarly) / Math.max(1, remainingEst);

  const lastNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Phan', 'Vũ'];
  const maleMiddle = ['Văn', 'Hữu', 'Đức', 'Minh', 'Quang', 'Công', 'Gia'];
  const femaleMiddle = ['Thị', 'Ngọc', 'Thanh', 'Minh', 'Thu', 'Hoài', 'Phương'];
  const givenNames = [
    'An',
    'Bình',
    'Cường',
    'Dũng',
    'Hà',
    'Hải',
    'Hùng',
    'Khánh',
    'Lan',
    'Linh',
    'Long',
    'Mai',
    'Nam',
    'Ngọc',
    'Phúc',
    'Quân',
    'Sơn',
    'Thảo',
    'Trang',
    'Tuấn',
  ];

  let seq = 1;
  const makeFullName = (gender: GenderValue, gen: number): string => {
    const idx = seq++;
    const last = lastNames[idx % lastNames.length];
    const mid =
      gender === 'MALE'
        ? maleMiddle[idx % maleMiddle.length]
        : femaleMiddle[idx % femaleMiddle.length];
    const given = givenNames[(idx * 7 + gen) % givenNames.length];
    return `${last} ${mid} ${given} #${idx}`;
  };

  const makeBirthDate = (gen: number, offset: number): Date => {
    const year = 1840 + (gen - 1) * 26 + (offset % 9);
    const month = (offset % 12) + 1;
    const day = (offset % 28) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  };

  const profiles: ProfileSeed[] = [];
  const relationships: RelationshipSeed[] = [];
  const generationStats = new Map<number, GenerationStat>();
  let parentChildCount = 0;
  let spouseCount = 0;

  interface BloodlineNode {
    id: string;
    spouseId: string | null;
    branchId: string | null;
    generation: number;
  }

  // Thế hệ 1: Thủy tổ + chính thất
  const rootId = nextId();
  const rootSpouseId = nextId();
  profiles.push(
    {
      id: rootId,
      clanId,
      branchId: null,
      fullName: 'Nguyễn Công Thủy Tổ #1',
      gender: 'MALE',
      status: 'DECEASED',
      generation: 1,
      birthDate: makeBirthDate(1, 0),
    },
    {
      id: rootSpouseId,
      clanId,
      branchId: null,
      fullName: 'Trần Thị Chính Thất #2',
      gender: 'FEMALE',
      status: 'DECEASED',
      generation: 1,
      birthDate: makeBirthDate(1, 2),
    },
  );
  seq = 3;

  relationships.push({
    id: nextId(),
    type: 'SPOUSE',
    fromId: rootId,
    toId: rootSpouseId,
    active: true,
  });
  spouseCount += 1;
  generationStats.set(1, { bloodline: 1, spouses: 1 });

  let currentParents: BloodlineNode[] = [
    { id: rootId, spouseId: rootSpouseId, branchId: null, generation: 1 },
  ];
  let branchRootId = rootId;
  let deepestLeafId = rootId;

  const maxGen = bloodlineWeights.length;

  for (let gen = 2; gen <= maxGen; gen++) {
    const genIdx = gen - 1;
    const slotsLeft = targetProfiles - profiles.length;
    if (slotsLeft <= 0 || currentParents.length === 0) break;

    let targetBloodline: number;
    let targetSpouses: number;

    if (gen === 2) {
      targetBloodline = Math.min(4, slotsLeft);
      targetSpouses = Math.min(targetBloodline, slotsLeft - targetBloodline);
    } else if (gen < maxGen) {
      const scaled = Math.max(
        currentParents.length,
        Math.round(bloodlineWeights[genIdx] * scaleFactor),
      );
      const ratio = spouseRatioByGen[genIdx];
      const reserveLater = (maxGen - gen) * 2;
      const available = Math.max(1, slotsLeft - reserveLater);
      targetBloodline = Math.min(scaled, Math.max(1, Math.floor(available / (1 + ratio))));
      targetSpouses = Math.min(
        Math.round(targetBloodline * ratio),
        Math.max(0, available - targetBloodline),
      );
    } else {
      // Thế hệ cuối: phân bổ nốt số slot còn lại để khớp chính xác targetProfiles
      const ratio = spouseRatioByGen[genIdx];
      targetBloodline = Math.max(1, Math.ceil(slotsLeft / (1 + ratio)));
      targetSpouses = Math.max(0, slotsLeft - targetBloodline);
    }

    const nextParents: BloodlineNode[] = [];

    for (let i = 0; i < targetBloodline; i++) {
      // Phân bổ con đều qua các cặp cha mẹ để mỗi chi đều có hậu duệ đầy đủ qua các thế hệ
      const parentIdx = i % currentParents.length;
      const parent = currentParents[parentIdx];
      const childId = nextId();
      const gender: GenderValue = i % 2 === 0 ? 'MALE' : 'FEMALE';
      const branchId =
        gen === 2
          ? branchIds[i % branchIds.length]
          : (parent.branchId ?? branchIds[i % branchIds.length]);

      if (gen === 2 && i === 0) {
        branchRootId = childId;
      }
      if (gen === maxGen) {
        deepestLeafId = childId;
      }

      profiles.push({
        id: childId,
        clanId,
        branchId,
        fullName: makeFullName(gender, gen),
        gender,
        status: gen <= 4 ? 'DECEASED' : 'ALIVE',
        generation: gen,
        birthDate: makeBirthDate(gen, i),
      });

      // Quan hệ cha/mẹ huyết thống -> con
      relationships.push({
        id: nextId(),
        type: 'PARENT_CHILD',
        fromId: parent.id,
        toId: childId,
        active: true,
      });
      parentChildCount += 1;

      // Quan hệ người phối ngẫu (vợ/chồng của cha/mẹ huyết thống) -> con
      if (parent.spouseId) {
        relationships.push({
          id: nextId(),
          type: 'PARENT_CHILD',
          fromId: parent.spouseId,
          toId: childId,
          active: true,
        });
        parentChildCount += 1;
      }

      let spouseId: string | null = null;
      if (i < targetSpouses) {
        spouseId = nextId();
        const spouseGender: GenderValue = gender === 'MALE' ? 'FEMALE' : 'MALE';
        profiles.push({
          id: spouseId,
          clanId,
          branchId,
          fullName: makeFullName(spouseGender, gen),
          gender: spouseGender,
          status: gen <= 4 ? 'DECEASED' : 'ALIVE',
          generation: gen,
          birthDate: makeBirthDate(gen, i + 1),
        });
        relationships.push({
          id: nextId(),
          type: 'SPOUSE',
          fromId: childId,
          toId: spouseId,
          active: true,
        });
        spouseCount += 1;
      }

      nextParents.push({
        id: childId,
        spouseId,
        branchId,
        generation: gen,
      });
    }

    generationStats.set(gen, { bloodline: targetBloodline, spouses: targetSpouses });
    currentParents = nextParents;
  }

  return {
    rootId,
    rootSpouseId,
    branchRootId,
    deepestLeafId,
    profiles,
    relationships,
    generationStats,
    parentChildCount,
    spouseCount,
  };
}

/**
 * Truy vấn chính (B3-00): Lấy toàn bộ hậu duệ của một nút gốc bất kỳ
 * qua PostgreSQL Recursive CTE (`WITH RECURSIVE`), truyền `maxDepth`
 * và dùng mảng `path TEXT[]` (`NOT (c.id = ANY(d.path))`) chống vòng lặp vô hạn.
 *
 * Thiết kế đồng bộ BR-13 & ADR-0002 (và `TreeRepository` ở B3-01):
 * - Bảo toàn nút đã xoá mềm (`status = 'REMOVED'`) xuyên suốt bước đệ quy và kết quả (BR-13)
 *   để không làm đứt nhánh con cháu phía dưới; che thông tin định danh thành `'Khuyết danh'`
 *   ở tầng projection/service.
 * - Lan truyền `clan_id` qua bước đệ quy (`INNER JOIN "MemberProfile" c ON c.id = r."toId" AND c."clanId" = d.clan_id`)
 *   để cô lập dòng họ ở mọi bước nhảy (ADR-0002), giữ WorkTable gọn nhẹ.
 * - `DISTINCT ON (id)` khử trùng lặp nếu tồn tại đường đi hội tụ (diamond/DAG).
 */
async function queryDescendantsCte(
  prisma: PrismaClientType,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<DescendantRow[]> {
  return prisma.$queryRaw<DescendantRow[]>`
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        m."clanId" AS clan_id,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id]::text[] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}

      UNION ALL

      SELECT
        c.id AS id,
        c."clanId" AS clan_id,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || c.id AS path
      FROM descendants d
      INNER JOIN "Relationship" r
        ON r."fromId" = d.id
       AND r.type = 'PARENT_CHILD'::"RelationType"
       AND r.active = true
      INNER JOIN "MemberProfile" c
        ON c.id = r."toId"
       AND c."clanId" = d.clan_id
      WHERE d.depth < ${maxDepth}
        AND NOT (c.id = ANY(d.path))
    ),
    unique_descendants AS (
      SELECT DISTINCT ON (id)
        id,
        depth,
        "parentId",
        path
      FROM descendants
      ORDER BY id, depth ASC
    )
    SELECT
      m.id,
      m."branchId",
      CASE
        WHEN m.status = 'REMOVED'::"MemberStatus" THEN 'Khuyết danh'
        ELSE m."fullName"
      END AS "fullName",
      m.gender::text AS gender,
      m.status::text AS status,
      m.generation,
      ud.depth,
      ud."parentId",
      ud.path
    FROM unique_descendants ud
    INNER JOIN "MemberProfile" m
      ON m.id = ud.id
    WHERE m."clanId" = ${clanId}
    ORDER BY ud.depth ASC, m.generation ASC, "fullName" ASC
  `;
}

/**
 * Biến thể đầy đủ cho UI cây gia phả (UC-16):
 * Lấy hậu duệ từ `rootId` đến `maxDepth` kèm toàn bộ vợ/chồng (`SPOUSE`)
 * trong cùng một lần gọi DB.
 *
 * Lưu ý tối ưu:
 * - Tách điều kiện `OR` trong `spouse_links` thành `UNION ALL` để planner tận dụng index
 *   trên cả `"fromId"` (`Relationship_type_fromId_toId_key`) và `"toId"` (`Relationship_toId_idx`).
 * - Tuân thủ BR-13: giữ nguyên nút `REMOVED` và che `fullName` thành `'Khuyết danh'`.
 */
async function querySubtreeWithSpousesCte(
  prisma: PrismaClientType,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<SubtreeSpouseRow[]> {
  return prisma.$queryRaw<SubtreeSpouseRow[]>`
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        m."clanId" AS clan_id,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id]::text[] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}

      UNION ALL

      SELECT
        c.id AS id,
        c."clanId" AS clan_id,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || c.id AS path
      FROM descendants d
      INNER JOIN "Relationship" r
        ON r."fromId" = d.id
       AND r.type = 'PARENT_CHILD'::"RelationType"
       AND r.active = true
      INNER JOIN "MemberProfile" c
        ON c.id = r."toId"
       AND c."clanId" = d.clan_id
      WHERE d.depth < ${maxDepth}
        AND NOT (c.id = ANY(d.path))
    ),
    unique_descendants AS (
      SELECT DISTINCT ON (id)
        id,
        depth,
        "parentId"
      FROM descendants
      ORDER BY id, depth ASC
    ),
    spouse_links AS (
      SELECT DISTINCT ON ("spouseId")
        "spouseId",
        "partnerId",
        depth
      FROM (
        SELECT
          r."toId" AS "spouseId",
          ud.id AS "partnerId",
          ud.depth
        FROM unique_descendants ud
        INNER JOIN "Relationship" r
          ON r."fromId" = ud.id
         AND r.type = 'SPOUSE'::"RelationType"
         AND r.active = true

        UNION ALL

        SELECT
          r."fromId" AS "spouseId",
          ud.id AS "partnerId",
          ud.depth
        FROM unique_descendants ud
        INNER JOIN "Relationship" r
          ON r."toId" = ud.id
         AND r.type = 'SPOUSE'::"RelationType"
         AND r.active = true
      ) s
      ORDER BY "spouseId", depth ASC
    ),
    all_nodes AS (
      SELECT
        id,
        depth,
        "parentId",
        false AS "isSpouse",
        NULL::text AS "partnerId"
      FROM unique_descendants
      UNION ALL
      SELECT
        sl."spouseId" AS id,
        sl.depth,
        NULL::text AS "parentId",
        true AS "isSpouse",
        sl."partnerId"
      FROM spouse_links sl
      WHERE NOT EXISTS (
        SELECT 1 FROM unique_descendants ud WHERE ud.id = sl."spouseId"
      )
    )
    SELECT
      m.id,
      m."branchId",
      CASE
        WHEN m.status = 'REMOVED'::"MemberStatus" THEN 'Khuyết danh'
        ELSE m."fullName"
      END AS "fullName",
      m.gender::text AS gender,
      m.status::text AS status,
      m.generation,
      an.depth,
      an."parentId",
      an."isSpouse",
      an."partnerId"
    FROM all_nodes an
    INNER JOIN "MemberProfile" m
      ON m.id = an.id
    WHERE m."clanId" = ${clanId}
    ORDER BY an.depth ASC, an."isSpouse" ASC, m.generation ASC, "fullName" ASC
  `;
}

async function explainDescendantsCte(
  prisma: PrismaClientType,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
    EXPLAIN (ANALYZE, BUFFERS)
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        m."clanId" AS clan_id,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id]::text[] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}

      UNION ALL

      SELECT
        c.id AS id,
        c."clanId" AS clan_id,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || c.id AS path
      FROM descendants d
      INNER JOIN "Relationship" r
        ON r."fromId" = d.id
       AND r.type = 'PARENT_CHILD'::"RelationType"
       AND r.active = true
      INNER JOIN "MemberProfile" c
        ON c.id = r."toId"
       AND c."clanId" = d.clan_id
      WHERE d.depth < ${maxDepth}
        AND NOT (c.id = ANY(d.path))
    ),
    unique_descendants AS (
      SELECT DISTINCT ON (id)
        id,
        depth,
        "parentId",
        path
      FROM descendants
      ORDER BY id, depth ASC
    )
    SELECT
      m.id,
      m."branchId",
      CASE
        WHEN m.status = 'REMOVED'::"MemberStatus" THEN 'Khuyết danh'
        ELSE m."fullName"
      END AS "fullName",
      m.gender::text AS gender,
      m.status::text AS status,
      m.generation,
      ud.depth,
      ud."parentId",
      ud.path
    FROM unique_descendants ud
    INNER JOIN "MemberProfile" m
      ON m.id = ud.id
    WHERE m."clanId" = ${clanId}
    ORDER BY ud.depth ASC, m.generation ASC, "fullName" ASC
  `;
  return rows.map((r) => r['QUERY PLAN']);
}

async function listRelevantIndexes(prisma: PrismaClientType): Promise<PgIndexRow[]> {
  return prisma.$queryRaw<PgIndexRow[]>`
    SELECT tablename, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename IN ('MemberProfile', 'Relationship')
    ORDER BY tablename ASC, indexname ASC
  `;
}

async function measureQuery<T extends { depth: number }>(
  warmupRuns: number,
  measuredRuns: number,
  fn: () => Promise<T[]>,
): Promise<TimingStats> {
  const coldStart = performance.now();
  const coldRows = await fn();
  const coldMs = performance.now() - coldStart;

  for (let i = 0; i < warmupRuns; i++) {
    await fn();
  }

  const samples: number[] = [];
  let rowCount = coldRows.length;
  let maxDepthObserved = coldRows.reduce((m, r) => Math.max(m, r.depth), 0);

  for (let i = 0; i < measuredRuns; i++) {
    const start = performance.now();
    const rows = await fn();
    samples.push(performance.now() - start);
    rowCount = rows.length;
    maxDepthObserved = rows.reduce((m, r) => Math.max(m, r.depth), 0);
  }

  return computeStats(samples, coldMs, rowCount, maxDepthObserved);
}

/**
 * Kiểm chứng cơ chế `NOT (c.id = ANY(d.path))` trong thực tế:
 * Mở transaction, tạm tắt trigger `trg_relationship_no_cycle` cục bộ trong transaction,
 * chèn cạnh ngược `cycleSourceId -> rootId` tạo vòng lặp thật, chạy CTE với đúng `maxDepth`,
 * xác nhận truy vấn kết thúc an toàn không lặp vô hạn, rồi ROLLBACK hoàn toàn.
 */
async function verifyCycleProtection(
  prisma: PrismaClientType,
  clanId: string,
  rootId: string,
  cycleSourceId: string,
  maxDepth: number,
  expectedRowCount: number,
): Promise<{ elapsedMs: number; returnedRows: number; uniqueRows: number; passed: boolean }> {
  const rollbackSentinel = new Error('BENCH_CYCLE_VERIFY_ROLLBACK');
  let result = { elapsedMs: 0, returnedRows: 0, uniqueRows: 0, passed: false };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'ALTER TABLE "Relationship" DISABLE TRIGGER trg_relationship_no_cycle;',
      );
      await tx.$executeRaw`
        INSERT INTO "Relationship" (id, type, "fromId", "toId", active)
        VALUES (
          ${`bench-cycle-${Date.now()}`},
          'PARENT_CHILD'::"RelationType",
          ${cycleSourceId},
          ${rootId},
          true
        )
      `;

      const t0 = performance.now();
      const rows = await tx.$queryRaw<DescendantRow[]>`
        WITH RECURSIVE descendants AS (
          SELECT
            m.id,
            m."clanId" AS clan_id,
            0 AS depth,
            NULL::text AS "parentId",
            ARRAY[m.id]::text[] AS path
          FROM "MemberProfile" m
          WHERE m.id = ${rootId}
            AND m."clanId" = ${clanId}

          UNION ALL

          SELECT
            c.id AS id,
            c."clanId" AS clan_id,
            d.depth + 1 AS depth,
            d.id AS "parentId",
            d.path || c.id AS path
          FROM descendants d
          INNER JOIN "Relationship" r
            ON r."fromId" = d.id
           AND r.type = 'PARENT_CHILD'::"RelationType"
           AND r.active = true
          INNER JOIN "MemberProfile" c
            ON c.id = r."toId"
           AND c."clanId" = d.clan_id
          WHERE d.depth < ${maxDepth}
            AND NOT (c.id = ANY(d.path))
        ),
        unique_descendants AS (
          SELECT DISTINCT ON (id)
            id,
            depth,
            "parentId",
            path
          FROM descendants
          ORDER BY id, depth ASC
        )
        SELECT
          m.id,
          m."branchId",
          CASE
            WHEN m.status = 'REMOVED'::"MemberStatus" THEN 'Khuyết danh'
            ELSE m."fullName"
          END AS "fullName",
          m.gender::text AS gender,
          m.status::text AS status,
          m.generation,
          ud.depth,
          ud."parentId",
          ud.path
        FROM unique_descendants ud
        INNER JOIN "MemberProfile" m
          ON m.id = ud.id
        WHERE m."clanId" = ${clanId}
      `;
      const elapsedMs = performance.now() - t0;
      const uniqueRows = new Set(rows.map((r) => r.id)).size;

      result = {
        elapsedMs,
        returnedRows: rows.length,
        uniqueRows,
        passed: rows.length === expectedRowCount && uniqueRows === expectedRowCount,
      };

      throw rollbackSentinel;
    });
  } catch (err) {
    if (err !== rollbackSentinel) {
      throw err;
    }
  }

  return result;
}

async function cleanupBenchClans(prisma: PrismaClientType, clanId?: string): Promise<number> {
  const clans = clanId
    ? [{ id: clanId }]
    : await prisma.clan.findMany({
        where: { clanCode: { startsWith: BENCH_CLAN_PREFIX } },
        select: { id: true },
      });

  if (clans.length === 0) return 0;
  const clanIds = clans.map((c) => c.id);

  // Xoá theo thứ tự ngược lại với khoá ngoại ON DELETE RESTRICT
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      DELETE FROM "Relationship" r
      USING "MemberProfile" m
      WHERE (r."fromId" = m.id OR r."toId" = m.id)
        AND m."clanId" = ANY(${clanIds}::text[])
    `;
    await tx.memberProfile.deleteMany({
      where: { clanId: { in: clanIds } },
    });
    await tx.branch.deleteMany({
      where: { clanId: { in: clanIds } },
    });
    await tx.clan.deleteMany({
      where: { id: { in: clanIds } },
    });
  });

  return clanIds.length;
}

async function runScaleBenchmark(
  prisma: PrismaClientType,
  targetProfiles: number,
  depths: number[],
  warmupRuns: number,
  measuredRuns: number,
  seed: number,
  keepData: boolean,
  showExplain: boolean,
  verifyCycle: boolean,
): Promise<void> {
  const rng = createRng(seed + targetProfiles);
  const clanId = createDeterministicUuid(rng);
  const clanCode = `${BENCH_CLAN_PREFIX}${targetProfiles}_${Date.now()}`;
  const branches = ['Chi 1', 'Chi 2', 'Chi 3', 'Chi 4'].map((name) => ({
    id: createDeterministicUuid(rng),
    clanId,
    name,
  }));

  console.log('\n================================================================================');
  console.log(
    `MỐC ĐO: ${targetProfiles} HỒ SƠ | depths=[${depths.join(',')}] | warmup=${warmupRuns} | runs=${measuredRuns}`,
  );
  console.log('================================================================================');

  const tree = buildSyntheticTree(
    clanId,
    branches.map((b) => b.id),
    targetProfiles,
    seed + targetProfiles + 100003,
  );

  const genSummary = Array.from(tree.generationStats.entries())
    .map(([g, s]) => `G${g}:${s.bloodline}+${s.spouses}sp`)
    .join(', ');

  const seedStart = performance.now();
  try {
    await prisma.clan.create({
      data: {
        id: clanId,
        clanCode,
        name: `Dòng họ Benchmark CTE (${targetProfiles} hồ sơ)`,
      },
    });
    await prisma.branch.createMany({ data: branches });

    for (let i = 0; i < tree.profiles.length; i += 1000) {
      await prisma.memberProfile.createMany({
        data: tree.profiles.slice(i, i + 1000),
      });
    }

    // Chèn Relationship theo thứ tự từ trên xuống để trigger fn_check_ancestor_cycle chạy O(1)
    for (let i = 0; i < tree.relationships.length; i += 500) {
      await prisma.relationship.createMany({
        data: tree.relationships.slice(i, i + 500),
      });
    }

    await prisma.$executeRawUnsafe('ANALYZE "MemberProfile";');
    await prisma.$executeRawUnsafe('ANALYZE "Relationship";');
    const seedMs = performance.now() - seedStart;

    console.log(
      `Đã nạp clan test "${clanCode}" trong ${seedMs.toFixed(1)} ms: ` +
        `${tree.profiles.length} MemberProfile, ${tree.relationships.length} Relationship ` +
        `(PARENT_CHILD=${tree.parentChildCount}, SPOUSE=${tree.spouseCount}), ` +
        `${tree.generationStats.size} thế hệ.`,
    );
    console.log(`Phân bổ thế hệ: ${genSummary}`);

    console.log('\n1) Kết quả đo CTE Hậu duệ thuần (root = Thủy tổ G1):');
    let fullDescendantCount = 0;
    for (const depth of depths) {
      const label =
        depth >= 10
          ? `Descendants CTE (toàn cây, <=${depth})`
          : `Descendants CTE (depth <= ${depth})`;
      const stats = await measureQuery(warmupRuns, measuredRuns, () =>
        queryDescendantsCte(prisma, clanId, tree.rootId, depth),
      );
      if (depth === Math.max(...depths)) {
        fullDescendantCount = stats.rowCount;
      }
      console.log(formatStatsRow(label, stats));
    }

    console.log('\n2) Kết quả đo CTE Subtree + Vợ/Chồng cho UI (root = Thủy tổ G1):');
    for (const depth of depths) {
      const label =
        depth >= 10
          ? `Subtree+Spouse CTE (toàn cây, <=${depth})`
          : `Subtree+Spouse CTE (depth <= ${depth})`;
      const stats = await measureQuery(warmupRuns, measuredRuns, () =>
        querySubtreeWithSpousesCte(prisma, clanId, tree.rootId, depth),
      );
      console.log(formatStatsRow(label, stats));
    }

    console.log('\n3) Kết quả đo từ nút gốc bất kỳ ở nhánh con (root = Trưởng Chi 1 - G2):');
    const branchFullDepth = Math.max(...depths);
    const branchStats = await measureQuery(warmupRuns, measuredRuns, () =>
      queryDescendantsCte(prisma, clanId, tree.branchRootId, branchFullDepth),
    );
    console.log(formatStatsRow(`Branch root CTE (depth <= ${branchFullDepth})`, branchStats));

    // Kiểm chứng tính đúng đắn của mảng path và độ sâu
    const fullRows = await queryDescendantsCte(prisma, clanId, tree.rootId, branchFullDepth);
    const uniqueIds = new Set(fullRows.map((r) => r.id));
    const invalidPathCount = fullRows.filter(
      (r) => r.path.length !== r.depth + 1 || r.path[0] !== tree.rootId || r.path.at(-1) !== r.id,
    ).length;
    console.log(
      `\nKiểm chứng kết quả: rows=${fullRows.length}, uniqueIds=${uniqueIds.size}, invalidPaths=${invalidPathCount}`,
    );

    if (verifyCycle) {
      // Chọn nút sâu nhất có `depth < branchFullDepth` để cạnh ngược chắc chắn bị duyệt ở bước đệ quy
      const expandableRows = fullRows.filter((r) => r.depth < branchFullDepth);
      const cycleSourceRow = expandableRows.at(-1) ?? {
        id: tree.deepestLeafId,
        depth: branchFullDepth,
        generation: tree.generationStats.size,
      };
      const cycleSourceGen = cycleSourceRow.generation ?? cycleSourceRow.depth + 1;
      const cycleResult = await verifyCycleProtection(
        prisma,
        clanId,
        tree.rootId,
        cycleSourceRow.id,
        branchFullDepth,
        fullDescendantCount,
      );
      console.log(
        `Kiểm chứng chống vòng lặp (cạnh ngược G${cycleSourceGen} -> G1, maxDepth=${branchFullDepth}, rollback): ` +
          `passed=${cycleResult.passed}, rows=${cycleResult.returnedRows}/${fullDescendantCount}, ` +
          `unique=${cycleResult.uniqueRows}, time=${cycleResult.elapsedMs.toFixed(2)}ms`,
      );
      if (!cycleResult.passed) {
        throw new Error('Kiểm chứng chống vòng lặp thất bại!');
      }
    }

    if (showExplain) {
      console.log('\n--- Danh sách Index hiện có trên MemberProfile & Relationship ---');
      const indexes = await listRelevantIndexes(prisma);
      for (const idx of indexes) {
        console.log(`  [${idx.tablename}] ${idx.indexname}: ${idx.indexdef}`);
      }

      for (const depth of depths) {
        console.log(`\n--- EXPLAIN (ANALYZE, BUFFERS) Descendants CTE (depth <= ${depth}) ---`);
        const planLines = await explainDescendantsCte(prisma, clanId, tree.rootId, depth);
        for (const line of planLines) {
          console.log(`  ${line}`);
        }
      }
    }
  } finally {
    if (keepData) {
      console.log(`\n[Giữ dữ liệu] Clan test "${clanCode}" (id=${clanId}) được giữ lại (--keep).`);
    } else {
      try {
        const deleted = await cleanupBenchClans(prisma, clanId);
        console.log(
          `\n[Cleanup] Đã xoá sạch ${deleted} clan test "${clanCode}" — không ảnh hưởng dữ liệu dev.`,
        );
      } catch (cleanupErr) {
        console.error(
          `\n[Cleanup][CẢNH BÁO] Không thể dọn clan test "${clanCode}" (id=${clanId}):`,
          cleanupErr,
        );
      }
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scales: { type: 'string', default: '1000' },
      depths: { type: 'string', default: '3,5,20' },
      runs: { type: 'string', default: '15' },
      warmup: { type: 'string', default: '2' },
      seed: { type: 'string', default: '20260316' },
      explain: { type: 'boolean', default: false },
      'verify-cycle': { type: 'boolean', default: false },
      'allow-remote': { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
      'cleanup-only': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    strict: true,
  });

  if (values.help) {
    printHelp();
    return;
  }

  const scales = parsePositiveIntCsv(values.scales, '--scales');
  const depths = parsePositiveIntCsv(values.depths, '--depths');
  const runs = Number.parseInt(values.runs, 10);
  const warmup = Number.parseInt(values.warmup, 10);
  const seed = Number.parseInt(values.seed, 10);

  if (!Number.isFinite(runs) || runs < 1) {
    throw new Error('--runs phải là số nguyên >= 1.');
  }
  if (!Number.isFinite(warmup) || warmup < 0) {
    throw new Error('--warmup phải là số nguyên >= 0.');
  }
  if (!Number.isFinite(seed)) {
    throw new Error('--seed phải là số nguyên.');
  }

  if (values['dry-run']) {
    for (const scale of scales) {
      const rng = createRng(seed + scale);
      const clanId = createDeterministicUuid(rng);
      const branchIds = [0, 1, 2, 3].map(() => createDeterministicUuid(rng));
      const tree = buildSyntheticTree(clanId, branchIds, scale, seed + scale + 100003);
      const genSummary = Array.from(tree.generationStats.entries())
        .map(([g, s]) => `G${g}:${s.bloodline}+${s.spouses}sp`)
        .join(', ');
      console.log(
        `[DRY-RUN] scale=${scale} -> profiles=${tree.profiles.length}, ` +
          `relationships=${tree.relationships.length} ` +
          `(PARENT_CHILD=${tree.parentChildCount}, SPOUSE=${tree.spouseCount}), ` +
          `generations=${tree.generationStats.size} [${genSummary}]`,
      );
    }
    return;
  }

  loadEnvIfNeeded();
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'Thiếu biến môi trường DATABASE_URL. Hãy cấu hình apps/api/.env hoặc truyền DATABASE_URL khi chạy.',
    );
  }

  if (values['verify-cycle']) {
    assertSafeForVerifyCycle(process.env.DATABASE_URL, values['allow-remote']);
  }

  const PrismaClient = loadPrismaClient();
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();

    const [{ version }] = await prisma.$queryRaw<Array<{ version: string }>>`SELECT version()`;
    console.log(`PostgreSQL: ${version}`);

    if (values['cleanup-only']) {
      const cleaned = await cleanupBenchClans(prisma);
      console.log(`Đã dọn ${cleaned} clan benchmark (${BENCH_CLAN_PREFIX}*).`);
      return;
    }

    for (const scale of scales) {
      await runScaleBenchmark(
        prisma,
        scale,
        depths,
        warmup,
        runs,
        seed,
        values.keep,
        values.explain,
        values['verify-cycle'],
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Lỗi khi chạy benchmark Recursive CTE:', err);
  process.exitCode = 1;
});
