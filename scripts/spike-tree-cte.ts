/**
 * Spike B3-00 — Kiểm chứng hiệu năng truy vấn cây gia phả đa thế hệ
 * bằng PostgreSQL Recursive CTE (NFR-03).
 *
 * Mục tiêu:
 *   1. Sinh dữ liệu giả lập 1 dòng họ, 1.000–5.000 hồ sơ, 5–7 thế hệ,
 *      kèm quan hệ cha–con và vợ–chồng.
 *   2. Chạy câu SQL thuần `WITH RECURSIVE` qua Prisma `$queryRaw`:
 *      lấy toàn bộ hậu duệ của một nút gốc, có giới hạn `depth`,
 *      có mảng `path` để chặn vòng lặp vô hạn khi dữ liệu bị vòng.
 *   3. Đo thời gian thực thi thực tế (ms) và in ra console.
 *
 * Cách chạy (từ thư mục gốc repo):
 *   node scripts/spike-tree-cte.ts
 *   node scripts/spike-tree-cte.ts --members=5000 --generations=7 --runs=10
 *   node scripts/spike-tree-cte.ts --cycles=1 --depth=60   # kiểm chứng chống vòng
 *   node scripts/spike-tree-cte.ts --keep                   # giữ dữ liệu để EXPLAIN thủ công
 *   node scripts/spike-tree-cte.ts --explain                 # in EXPLAIN (ANALYZE, BUFFERS)
 *
 * Lưu ý về môi trường:
 *   - Repo là pnpm workspace; @prisma/client nằm trong apps/api/node_modules,
 *     nên script resolve client qua apps/api/package.json (createRequire).
 *   - DATABASE_URL đọc từ apps/api/.env nếu biến môi trường chưa có.
 *   - Node >= 22.18 tự bóc kiểu TypeScript khi chạy file .ts (không cần ts-node/tsx).
 *   - Script chỉ xoá đúng dữ liệu do nó tạo (theo clanId), không đụng dữ liệu khác.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');

// ───────────────────────── 0. Môi trường & Prisma Client ─────────────────────────

const ROOT = path.resolve(__dirname, '..');
const API_DIR = path.join(ROOT, 'apps', 'api');
const ENV_FILE = path.join(API_DIR, '.env');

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

loadEnvFile(ENV_FILE);

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error(
    '✖ Thiếu DATABASE_URL. Hãy đặt biến môi trường hoặc tạo apps/api/.env (xem .env.example).',
  );
  process.exit(1);
}

const apiRequire = createRequire(path.join(API_DIR, 'package.json'));
const { PrismaClient, Prisma } = apiRequire('@prisma/client');

// ───────────────────────── 1. Tham số dòng lệnh ─────────────────────────

const DEFAULTS = {
  members: 3000, // số hồ sơ mục tiêu (1.000–5.000)
  generations: 6, // số thế hệ (5–7)
  depth: 7, // giới hạn độ sâu của CTE
  limit: 6000, // LIMIT an toàn cho kết quả
  runs: 5, // số lần đo (sau warm-up)
  warmups: 1, // số lần chạy làm nóng cache
  cycles: 0, // số cạnh ngược cố ý tạo ra để thử chống vòng
  keep: false, // giữ dữ liệu sau khi đo
  explain: false, // in EXPLAIN (ANALYZE, BUFFERS)
  targetMs: 0, // ngưỡng tham chiếu p95 (0 = không kiểm)
};

const HELP = `
Spike B3-00 — Recursive CTE cho cây gia phả

  --members=<n>        Số hồ sơ (mặc định ${DEFAULTS.members}, phải trong 1.000–5.000)
  --generations=<n>    Số thế hệ (mặc định ${DEFAULTS.generations}, phải trong 5–7)
  --depth=<n>          Giới hạn độ sâu CTE (mặc định ${DEFAULTS.depth})
  --limit=<n>          LIMIT kết quả (mặc định ${DEFAULTS.limit})
  --runs=<n>           Số lần đo sau warm-up (mặc định ${DEFAULTS.runs})
  --warmups=<n>        Số lần chạy làm nóng (mặc định ${DEFAULTS.warmups})
  --cycles=<n>         Số cạnh ngược cố ý để thử chống vòng (mặc định ${DEFAULTS.cycles})
  --target-ms=<n>      Ngưỡng p95 tham chiếu, 0 = tắt (mặc định ${DEFAULTS.targetMs})
  --keep               Không xoá dữ liệu sau khi chạy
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
        opts.members = parseIntArg(value(), key, 1000, 5000);
        break;
      case 'generations':
        opts.generations = parseIntArg(value(), key, 5, 7);
        break;
      case 'depth':
        opts.depth = parseIntArg(value(), key, 1, 200);
        break;
      case 'limit':
        opts.limit = parseIntArg(value(), key, 1, 100000);
        break;
      case 'runs':
        opts.runs = parseIntArg(value(), key, 1, 100);
        break;
      case 'warmups':
        opts.warmups = parseIntArg(value(), key, 0, 20);
        break;
      case 'cycles':
        opts.cycles = parseIntArg(value(), key, 0, 10);
        break;
      case 'target-ms':
        opts.targetMs = parseIntArg(value(), key, 0, 60000);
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
 * Lập kế hoạch số người theo từng thế hệ.
 *
 * Mô hình: mỗi cặp vợ–chồng ở thế hệ g sinh ra các con (huyết thống) ở thế hệ g+1.
 * Mỗi người huyết thống (trừ thế hệ cuối) có 1 vợ/chồng "dâu–rể" không có cha mẹ
 * trong dòng họ này. Vậy tổng hồ sơ = 2 * Σblood − blood[thế hệ cuối].
 * Tìm hệ số sinh b sao cho tổng khớp --members.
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

  // Bù sai số làm tròn: giảm dần số người thế hệ cuối để tổng không vượt --members.
  // (giảm 1 người ở thế hệ cuối làm tổng giảm đúng 1: 2B − c_last)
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
 *   CHA_CON, ME_CON (báo cáo CSDL)  →  RelationType.PARENT_CHILD
 *      (phân biệt cha/mẹ nằm ở giới tính của hồ sơ nguồn `fromId`)
 *   VO_CHONG                        →  RelationType.SPOUSE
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
      // Phân bổ con đều cho các cặp của thế hệ trước (mỗi cặp 1–6 con tuỳ quy mô).
      const parent = parents ? parents[k % parents.length] : null;
      const branchId = parent ? parent.branchId : branchIds[k % branchIds.length];
      const bloodGender = k % 2 === 0 ? 'MALE' : 'FEMALE';
      const bloodId = addMember(generation, bloodGender, branchId);

      if (parent) {
        // CHA_CON và ME_CON đều là PARENT_CHILD; giới tính hồ sơ nguồn quyết định cha/mẹ.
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

  // Cạnh ngược (dữ liệu lỗi) để chứng minh mảng `path` chặn vòng lặp.
  // KHÔNG chèn vào `relations`: DB có trigger chặn vòng khi ghi bình thường,
  // nên phần kiểm chứng sẽ chèn tạm trong một transaction có tắt trigger.
  const cycleEdges = [];
  if (cycles > 0 && generations >= 3 && couplesByGen.length >= 3) {
    const ancestor = couplesByGen[1][0].bloodId; // thế hệ 2
    const deepCouples = couplesByGen[couplesByGen.length - 1]; // gần thế hệ cuối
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
    cyclesAdded: cycleEdges.length,
  };
}

// ───────────────────────── 3. Câu truy vấn CTE ─────────────────────────

/**
 * Lấy toàn bộ hậu duệ của `rootId` trong cùng dòng họ.
 *
 * - `UNION ALL` + mảng `path`: mỗi nhánh mang theo đường đi đã thăm, nếu con đã
 *   nằm trong `path` thì dừng nhánh đó ⇒ không bao giờ lặp vô hạn khi dữ liệu có vòng.
 * - `t.depth < maxDepth`: chặn trên số tầng, bảo vệ thêm khi `path` bị vô hiệu
 *   (ví dụ dữ liệu có cạnh tự trỏ hoặc depth cấu hình sai).
 * - Chỉ đi theo `PARENT_CHILD` (KHÔNG đi qua `SPOUSE`) để cây không bị nhân đôi
 *   nhánh và "dâu/rể" không kéo theo cả một dòng họ khác.
 * - `clanId` lặp lại ở cả hai vế để chống rò rỉ dữ liệu chéo dòng họ.
 */
function buildTreeQuery({ rootId, clanId, maxDepth, limit }) {
  return Prisma.sql`
    WITH RECURSIVE tree AS (
      SELECT
        m."id"            AS id,
        m."fullName"      AS "fullName",
        m."gender"::text  AS gender,
        m."generation"    AS generation,
        1::int            AS depth,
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
        t.depth + 1,
        t.path || c."id"
      FROM tree t
      JOIN "Relationship" r
        ON r."fromId" = t.id
       AND r."type" = 'PARENT_CHILD'
       AND r."active" = true
      JOIN "MemberProfile" c
        ON c."id" = r."toId"
       AND c."clanId" = ${clanId}
      WHERE t.depth < ${maxDepth}
        AND NOT (c."id" = ANY(t.path))
    )
    SELECT id, "fullName", gender, generation, depth, path
    FROM tree
    ORDER BY depth, "fullName"
    LIMIT ${limit}
  `;
}

/**
 * Nội suy tham số vào câu SQL để chạy EXPLAIN (EXPLAIN không nhận tham số bind).
 *
 * Prisma biểu diễn tham số bằng dấu `?` trong `query.sql` (và giữ giá trị ở
 * `query.values`), nên ta thay lần lượt theo đúng thứ tự. Chỉ chấp nhận UUID và
 * số nguyên; mọi giá trị khác đều bị từ chối để không thể chèn SQL lạ.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inlineSqlLiteral(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && UUID_RE.test(value)) return `'${value}'`;
  throw new Error(`Giá trị không được phép nội suy vào SQL: ${String(value)}`);
}

function inlineQuery(query) {
  const values = query.values;
  let index = 0;
  const inlined = query.sql.replace(/\?/g, () => {
    if (index >= values.length) throw new Error('SQL có nhiều placeholder hơn số giá trị');
    return inlineSqlLiteral(values[index++]);
  });
  if (index !== values.length) {
    throw new Error(`Số placeholder (${index}) khác số giá trị (${values.length})`);
  }
  if (/\$\d+/.test(inlined)) {
    throw new Error('SQL còn placeholder $n chưa được nội suy');
  }
  return inlined;
}

// ───────────────────────── 4. Kiểm chứng chống vòng lặp ─────────────────────────

const CYCLE_TRIGGER = 'trg_relationship_no_cycle';

/**
 * Kiểm chứng mảng `path` chặn vòng lặp.
 *
 * DB đã có trigger `trg_relationship_no_cycle` (migration db_review_fixes) chặn
 * cạnh tạo vòng ngay khi ghi, nên muốn thử "dữ liệu lỗi" ta phải tắt trigger.
 * Toàn bộ việc tắt trigger, chèn cạnh vòng, chạy truy vấn và xoá cạnh vòng nằm
 * trong MỘT transaction: nếu lỗi, rollback tự khôi phục trigger; nếu thành công,
 * cạnh vòng bị xoá trước khi commit và trigger được bật lại.
 */
async function testCycleGuard(prisma, { cycleEdges, cycleQuery }) {
  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE "Relationship" DISABLE TRIGGER "${CYCLE_TRIGGER}"`);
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
          await tx.$executeRawUnsafe(
            `ALTER TABLE "Relationship" ENABLE TRIGGER "${CYCLE_TRIGGER}"`,
          );
        } catch {
          // Transaction đã abort → rollback khôi phục nguyên trạng trigger.
        }
      }
    },
    { timeout: 30000, maxWait: 15000 },
  );

  const [{ tgenabled }] = await prisma.$queryRawUnsafe(
    `SELECT tgenabled FROM pg_trigger WHERE tgname = '${CYCLE_TRIGGER}'`,
  );
  return { rows, triggerEnabled: tgenabled === 'O' };
}

// ───────────────────────── 5. Thống kê & in ấn ─────────────────────────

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
    n: sorted.length,
  };
}

const ms = (n) => `${n.toFixed(2)} ms`;

function printSummary({ seed, rows, queryTimes, coldMs, seedMs, opts, dbInfo }) {
  const depthCounts = new Map();
  for (const row of rows) depthCounts.set(row.depth, (depthCounts.get(row.depth) ?? 0) + 1);
  const maxDepth = rows.reduce((m, r) => Math.max(m, r.depth), 0);
  const uniqueIds = new Set(rows.map((r) => r.id)).size;
  const stats = statsOf(queryTimes);

  console.log('\n═══ KẾT QUẢ SPIKE B3-00 ═══');
  console.log(`Máy chủ DB     : PostgreSQL ${dbInfo.version} — CSDL "${dbInfo.db}"`);
  console.log(`Dòng họ (Clan) : ${seed.clanId}  (${opts.generations} thế hệ)`);
  console.log(
    `Hồ sơ tạo      : ${seed.members.length}  (huyết thống: ${seed.bloodCount}, dâu/rể: ${seed.members.length - seed.bloodCount})`,
  );
  console.log(
    `Quan hệ tạo    : ${seed.relations.length}  (PARENT_CHILD: ${seed.relations.filter((r) => r.type === 'PARENT_CHILD').length}, SPOUSE: ${seed.relations.filter((r) => r.type === 'SPOUSE').length})`,
  );
  console.log(`Cạnh ngược cố ý: ${seed.cyclesAdded}`);
  console.log(`Thời gian nạp  : ${ms(seedMs)}`);
  console.log(
    `\nPhân bố theo thế hệ (hồ sơ): ${seed.plan.counts.map((c, i) => `G${i + 1}=${i === seed.plan.counts.length - 1 ? c : c * 2}`).join('  ')}`,
  );

  console.log('\n── Truy vấn CTE ──');
  console.log(`Nút gốc        : ${seed.rootId}`);
  console.log(`Số dòng trả về : ${rows.length}  (kỳ vọng ${seed.bloodCount} hồ sơ huyết thống)`);
  console.log(
    `ID duy nhất    : ${uniqueIds}${uniqueIds === rows.length ? ' ✔ không trùng' : ' ✖ CÓ TRÙNG LẶP'}`,
  );
  console.log(`Độ sâu đạt được: ${maxDepth}  (giới hạn ${opts.depth})`);
  console.log(
    `Theo depth     : ${[...depthCounts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([d, c]) => `d${d}=${c}`)
      .join('  ')}`,
  );

  if (rows.length > 0) {
    console.log('\n5 dòng đầu:');
    for (const row of rows.slice(0, 5)) {
      console.log(
        `  d${row.depth}  G${row.generation ?? '?'}  ${row.gender.padEnd(6)} ${row.fullName}  path=${row.path.length} nút`,
      );
    }
  }

  console.log('\n── Thời gian thực thi (ms) ──');
  console.log(`Lần đầu (nguội) : ${coldMs === null ? '—' : ms(coldMs)}`);
  console.log(
    `Sau warm-up     : min ${ms(stats.min)} · trung vị ${ms(stats.median)} · p95 ${ms(stats.p95)} · max ${ms(stats.max)} · TB ${ms(stats.avg)}  (${stats.n} lần)`,
  );

  if (opts.targetMs > 0) {
    const ok = stats.p95 <= opts.targetMs;
    console.log(`Ngưỡng p95      : ${opts.targetMs} ms → ${ok ? '✔ ĐẠT' : '✖ KHÔNG ĐẠT'}`);
  }

  console.log('\n── Kiểm chứng ──');
  const checks = [
    [rows.length === seed.bloodCount, `Trả đủ hậu duệ (${rows.length}/${seed.bloodCount})`],
    [uniqueIds === rows.length, 'Không có hồ sơ trùng trong kết quả'],
    [maxDepth <= opts.depth, `Tôn trọng giới hạn depth ≤ ${opts.depth}`],
    [
      maxDepth === opts.generations || opts.depth < opts.generations,
      `Bao phủ đủ ${opts.generations} thế hệ`,
    ],
  ];
  for (const [pass, label] of checks) console.log(`  ${pass ? '✔' : '✖'} ${label}`);
}

// ───────────────────────── 6. Luồng chính ─────────────────────────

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
  let seedMs = 0;
  let coldMs = null;

  try {
    const [dbInfo] = await prisma.$queryRawUnsafe(
      "SELECT current_database() AS db, current_setting('server_version') AS version",
    );

    console.log('═'.repeat(60));
    console.log('Spike B3-00 — Truy vấn cây gia phả bằng Recursive CTE');
    console.log('═'.repeat(60));
    console.log(`DB: PostgreSQL ${dbInfo.version} · ${dbInfo.db}`);
    console.log(
      `Tham số: ${opts.members} hồ sơ · ${opts.generations} thế hệ · depth ${opts.depth} · ${opts.runs} lần đo`,
    );
    if (opts.cycles > 0) console.log(`Chế độ thử vòng lặp: thêm ${opts.cycles} cạnh ngược`);

    // ── 5.1. Tạo dòng họ + chi ──
    const clan = await prisma.clan.create({
      data: { clanCode: `SPIKE-B3-00-${Date.now().toString(36)}`, name: 'Họ Nguyễn — Spike B3-00' },
    });
    clanId = clan.id;
    const branches = [];
    for (const name of ['Chi trưởng', 'Chi thứ']) {
      branches.push(await prisma.branch.create({ data: { clanId, name } }));
    }

    // ── 5.2. Sinh & nạp dữ liệu ──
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
    seedMs = performance.now() - t0;
    seed = { ...data, clanId, plan: data.plan };

    // Cập nhật thống kê để planner chọn index (production dựa vào autovacuum;
    // trong spike chủ động ANALYZE để đo đúng kế hoạch sau khi nạp hàng loạt).
    await prisma.$executeRawUnsafe('ANALYZE "MemberProfile"');
    await prisma.$executeRawUnsafe('ANALYZE "Relationship"');

    // ── 5.3. Đo truy vấn ──
    const query = buildTreeQuery({
      rootId: seed.rootId,
      clanId,
      maxDepth: opts.depth,
      limit: opts.limit,
    });

    const tCold = performance.now();
    let rows = await prisma.$queryRaw(query);
    coldMs = performance.now() - tCold;

    for (let i = 0; i < opts.warmups; i++) await prisma.$queryRaw(query);

    const queryTimes = [];
    for (let i = 0; i < opts.runs; i++) {
      const start = performance.now();
      rows = await prisma.$queryRaw(query);
      queryTimes.push(performance.now() - start);
      console.log(`  lần ${i + 1}/${opts.runs}: ${ms(queryTimes[i])} — ${rows.length} dòng`);
    }

    // ── 5.4. Kiểm chứng chống vòng lặp (tuỳ chọn) ──
    if (seed.cycleEdges.length > 0) {
      const cycleQuery = buildTreeQuery({
        rootId: seed.rootId,
        clanId,
        maxDepth: opts.depth,
        limit: opts.limit,
      });
      const tCycle = performance.now();
      const cycleResult = await testCycleGuard(prisma, { cycleEdges: seed.cycleEdges, cycleQuery });
      const cycleMs = performance.now() - tCycle;
      const cycleRows = cycleResult.rows;
      const cycleMaxDepth = cycleRows.reduce((m, r) => Math.max(m, r.depth), 0);
      const cycleUnique = new Set(cycleRows.map((r) => r.id)).size;

      console.log('\n── Kiểm chứng chống vòng lặp (mảng path) ──');
      console.log(
        `Đã chèn tạm ${seed.cycleEdges.length} cạnh ngược (hậu duệ → tổ tiên) trong 1 transaction có tắt trigger.`,
      );
      console.log(
        `Kết quả        : ${cycleRows.length} dòng (kỳ vọng ${seed.bloodCount}) · ${cycleUnique} ID duy nhất`,
      );
      console.log(`Độ sâu tối đa  : ${cycleMaxDepth} (giới hạn ${opts.depth})`);
      console.log(`Thời gian      : ${ms(cycleMs)} (gồm chèn + chạy + xoá cạnh)`);
      console.log(
        `Kết luận       : ${cycleRows.length === seed.bloodCount && cycleUnique === cycleRows.length ? '✔ dừng đúng, không lặp, không nhân bản' : '✖ CÓ LẶP/NHÂN BẢN'}`,
      );
      console.log(`Trigger đã bật lại: ${cycleResult.triggerEnabled ? '✔' : '✖'}`);
    }

    // ── 5.5. EXPLAIN tuỳ chọn ──
    if (opts.explain) {
      const explainRows = await prisma.$queryRawUnsafe(
        `EXPLAIN (ANALYZE, BUFFERS) ${inlineQuery(query)}`,
      );
      console.log('\n── EXPLAIN (ANALYZE, BUFFERS) ──');
      for (const r of explainRows) console.log(r['QUERY PLAN']);
    }

    printSummary({
      seed: { ...seed, relations: data.relations },
      rows,
      queryTimes,
      coldMs,
      seedMs,
      opts,
      dbInfo,
    });
  } finally {
    if (clanId && !opts.keep) {
      try {
        await cleanupClan(prisma, clanId);
        console.log(`\nĐã xoá dữ liệu spike (clanId=${clanId}).`);
      } catch (err) {
        console.error(`\n⚠ Không xoá được dữ liệu spike (clanId=${clanId}): ${err.message}`);
      }
    } else if (clanId) {
      console.log(`\n--keep: giữ dữ liệu. clanId=${clanId}`);
      console.log(
        `Xoá thủ công: DELETE FROM "Clan" WHERE "id"='${clanId}' (kèm MemberProfile/Relationship/Branch).`,
      );
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('\n✖ Spike thất bại:', err);
  process.exit(1);
});
