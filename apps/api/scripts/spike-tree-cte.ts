/**
 * Spike B3-00: Kiểm chứng hiệu năng PostgreSQL Recursive CTE (WITH RECURSIVE)
 * cho truy vấn cây gia phả quy mô 1.000 và 5.000 hồ sơ (>= 6 thế hệ).
 *
 * Chạy trực tiếp bằng Node.js >= 22 (hỗ trợ strip types):
 *   node apps/api/scripts/spike-tree-cte.ts
 *
 * Tuỳ chọn:
 *   --scales=1000,5000   Các mốc số lượng hồ sơ cần đo (mặc định: 1000,5000)
 *   --depth=10           Độ sâu tối đa khi đo truy vấn toàn cây (mặc định: 10)
 *   --runs=5             Số lần đo lặp lại sau khi warm-up (mặc định: 5)
 *   --keep               Giữ lại dữ liệu test trong DB sau khi chạy
 *   --cleanup-only       Chỉ dọn dữ liệu test SPIKE_CTE_* còn sót rồi thoát
 *   --no-explain         Bỏ qua EXPLAIN (ANALYZE, BUFFERS)
 *   --dry-run            Chỉ sinh dữ liệu trong bộ nhớ và in thống kê, không kết nối DB
 *   --help               Hiển thị hướng dẫn
 */

import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';

type GenderValue = 'MALE' | 'FEMALE';
type RelationTypeValue = 'PARENT_CHILD' | 'SPOUSE';

interface ProfileSeed {
  id: string;
  clanId: string;
  branchId: string | null;
  fullName: string;
  gender: GenderValue;
  status: 'ALIVE' | 'DECEASED';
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

interface SubtreeNodeRow {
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
  coldMs: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  rowCount: number;
}

function loadEnvIfNeeded(): void {
  if (process.env.DATABASE_URL) return;

  const candidatePaths = [resolve(process.cwd(), 'apps/api/.env'), resolve(process.cwd(), '.env')];

  for (const envPath of candidatePaths) {
    if (!existsSync(envPath)) continue;
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIndex = line.indexOf('=');
      if (eqIndex <= 0) continue;
      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
    if (process.env.DATABASE_URL) return;
  }
}

function printHelp(): void {
  console.log(`
Spike B3-00: Benchmark PostgreSQL WITH RECURSIVE cho cây gia phả

Cách dùng:
  node apps/api/scripts/spike-tree-cte.ts [options]

Tuỳ chọn:
  --scales=<csv>     Danh sách quy mô hồ sơ (mặc định: 1000,5000)
  --depth=<N>        Độ sâu tối đa cho truy vấn toàn cây (mặc định: 10)
  --runs=<K>         Số lần đo warm runs mỗi bài test (mặc định: 5)
  --keep             Giữ lại dữ liệu test trong DB sau khi chạy
  --cleanup-only     Xoá các dòng họ SPIKE_CTE_* cũ rồi thoát
  --no-explain       Không in EXPLAIN (ANALYZE, BUFFERS)
  --dry-run          Chỉ sinh dữ liệu trong bộ nhớ và in thống kê, không kết nối DB
  --help             Hiển thị trợ giúp
`);
}

function computeStats(samples: number[], coldMs: number, rowCount: number): TimingStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const p50Ms = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);

  return {
    coldMs,
    minMs: sorted[0],
    avgMs: sum / sorted.length,
    p50Ms,
    p95Ms: sorted[p95Index],
    maxMs: sorted[sorted.length - 1],
    rowCount,
  };
}

function formatStats(label: string, stats: TimingStats): string {
  return (
    `  ${label.padEnd(36)} | rows=${String(stats.rowCount).padStart(4)} | ` +
    `cold=${stats.coldMs.toFixed(2)}ms | ` +
    `min=${stats.minMs.toFixed(2)}ms | ` +
    `p50=${stats.p50Ms.toFixed(2)}ms | ` +
    `avg=${stats.avgMs.toFixed(2)}ms | ` +
    `p95=${stats.p95Ms.toFixed(2)}ms | ` +
    `max=${stats.maxMs.toFixed(2)}ms`
  );
}

/**
 * Sinh cây gia phả giả lập đạt chính xác `targetProfiles` hồ sơ
 * trải dài tối thiểu 7 thế hệ (>= 6 thế hệ theo yêu cầu NFR-03),
 * bao gồm cả quan hệ `PARENT_CHILD` và `SPOUSE`.
 */
function buildSyntheticTree(
  clanId: string,
  branchIds: string[],
  targetProfiles: number,
): {
  rootId: string;
  profiles: ProfileSeed[];
  relationships: RelationshipSeed[];
  generationStats: Map<number, { bloodline: number; spouses: number }>;
  spouseCount: number;
  parentChildCount: number;
} {
  if (targetProfiles < 50) {
    throw new Error('targetProfiles phải >= 50 để đảm bảo ít nhất 6 thế hệ');
  }

  // Phân bổ số thành viên huyết thống mục tiêu theo 7 thế hệ (tỉ lệ mở rộng tự nhiên)
  // Với 1.000 hồ sơ: 7 thế hệ; với 5.000 hồ sơ: 7-8 thế hệ.
  const bloodlineWeights =
    targetProfiles >= 3000 ? [1, 4, 16, 64, 240, 820, 1650] : [1, 4, 12, 36, 96, 200, 260];
  const spouseRatioByGen = [1.0, 1.0, 0.85, 0.8, 0.75, 0.65, 0.25];

  // Ước tính tổng hồ sơ theo trọng số rồi scale các thế hệ 3..7 cho khớp targetProfiles
  const estimatedPerGen = bloodlineWeights.map((w, idx) => {
    const sp = idx === 0 ? 1 : Math.round(w * spouseRatioByGen[idx]);
    return w + sp;
  });
  const fixedEarlyProfiles = estimatedPerGen[0] + estimatedPerGen[1]; // Gen 1 (2) + Gen 2 (8) = 10
  const remainingEstimated = estimatedPerGen.slice(2).reduce((acc, v) => acc + v, 0);
  const scaleFactor = (targetProfiles - fixedEarlyProfiles) / Math.max(1, remainingEstimated);

  const profiles: ProfileSeed[] = [];
  const relationships: RelationshipSeed[] = [];
  const generationStats = new Map<number, { bloodline: number; spouses: number }>();

  const vietnameseLastNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng'];
  const maleMiddleNames = ['Văn', 'Hữu', 'Đức', 'Minh', 'Quang'];
  const femaleMiddleNames = ['Thị', 'Ngọc', 'Thanh', 'Minh', 'Thu'];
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

  let nameSeq = 1;
  const makeFullName = (gender: GenderValue, gen: number): string => {
    const idx = nameSeq++;
    const last = vietnameseLastNames[idx % vietnameseLastNames.length];
    const mid =
      gender === 'MALE'
        ? maleMiddleNames[idx % maleMiddleNames.length]
        : femaleMiddleNames[idx % femaleMiddleNames.length];
    const given = givenNames[(idx * 7 + gen) % givenNames.length];
    return `${last} ${mid} ${given} #${idx}`;
  };

  const makeBirthDate = (gen: number, offset: number): Date => {
    const baseYear = 1840 + (gen - 1) * 26 + (offset % 10);
    const month = (offset % 12) + 1;
    const day = (offset % 28) + 1;
    return new Date(Date.UTC(baseYear, month - 1, day));
  };

  let spouseCount = 0;
  let parentChildCount = 0;

  interface BloodlineNode {
    id: string;
    spouseId: string | null;
    branchId: string | null;
    generation: number;
  }

  // Thế hệ 1: Thủy tổ + vợ (2 hồ sơ)
  const rootId = randomUUID();
  const rootSpouseId = randomUUID();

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
  nameSeq = 3;

  relationships.push({
    id: randomUUID(),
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

  const maxGenerations = bloodlineWeights.length;

  for (let gen = 2; gen <= maxGenerations; gen++) {
    const genIdx = gen - 1;
    const slotsLeft = targetProfiles - profiles.length;
    if (slotsLeft <= 0 || currentParents.length === 0) break;

    let targetBloodline: number;
    let targetSpouses: number;

    if (gen === 2) {
      targetBloodline = Math.min(4, slotsLeft);
      targetSpouses = Math.min(targetBloodline, slotsLeft - targetBloodline);
    } else if (gen < maxGenerations) {
      const scaledBloodline = Math.max(
        currentParents.length,
        Math.round(bloodlineWeights[genIdx] * scaleFactor),
      );
      const ratio = spouseRatioByGen[genIdx];
      // Giữ đủ chỗ cho các thế hệ sau (ít nhất 1 người/thế hệ sau)
      const reserveForLaterGens = (maxGenerations - gen) * 2;
      const availableForGen = Math.max(1, slotsLeft - reserveForLaterGens);
      targetBloodline = Math.min(
        scaledBloodline,
        Math.max(1, Math.floor(availableForGen / (1 + ratio))),
      );
      targetSpouses = Math.min(
        Math.round(targetBloodline * ratio),
        Math.max(0, availableForGen - targetBloodline),
      );
    } else {
      // Thế hệ cuối cùng: dùng hết số hồ sơ còn lại để khớp chính xác targetProfiles
      const ratio = spouseRatioByGen[genIdx];
      targetBloodline = Math.max(1, Math.ceil(slotsLeft / (1 + ratio)));
      targetSpouses = Math.max(0, slotsLeft - targetBloodline);
    }

    const nextParents: BloodlineNode[] = [];

    for (let i = 0; i < targetBloodline; i++) {
      const parent = currentParents[i % currentParents.length];
      const childId = randomUUID();
      const gender: GenderValue = i % 2 === 0 ? 'MALE' : 'FEMALE';
      const branchId =
        gen === 2
          ? branchIds[i % branchIds.length]
          : (parent.branchId ?? branchIds[i % branchIds.length]);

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
        id: randomUUID(),
        type: 'PARENT_CHILD',
        fromId: parent.id,
        toId: childId,
        active: true,
      });
      parentChildCount += 1;

      // Quan hệ vợ/chồng của cha/mẹ huyết thống -> con
      if (parent.spouseId) {
        relationships.push({
          id: randomUUID(),
          type: 'PARENT_CHILD',
          fromId: parent.spouseId,
          toId: childId,
          active: true,
        });
        parentChildCount += 1;
      }

      let spouseId: string | null = null;
      if (i < targetSpouses) {
        spouseId = randomUUID();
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
          id: randomUUID(),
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

    generationStats.set(gen, {
      bloodline: targetBloodline,
      spouses: targetSpouses,
    });
    currentParents = nextParents;
  }

  return {
    rootId,
    profiles,
    relationships,
    generationStats,
    spouseCount,
    parentChildCount,
  };
}

async function cleanupSpikeClans(prisma: PrismaClient, clanId?: string): Promise<number> {
  const targetClans = clanId
    ? [{ id: clanId }]
    : await prisma.clan.findMany({
        where: { clanCode: { startsWith: 'SPIKE_CTE_' } },
        select: { id: true },
      });

  if (targetClans.length === 0) return 0;

  const clanIds = targetClans.map((c) => c.id);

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

/**
 * Truy vấn 1: Recursive CTE thuần lấy hậu duệ từ nút gốc xuống độ sâu N,
 * dùng mảng đường dẫn `path` và điều kiện `NOT (r."toId" = ANY(d.path))`
 * để chống vòng lặp vô hạn.
 */
async function queryDescendantsCte(
  prisma: PrismaClient,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<DescendantRow[]> {
  return prisma.$queryRaw<DescendantRow[]>`
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        m."branchId",
        m."fullName",
        m.gender::text AS gender,
        m.status::text AS status,
        m.generation,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}
        AND m.status <> 'REMOVED'::"MemberStatus"

      UNION ALL

      SELECT
        c.id,
        c."branchId",
        c."fullName",
        c.gender::text AS gender,
        c.status::text AS status,
        c.generation,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || c.id AS path
      FROM "Relationship" r
      INNER JOIN descendants d
        ON r."fromId" = d.id
      INNER JOIN "MemberProfile" c
        ON c.id = r."toId"
      WHERE r.type = 'PARENT_CHILD'::"RelationType"
        AND r.active = true
        AND c."clanId" = ${clanId}
        AND c.status <> 'REMOVED'::"MemberStatus"
        AND d.depth < ${maxDepth}
        AND NOT (r."toId" = ANY(d.path))
    )
    SELECT
      id,
      "branchId",
      "fullName",
      gender,
      status,
      generation,
      depth,
      "parentId",
      path
    FROM descendants
    ORDER BY depth ASC, generation ASC, "fullName" ASC
  `;
}

/**
 * Truy vấn 2 (Tối ưu cho UI cây gia phả):
 * - Đệ quy chỉ chạm bảng Relationship (tận dụng index trên (type, fromId, toId))
 * - Khử trùng lặp bằng DISTINCT ON (id)
 * - Nối thêm vợ/chồng (SPOUSE) và join MemberProfile đúng 1 lần ở cuối
 */
async function querySubtreeWithSpousesCte(
  prisma: PrismaClient,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<SubtreeNodeRow[]> {
  return prisma.$queryRaw<SubtreeNodeRow[]>`
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}
        AND m.status <> 'REMOVED'::"MemberStatus"

      UNION ALL

      SELECT
        r."toId" AS id,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || r."toId" AS path
      FROM "Relationship" r
      INNER JOIN descendants d
        ON r."fromId" = d.id
      WHERE r.type = 'PARENT_CHILD'::"RelationType"
        AND r.active = true
        AND d.depth < ${maxDepth}
        AND NOT (r."toId" = ANY(d.path))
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
      SELECT
        CASE
          WHEN r."fromId" = ud.id THEN r."toId"
          ELSE r."fromId"
        END AS "spouseId",
        ud.id AS "partnerId",
        ud.depth
      FROM "Relationship" r
      INNER JOIN unique_descendants ud
        ON r."fromId" = ud.id OR r."toId" = ud.id
      WHERE r.type = 'SPOUSE'::"RelationType"
        AND r.active = true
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
      m."fullName",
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
      AND m.status <> 'REMOVED'::"MemberStatus"
    ORDER BY an.depth ASC, an."isSpouse" ASC, m.generation ASC, m."fullName" ASC
  `;
}

async function measureQuery<T>(runs: number, fn: () => Promise<T[]>): Promise<TimingStats> {
  const coldStart = performance.now();
  const firstResult = await fn();
  const coldMs = performance.now() - coldStart;

  const samples: number[] = [];
  let rowCount = firstResult.length;

  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const res = await fn();
    const elapsed = performance.now() - t0;
    samples.push(elapsed);
    rowCount = res.length;
  }

  return computeStats(samples, coldMs, rowCount);
}

async function explainDescendantCte(
  prisma: PrismaClient,
  clanId: string,
  rootId: string,
  maxDepth: number,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
    EXPLAIN (ANALYZE, BUFFERS)
    WITH RECURSIVE descendants AS (
      SELECT
        m.id,
        0 AS depth,
        NULL::text AS "parentId",
        ARRAY[m.id] AS path
      FROM "MemberProfile" m
      WHERE m.id = ${rootId}
        AND m."clanId" = ${clanId}
        AND m.status <> 'REMOVED'::"MemberStatus"

      UNION ALL

      SELECT
        r."toId" AS id,
        d.depth + 1 AS depth,
        d.id AS "parentId",
        d.path || r."toId" AS path
      FROM "Relationship" r
      INNER JOIN descendants d
        ON r."fromId" = d.id
      WHERE r.type = 'PARENT_CHILD'::"RelationType"
        AND r.active = true
        AND d.depth < ${maxDepth}
        AND NOT (r."toId" = ANY(d.path))
    )
    SELECT
      m.id,
      m."branchId",
      m."fullName",
      m.gender::text AS gender,
      m.status::text AS status,
      m.generation,
      d.depth,
      d."parentId",
      d.path
    FROM descendants d
    INNER JOIN "MemberProfile" m
      ON m.id = d.id
    WHERE m."clanId" = ${clanId}
      AND m.status <> 'REMOVED'::"MemberStatus"
    ORDER BY d.depth ASC, m.generation ASC, m."fullName" ASC
  `;
  return rows.map((r) => r['QUERY PLAN']);
}

async function runScaleBenchmark(
  prisma: PrismaClient,
  targetProfiles: number,
  maxDepth: number,
  runs: number,
  keepData: boolean,
  showExplain: boolean,
): Promise<void> {
  const clanId = randomUUID();
  const clanCode = `SPIKE_CTE_${targetProfiles}_${Date.now()}`;
  const branchNames = ['Chi 1', 'Chi 2', 'Chi 3', 'Chi 4'];
  const branches = branchNames.map((name) => ({
    id: randomUUID(),
    clanId,
    name,
  }));

  console.log(`\n====================================================================`);
  console.log(`MỐC ĐO: ${targetProfiles} HỒ SƠ | maxDepth=${maxDepth} | runs=${runs}`);
  console.log(`====================================================================`);

  const tree = buildSyntheticTree(
    clanId,
    branches.map((b) => b.id),
    targetProfiles,
  );

  const seedStart = performance.now();
  await prisma.clan.create({
    data: {
      id: clanId,
      clanCode,
      name: `Dòng họ Test Spike CTE (${targetProfiles} hồ sơ)`,
    },
  });

  await prisma.branch.createMany({ data: branches });

  const profileChunkSize = 1000;
  for (let i = 0; i < tree.profiles.length; i += profileChunkSize) {
    await prisma.memberProfile.createMany({
      data: tree.profiles.slice(i, i + profileChunkSize),
    });
  }

  // Chèn Relationship theo lô nhỏ giữ đúng thứ tự thế hệ từ trên xuống
  // để trigger fn_check_ancestor_cycle chạy nhanh O(1) mỗi hàng.
  const relChunkSize = 500;
  for (let i = 0; i < tree.relationships.length; i += relChunkSize) {
    await prisma.relationship.createMany({
      data: tree.relationships.slice(i, i + relChunkSize),
    });
  }

  // Cập nhật thống kê planner PostgreSQL ngay sau khi nạp dữ liệu test
  await prisma.$executeRawUnsafe('ANALYZE "MemberProfile";');
  await prisma.$executeRawUnsafe('ANALYZE "Relationship";');
  const seedMs = performance.now() - seedStart;

  console.log(
    `Đã sinh dữ liệu trong ${seedMs.toFixed(1)} ms: ` +
      `${tree.profiles.length} MemberProfile, ` +
      `${tree.relationships.length} Relationship ` +
      `(PARENT_CHILD=${tree.parentChildCount}, SPOUSE=${tree.spouseCount}), ` +
      `${tree.generationStats.size} thế hệ.`,
  );

  const genSummary = Array.from(tree.generationStats.entries())
    .map(([g, s]) => `G${g}:${s.bloodline}+${s.spouses}sp`)
    .join(', ');
  console.log(`Phân bổ thế hệ: ${genSummary}`);

  try {
    const depthFullStats = await measureQuery(runs, () =>
      queryDescendantsCte(prisma, clanId, tree.rootId, maxDepth),
    );
    const depth3Stats = await measureQuery(runs, () =>
      queryDescendantsCte(prisma, clanId, tree.rootId, 3),
    );
    const subtreeFullStats = await measureQuery(runs, () =>
      querySubtreeWithSpousesCte(prisma, clanId, tree.rootId, maxDepth),
    );
    const subtreeDepth3Stats = await measureQuery(runs, () =>
      querySubtreeWithSpousesCte(prisma, clanId, tree.rootId, 3),
    );

    console.log('\nKết quả đo thời gian (ms):');
    console.log(formatStats(`CTE Hậu duệ (depth<=${maxDepth})`, depthFullStats));
    console.log(formatStats('CTE Hậu duệ (depth<=3)', depth3Stats));
    console.log(formatStats(`CTE Subtree+Spouse (depth<=${maxDepth})`, subtreeFullStats));
    console.log(formatStats('CTE Subtree+Spouse (depth<=3)', subtreeDepth3Stats));

    // Kiểm chứng tính đúng đắn của path chống vòng lặp
    const sampleRows = await queryDescendantsCte(prisma, clanId, tree.rootId, maxDepth);
    const maxObservedDepth = sampleRows.reduce((m, r) => Math.max(m, r.depth), 0);
    const uniqueIds = new Set(sampleRows.map((r) => r.id));
    console.log(
      `\nKiểm chứng dữ liệu trả về: rows=${sampleRows.length}, uniqueIds=${uniqueIds.size}, maxDepthObserved=${maxObservedDepth}`,
    );

    if (showExplain) {
      console.log('\nEXPLAIN (ANALYZE, BUFFERS) cho CTE tối ưu:');
      const planLines = await explainDescendantCte(prisma, clanId, tree.rootId, maxDepth);
      for (const line of planLines) {
        console.log(`  ${line}`);
      }
    }
  } finally {
    if (!keepData) {
      const cleanupStart = performance.now();
      await cleanupSpikeClans(prisma, clanId);
      console.log(
        `\nĐã dọn sạch dữ liệu test (${clanCode}) trong ${(performance.now() - cleanupStart).toFixed(1)} ms.`,
      );
    } else {
      console.log(`\nGiữ lại dữ liệu test (--keep): clanId=${clanId}, clanCode=${clanCode}`);
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scales: { type: 'string', default: '1000,5000' },
      depth: { type: 'string', default: '10' },
      runs: { type: 'string', default: '5' },
      keep: { type: 'boolean', default: false },
      'cleanup-only': { type: 'boolean', default: false },
      'no-explain': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    printHelp();
    return;
  }

  const scales = (values.scales ?? '1000,5000')
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (scales.length === 0) {
    throw new Error('Tham số --scales không hợp lệ.');
  }

  if (values['dry-run']) {
    for (const scale of scales) {
      const clanId = randomUUID();
      const branchIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const tree = buildSyntheticTree(clanId, branchIds, scale);
      const genSummary = Array.from(tree.generationStats.entries())
        .map(([g, s]) => `G${g}:${s.bloodline}+${s.spouses}sp`)
        .join(', ');
      console.log(
        `[dry-run] scale=${scale} => profiles=${tree.profiles.length}, ` +
          `relationships=${tree.relationships.length} (PARENT_CHILD=${tree.parentChildCount}, SPOUSE=${tree.spouseCount}), ` +
          `generations=${tree.generationStats.size} (${genSummary})`,
      );
    }
    return;
  }

  loadEnvIfNeeded();
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'Thiếu biến môi trường DATABASE_URL. Hãy cấu hình apps/api/.env hoặc truyền DATABASE_URL trước khi chạy.',
    );
  }

  const prisma = new PrismaClient();
  await prisma.$connect();

  try {
    if (values['cleanup-only']) {
      const removed = await cleanupSpikeClans(prisma);
      console.log(`Đã dọn ${removed} dòng họ test SPIKE_CTE_* còn sót.`);
      return;
    }

    const maxDepth = Number.parseInt(values.depth ?? '10', 10);
    const runs = Number.parseInt(values.runs ?? '5', 10);

    // Dọn trước nếu có dữ liệu test cũ còn sót từ lần chạy bị ngắt
    const leftover = await cleanupSpikeClans(prisma);
    if (leftover > 0) {
      console.log(`Đã dọn ${leftover} dòng họ test SPIKE_CTE_* cũ trước khi benchmark.`);
    }

    for (const scale of scales) {
      await runScaleBenchmark(
        prisma,
        scale,
        maxDepth,
        runs,
        Boolean(values.keep),
        !Boolean(values['no-explain']),
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Lỗi khi chạy spike-tree-cte:', err);
  process.exitCode = 1;
});
