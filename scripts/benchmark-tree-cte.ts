/**
 * Benchmark B3-00 (NFR-03) — PostgreSQL Recursive CTE cho cây gia phả đa thế hệ.
 *
 * Sinh 1 dòng họ với N hồ sơ (mặc định 1.000) trải >= 5 thế hệ (mặc định 7),
 * kèm quan hệ cha/mẹ–con và vợ–chồng, rồi đo thời gian truy vấn `WITH RECURSIVE`
 * (lấy toàn bộ hậu duệ từ nút gốc, có tham số `maxDepth` và mảng `path` chống vòng)
 * qua `prisma.$queryRaw`, tại các độ sâu depth = 3, 5 và toàn bộ cây.
 *
 * Cách chạy (từ thư mục gốc repo, cần apps/api/.env trỏ tới DB đã migrate):
 *   node --experimental-strip-types scripts/benchmark-tree-cte.ts
 *   node --experimental-strip-types scripts/benchmark-tree-cte.ts --members=5000 --generations=7 --runs=5 --explain
 *   node --experimental-strip-types scripts/benchmark-tree-cte.ts --keep
 *   node --experimental-strip-types scripts/benchmark-tree-cte.ts --cycles=1   # kiểm chứng chống vòng
 *
 * Lưu ý: script chỉ đụng dữ liệu do chính nó tạo (Clan có clanCode SPIKE-BENCH-*), tự xoá
 * khi kết thúc (`--keep` để giữ lại). Node >= 22.18 chạy file .ts trực tiếp (strip types).
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');

// ───────────────────────── 0. Môi trường & Prisma Client ─────────────────────────

const ROOT = path.resolve(__dirname, '..');
const API_DIR = path.join(ROOT, 'apps', 'api');

/** Đọc file .env kiểu KEY=VALUE (bỏ qua comment, tự bỏ nháy bao ngoài). */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

loadEnvFile(path.join(API_DIR, '.env'));

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('✖ Thiếu DATABASE_URL. Hãy tạo apps/api/.env hoặc export biến môi trường.');
  process.exit(1);
}

const apiRequire = createRequire(path.join(API_DIR, 'package.json'));
const { PrismaClient, Prisma } = apiRequire('@prisma/client');

// ───────────────────────── 1. Tham số dòng lệnh ─────────────────────────

const DEFAULTS = {
  members: 1000, // số hồ sơ mục tiêu
  generations: 7, // số thế hệ (>= 5)
  runs: 5, // số lần đo sau warm-up
  keep: false, // giữ dữ liệu sau khi đo
  explain: false, // in EXPLAIN (ANALYZE, BUFFERS) cho depth = full
  cycles: 0, // số cạnh ngược cố ý để thử chống vòng
};

const HELP = `
Benchmark B3-00 — Recursive CTE cho cây gia phả

  --members=<n>        Số hồ sơ (mặc định ${DEFAULTS.members})
  --generations=<n>    Số thế hệ (mặc định ${DEFAULTS.generations}, tối thiểu 5)
  --runs=<n>           Số lần đo sau warm-up (mặc định ${DEFAULTS.runs})
  --cycles=<n>         Số cạnh ngược cố ý để thử chống vòng (mặc định ${DEFAULTS.cycles})
  --keep               Giữ dữ liệu sau khi chạy
  --explain            In EXPLAIN (ANALYZE, BUFFERS)
  --help               In trợ giúp
`;

function parseIntArg(raw, key, min, max) {
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new Error(`--${key} phải là số nguyên, nhận: ${raw}`);
  if (n < min || n > max) throw new Error(`--${key} phải trong khoảng ${min}–${max}, nhận: ${n}`);
  return n;
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    const key = (eq === -1 ? raw.slice(2) : raw.slice(2, eq)).trim();
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    const value = () => (inline !== undefined ? inline : argv[++i]);

    switch (key) {
      case 'members':
        opts.members = parseIntArg(value(), key, 100, 100_000);
        break;
      case 'generations':
        opts.generations = parseIntArg(value(), key, 5, 20);
        break;
      case 'runs':
        opts.runs = parseIntArg(value(), key, 1, 100);
        break;
      case 'cycles':
        opts.cycles = parseIntArg(value(), key, 0, 10);
        break;
      case 'keep':
        opts.keep = true;
        break;
      case 'explain':
        opts.explain = true;
        break;
      case 'help':
        console.log(HELP);
        process.exit(0);
        break;
      default:
        throw new Error(`Tham số không hợp lệ: --${key}\n${HELP}`);
    }
  }
  return opts;
}

// ───────────────────────── 2. Sinh dữ liệu giả lập ─────────────────────────

/** PRNG tất định (mulberry32) để mỗi lần chạy cho cùng một cây. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HO = 'Nguyễn'; // một dòng họ
const DEM_MALE = ['Văn', 'Hữu', 'Đức', 'Quang', 'Minh', 'Bảo', 'Gia', 'Thành'];
const DEM_FEMALE = ['Thị', 'Ngọc', 'Thanh', 'Minh', 'Bảo', 'Gia', 'Thu', 'Hồng'];
const TEN_MALE = [
  'An',
  'Bình',
  'Cường',
  'Dũng',
  'Hải',
  'Hiếu',
  'Hùng',
  'Khánh',
  'Long',
  'Nam',
  'Phong',
  'Phúc',
  'Quân',
  'Sơn',
  'Thắng',
  'Trung',
  'Tú',
  'Việt',
];
const TEN_FEMALE = [
  'Dung',
  'Hà',
  'Hạnh',
  'Hoa',
  'Hương',
  'Lan',
  'Linh',
  'Mai',
  'Nga',
  'Ngân',
  'Nhung',
  'Quỳnh',
  'Thảo',
  'Trang',
  'Vân',
  'Yến',
];

/**
 * Lập kế hoạch số người từng thế hệ sao cho tổng hồ sơ ~= target.
 *
 * Mô hình: mỗi cặp vợ–chồng thế hệ g sinh con (huyết thống) ở thế hệ g+1; mỗi người
 * huyết thống (trừ thế hệ cuối) có 1 vợ/chồng "dâu–rể" không có cha mẹ trong họ.
 * => tổng hồ sơ = 2 * Σblood − blood[thế hệ cuối].
 */
function planGenerations(targetMembers, generations) {
  const build = (b) => {
    const counts = [];
    for (let i = 0; i < generations; i++) counts.push(Math.max(1, Math.round(Math.pow(b, i))));
    const blood = counts.reduce((s, n) => s + n, 0);
    return { counts, blood, members: 2 * blood - counts[counts.length - 1] };
  };

  let lo = 1.0001;
  let hi = 12;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (build(mid).members < targetMembers) lo = mid;
    else hi = mid;
  }

  // Bù sai số làm tròn: giảm dần thế hệ cuối để tổng không vượt target.
  const counts = [...build(hi).counts];
  let guard = 0;
  const total = () => 2 * counts.reduce((s, n) => s + n, 0) - counts[counts.length - 1];
  while (total() > targetMembers && counts[counts.length - 1] > 1 && guard++ < 500) {
    counts[counts.length - 1] -= 1;
  }

  const blood = counts.reduce((s, n) => s + n, 0);
  return { counts, blood, members: 2 * blood - counts[counts.length - 1] };
}

/**
 * Dựng danh sách hồ sơ + quan hệ (chưa ghi DB).
 *
 * Ánh xạ nghiệp vụ → schema.prisma:
 *   CHA_CON, ME_CON → RelationType.PARENT_CHILD (phân biệt cha/mẹ bằng gender của fromId)
 *   VO_CHONG        → RelationType.SPOUSE
 */
function buildSeedData({ targetMembers, generations, cycles, branchIds, clanId }) {
  const rnd = mulberry32(20260313);
  const plan = planGenerations(targetMembers, generations);
  const counts = plan.counts;

  const members = [];
  const relations = [];
  const couplesByGen = []; // couplesByGen[g] = các cặp ở thế hệ g+1

  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const fullName = (gender) => {
    const dem = pick(gender === 'MALE' ? DEM_MALE : DEM_FEMALE);
    const ten = pick(gender === 'MALE' ? TEN_MALE : TEN_FEMALE);
    return `${HO} ${dem} ${ten}`;
  };

  const addMember = (generation, gender, branchId) => {
    const id = randomUUID();
    const birthYear = 1880 + (generation - 1) * 22 + Math.floor(rnd() * 9);
    const deceased =
      generation <= 2 ? rnd() < 0.85 : generation === 3 ? rnd() < 0.35 : rnd() < 0.06;
    members.push({
      id,
      clanId,
      fullName: fullName(gender),
      gender,
      generation,
      branchId,
      status: deceased ? 'DECEASED' : 'ALIVE',
      birthDate: new Date(Date.UTC(birthYear, Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 27))),
      deathDate: deceased
        ? new Date(Date.UTC(birthYear + 60 + Math.floor(rnd() * 25), Math.floor(rnd() * 12), 1))
        : null,
    });
    return id;
  };

  for (let g = 0; g < generations; g++) {
    const generation = g + 1;
    const count = counts[g];
    const parents = g === 0 ? null : couplesByGen[g - 1];
    const couples = [];

    for (let k = 0; k < count; k++) {
      const parent = parents ? parents[k % parents.length] : null;
      const branchId = parent ? parent.branchId : branchIds[k % branchIds.length];
      const bloodGender = k % 2 === 0 ? 'MALE' : 'FEMALE';
      const bloodId = addMember(generation, bloodGender, branchId);

      if (parent) {
        relations.push({ type: 'PARENT_CHILD', fromId: parent.fatherId, toId: bloodId });
        relations.push({ type: 'PARENT_CHILD', fromId: parent.motherId, toId: bloodId });
      }

      // Thế hệ cuối chưa lập gia đình (không sinh thêm dâu/rể).
      if (generation < generations) {
        const spouseGender = bloodGender === 'MALE' ? 'FEMALE' : 'MALE';
        const spouseId = addMember(generation, spouseGender, branchId);
        const fatherId = bloodGender === 'MALE' ? bloodId : spouseId;
        const motherId = bloodGender === 'FEMALE' ? bloodId : spouseId;
        relations.push({ type: 'SPOUSE', fromId: fatherId, toId: motherId });
        couples.push({ fatherId, motherId, bloodId, branchId });
      }
    }
    if (couples.length > 0) couplesByGen.push(couples);
  }

  // Cạnh ngược (dữ liệu lỗi) để kiểm chứng mảng path chặn vòng.
  // KHÔNG chèn vào relations (trigger chặn vòng khi ghi); phần kiểm chứng sẽ chèn tạm
  // trong transaction có tắt trigger rồi xoá.
  const cycleEdges = [];
  if (cycles > 0 && generations >= 3 && couplesByGen.length >= 3) {
    const ancestor = couplesByGen[1][0].bloodId; // thế hệ 2
    const deepCouples = couplesByGen[couplesByGen.length - 1];
    for (let i = 0; i < cycles; i++) {
      const deep = deepCouples[i % deepCouples.length].bloodId;
      cycleEdges.push({ type: 'PARENT_CHILD', fromId: deep, toId: ancestor });
    }
  }

  return {
    plan,
    members,
    relations,
    bloodCount: plan.blood,
    rootId: couplesByGen[0][0].bloodId,
    cycleEdges,
  };
}

// ───────────────────────── 3. Câu truy vấn CTE ─────────────────────────

/**
 * Lấy toàn bộ hậu duệ của `rootId` trong cùng dòng họ, tới `maxDepth` đời.
 *
 * - `UNION ALL` + mảng `path TEXT[]`: nếu con đã nằm trong đường đi thì cắt nhánh
 *   => không lặp vô hạn khi dữ liệu có vòng.
 * - `t.depth < maxDepth`: chặn trên số đời.
 * - `clanId` lan truyền từ gốc xuống từng bước để không đi sang dòng họ khác.
 * - Chỉ đi theo `PARENT_CHILD` active (không qua SPOUSE để tránh nhân đôi nhánh).
 */
function buildDescendantsQuery({ rootId, clanId, maxDepth }) {
  return Prisma.sql`
    WITH RECURSIVE tree AS (
      SELECT
        m."id"           AS id,
        m."fullName"     AS "fullName",
        m."gender"::text AS gender,
        m."generation"   AS generation,
        m."clanId"       AS clan_id,
        0::int           AS depth,
        ARRAY[m."id"]::text[] AS path
      FROM "MemberProfile" m
      WHERE m."id" = ${rootId}
        AND m."clanId" = ${clanId}

      UNION ALL

      SELECT
        c."id",
        c."fullName",
        c."gender"::text,
        c."generation",
        c."clanId",
        t.depth + 1,
        t.path || c."id"
      FROM tree t
      JOIN "Relationship" r
        ON r."fromId" = t.id
       AND r."type" = 'PARENT_CHILD'
       AND r."active" = true
      JOIN "MemberProfile" c
        ON c."id" = r."toId"
       AND c."clanId" = t.clan_id
      WHERE t.depth < ${maxDepth}
        AND NOT (c."id" = ANY(t.path))
    )
    SELECT id, "fullName", gender, generation, clan_id AS "clanId", depth
    FROM tree
    ORDER BY depth, "fullName"
  `;
}

/** Nội suy tham số vào SQL cho EXPLAIN (chỉ chấp nhận UUID và số nguyên). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function inlineSqlLiteral(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && UUID_RE.test(value)) return `'${value}'`;
  throw new Error(`Giá trị không được phép nội suy: ${String(value)}`);
}
function inlineQuery(query) {
  const values = query.values;
  let index = 0;
  const inlined = query.sql.replace(/\?/g, () => {
    if (index >= values.length) throw new Error('SQL có nhiều placeholder hơn giá trị');
    return inlineSqlLiteral(values[index++]);
  });
  if (index !== values.length) throw new Error('Số placeholder khác số giá trị');
  return inlined;
}

// ───────────────────────── 4. Thống kê & in ấn ─────────────────────────

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(rank, sorted.length - 1))];
}

function statsOf(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((s, n) => s + n, 0);
  return {
    min: sorted[0],
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted[sorted.length - 1],
    avg: sum / sorted.length,
  };
}

const ms = (n) => `${n.toFixed(2)} ms`;

// ───────────────────────── 5. Luồng chính ─────────────────────────

async function cleanupClan(prisma, clanId) {
  await prisma.$executeRawUnsafe(
    'DELETE FROM "Relationship" WHERE "fromId" IN (SELECT "id" FROM "MemberProfile" WHERE "clanId" = $1) OR "toId" IN (SELECT "id" FROM "MemberProfile" WHERE "clanId" = $1)',
    clanId,
  );
  await prisma.$executeRawUnsafe('DELETE FROM "MemberProfile" WHERE "clanId" = $1', clanId);
  await prisma.$executeRawUnsafe('DELETE FROM "Branch" WHERE "clanId" = $1', clanId);
  await prisma.$executeRawUnsafe('DELETE FROM "Clan" WHERE "id" = $1', clanId);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const prisma = new PrismaClient({ datasourceUrl: DATABASE_URL });

  let clanId = null;
  let seed = null;

  try {
    const [dbInfo] = await prisma.$queryRawUnsafe(
      "SELECT current_database() AS db, current_setting('server_version') AS version",
    );

    console.log('═'.repeat(72));
    console.log('Benchmark B3-00 — Recursive CTE truy vấn cây gia phả (NFR-03)');
    console.log('═'.repeat(72));
    console.log(`DB: PostgreSQL ${dbInfo.version} · ${dbInfo.db}`);
    console.log(
      `Tham số: ${opts.members} hồ sơ · ${opts.generations} thế hệ · ${opts.runs} lần đo/depth`,
    );

    // ── Tạo dòng họ + chi ──
    const clan = await prisma.clan.create({
      data: {
        clanCode: `SPIKE-BENCH-${Date.now().toString(36)}`,
        name: 'Họ Nguyễn — Benchmark B3-00',
      },
    });
    clanId = clan.id;
    const branches = [];
    for (const name of ['Chi trưởng', 'Chi thứ']) {
      branches.push(await prisma.branch.create({ data: { clanId, name } }));
    }

    // ── Sinh & nạp dữ liệu ──
    const t0 = performance.now();
    const data = buildSeedData({
      targetMembers: opts.members,
      generations: opts.generations,
      cycles: opts.cycles,
      branchIds: branches.map((b) => b.id),
      clanId,
    });
    const MEMBER_CHUNK = 500;
    for (let i = 0; i < data.members.length; i += MEMBER_CHUNK) {
      await prisma.memberProfile.createMany({ data: data.members.slice(i, i + MEMBER_CHUNK) });
    }
    const RELATION_CHUNK = 1000;
    for (let i = 0; i < data.relations.length; i += RELATION_CHUNK) {
      await prisma.relationship.createMany({
        data: data.relations.slice(i, i + RELATION_CHUNK),
        skipDuplicates: true,
      });
    }
    const seedMs = performance.now() - t0;
    seed = { ...data, clanId, plan: data.plan };

    // Cập nhật thống kê để planner chọn đúng index (production dựa vào autovacuum).
    await prisma.$executeRawUnsafe('ANALYZE "MemberProfile"');
    await prisma.$executeRawUnsafe('ANALYZE "Relationship"');

    console.log(
      `\nDữ liệu    : ${data.members.length} hồ sơ (huyết thống ${data.bloodCount}, dâu/rể ${data.members.length - data.bloodCount}) · ${data.relations.length} quan hệ`,
    );
    console.log(`Nút gốc    : ${data.rootId} (thế hệ 1)`);
    console.log(`Nạp dữ liệu: ${ms(seedMs)} (kèm ANALYZE)`);
    console.log(
      `Phân bố thế hệ: ${data.plan.counts.map((c, i) => `G${i + 1}=${i === data.plan.counts.length - 1 ? c : c * 2}`).join('  ')}`,
    );

    // ── Đo theo từng độ sâu ──
    const fullDepth = opts.generations; // đủ bao phủ toàn bộ thế hệ (max depth thực = generations-1)
    const depthScenarios = [
      { label: 'depth=3', maxDepth: 3 },
      { label: 'depth=5', maxDepth: 5 },
      { label: 'toàn bộ cây', maxDepth: fullDepth },
    ];

    const results = [];
    console.log('\n── Thời gian thực thi (ms) ──');
    for (const scenario of depthScenarios) {
      const query = buildDescendantsQuery({
        rootId: seed.rootId,
        clanId,
        maxDepth: scenario.maxDepth,
      });

      // nguội (cold)
      const tCold = performance.now();
      let rows = await prisma.$queryRaw(query);
      const coldMs = performance.now() - tCold;

      for (let i = 0; i < 2; i++) await prisma.$queryRaw(query); // warm-up

      const samples = [];
      for (let i = 0; i < opts.runs; i++) {
        const start = performance.now();
        rows = await prisma.$queryRaw(query);
        samples.push(performance.now() - start);
      }

      const st = statsOf(samples);
      const maxDepth = rows.reduce((m, r) => Math.max(m, r.depth), 0);
      results.push({ scenario, rows, maxDepth, st, coldMs });
      console.log(
        `  ${scenario.label.padEnd(14)} rows=${String(rows.length).padStart(5)} (maxDepth ${maxDepth}) · nguội ${ms(coldMs)} · trung vị ${ms(st.median)} · p95 ${ms(st.p95)}`,
      );
    }

    // ── Kiểm chứng chống vòng (tuỳ chọn) ──
    if (seed.cycleEdges.length > 0) {
      const cycleQuery = buildDescendantsQuery({
        rootId: seed.rootId,
        clanId,
        maxDepth: fullDepth,
      });
      const beforeCount = (await prisma.$queryRaw(cycleQuery)).length;
      const cycleResult = await testCycleGuard(prisma, {
        cycleEdges: seed.cycleEdges,
        cycleQuery,
        expected: beforeCount,
      });
      console.log('\n── Kiểm chứng chống vòng (mảng path) ──');
      console.log(
        `Chèn tạm ${seed.cycleEdges.length} cạnh ngược (hậu duệ → tổ tiên) trong transaction có tắt trigger.`,
      );
      console.log(
        `Kết quả: ${cycleResult.rows} dòng (kỳ vọng ${beforeCount}) · depth tối đa ${cycleResult.maxDepth}`,
      );
      console.log(
        `Kết luận: ${cycleResult.ok ? '✔ dừng đúng, không lặp, không nhân bản' : '✖ CÓ LẶP/NHÂN BẢN'}`,
      );
      console.log(`Trigger đã bật lại: ${cycleResult.triggerEnabled ? '✔' : '✖'}`);
    }

    // ── EXPLAIN (tuỳ chọn) cho depth = full ──
    if (opts.explain) {
      const fullQuery = buildDescendantsQuery({ rootId: seed.rootId, clanId, maxDepth: fullDepth });
      const plan = await prisma.$queryRawUnsafe(
        `EXPLAIN (ANALYZE, BUFFERS) ${inlineQuery(fullQuery)}`,
      );
      console.log('\n── EXPLAIN (ANALYZE, BUFFERS) — depth = toàn bộ cây ──');
      for (const r of plan) console.log(r['QUERY PLAN']);
    }

    console.log('\n═══ KẾT LUẬN ═══');
    const full = results[results.length - 1];
    console.log(
      `Depth = toàn bộ cây (${full.rows.length} dòng): p95 ${ms(full.st.p95)} — ${full.st.p95 <= 300 ? '✔ đáp ứng ngưỡng tham chiếu tạm p95 ≤ 300 ms' : '✖ vượt ngưỡng tham chiếu'}`,
    );
  } finally {
    if (clanId && !opts.keep) {
      try {
        await cleanupClan(prisma, clanId);
        console.log(`\nĐã xoá dữ liệu benchmark (clanId=${clanId}).`);
      } catch (err) {
        console.error(`\n⚠ Không xoá được dữ liệu benchmark: ${err.message}`);
      }
    } else if (clanId) {
      console.log(`\n--keep: giữ dữ liệu. clanId=${clanId}`);
    }
    await prisma.$disconnect();
  }
}

/**
 * Chèn tạm cạnh vòng trong MỘT transaction: tắt trigger chống vòng, chèn cạnh, chạy
 * query, xoá cạnh, bật lại trigger. Nếu lỗi, rollback tự khôi phục trigger.
 */
async function testCycleGuard(prisma, { cycleEdges, cycleQuery, expected }) {
  const TRIGGER = 'trg_relationship_no_cycle';
  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE "Relationship" DISABLE TRIGGER "${TRIGGER}"`);
      try {
        for (const edge of cycleEdges) await tx.relationship.create({ data: edge });
        const result = await tx.$queryRaw(cycleQuery);
        for (const edge of cycleEdges) {
          await tx.relationship.delete({
            where: { type_fromId_toId: { type: edge.type, fromId: edge.fromId, toId: edge.toId } },
          });
        }
        return result;
      } finally {
        try {
          await tx.$executeRawUnsafe(`ALTER TABLE "Relationship" ENABLE TRIGGER "${TRIGGER}"`);
        } catch {
          // transaction đã abort → rollback khôi phục trigger
        }
      }
    },
    { timeout: 30000, maxWait: 15000 },
  );

  const maxDepth = rows.reduce((m, r) => Math.max(m, r.depth), 0);
  const [{ tgenabled }] = await prisma.$queryRawUnsafe(
    `SELECT tgenabled FROM pg_trigger WHERE tgname = '${TRIGGER}'`,
  );
  return {
    rows: rows.length,
    maxDepth,
    ok: rows.length === expected,
    triggerEnabled: tgenabled === 'O',
  };
}

main().catch((err) => {
  console.error('\n✖ Benchmark thất bại:', err);
  process.exit(1);
});
