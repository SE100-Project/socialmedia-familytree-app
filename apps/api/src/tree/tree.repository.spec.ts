import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { Gender, MemberStatus, Prisma, PrismaClient, RelationType } from '@prisma/client';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { TREE_ANCESTOR_CHECKER } from '../genealogy/tree-ancestor.port';
import type { TreeAncestorChecker } from '../genealogy/tree-ancestor.port';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { TreeModule } from './tree.module';
import { DEFAULT_TREE_DEPTH, MAX_TREE_DEPTH, TreeRepository } from './tree.repository';

// ───────────────────────── UNIT TESTS (luôn chạy không cần DB) ─────────────────────────

describe('TreeRepository (unit)', () => {
  function createMockPrisma() {
    return {
      $queryRaw: jest.fn(),
    };
  }

  it('từ chối profileId, ancestorId, descendantId hoặc clanId rỗng', async () => {
    const mockPrisma = createMockPrisma();
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.getAncestors('')).rejects.toThrow('profileId không được để trống');
    await expect(repo.getAncestors('   ')).rejects.toThrow('profileId không được để trống');
    await expect(repo.getDescendants('')).rejects.toThrow('profileId không được để trống');
    await expect(repo.getDescendants('p1', 3, '  ')).rejects.toThrow('clanId không được để trống');
    await expect(repo.getAncestors('p1', 3, '')).rejects.toThrow('clanId không được để trống');
    await expect(repo.isAncestor('', 'p2')).rejects.toThrow('ancestorId không được để trống');
    await expect(repo.isAncestor('p1', '  ')).rejects.toThrow('descendantId không được để trống');
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('từ chối maxDepth không phải số nguyên dương (< 1 hoặc không nguyên)', async () => {
    const mockPrisma = createMockPrisma();
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.getDescendants('p1', 1.5)).rejects.toThrow(BadRequestException);
    await expect(repo.getAncestors('p1', Number.NaN)).rejects.toThrow(
      'maxDepth phải là số nguyên dương (>= 1)',
    );
    await expect(repo.getDescendants('p1', Number.POSITIVE_INFINITY)).rejects.toThrow(
      'maxDepth phải là số nguyên dương (>= 1)',
    );
    await expect(repo.getDescendants('p1', 0)).rejects.toThrow(
      'maxDepth phải là số nguyên dương (>= 1)',
    );
    await expect(repo.getAncestors('p1', -5)).rejects.toThrow(
      'maxDepth phải là số nguyên dương (>= 1)',
    );
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('trim khoảng trắng thừa của ID trước khi so sánh và truyền vào SQL', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    // Sau khi trim, hai ID trùng nhau -> trả false ngay không gọi DB
    await expect(repo.isAncestor('  same-id ', 'same-id')).resolves.toBe(false);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();

    await repo.getDescendants('  root-1  ', 4, '  clan-1  ');
    const descSql = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(descSql.values).toEqual(['root-1', 'clan-1', 4]);

    await repo.getAncestors('\troot-2\n', 2, ' clan-2 ');
    const ancSql = mockPrisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(ancSql.values).toEqual(['root-2', 'clan-2', 2]);

    await repo.isAncestor(' anc-1 ', ' desc-1 ');
    const isAncSql = mockPrisma.$queryRaw.mock.calls[2][0] as Prisma.Sql;
    expect(isAncSql.values).toEqual(['desc-1', 1000, 'anc-1', 'anc-1']);
  });

  it('isAncestor tự thân (ancestorId === descendantId) trả false mà không gọi DB', async () => {
    const mockPrisma = createMockPrisma();
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.isAncestor('same-id', 'same-id')).resolves.toBe(false);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('chuẩn hoá maxDepth: mặc định DEFAULT_TREE_DEPTH và kẹp trần tại MAX_TREE_DEPTH', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await repo.getDescendants('p1');
    const defaultSql = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(defaultSql.values).toContain(DEFAULT_TREE_DEPTH);

    await repo.getDescendants('p1', 1);
    const minSql = mockPrisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(minSql.values).toContain(1);

    await repo.getDescendants('p1', 99_999);
    const maxSql = mockPrisma.$queryRaw.mock.calls[2][0] as Prisma.Sql;
    expect(maxSql.values).toContain(MAX_TREE_DEPTH);
  });

  it('sinh câu SQL CTE đối xứng giữa getAncestors và getDescendants, giữ nút REMOVED (BR-13)', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await repo.getDescendants('root-1', 5, 'clan-1');
    await repo.getAncestors('root-1', 5, 'clan-1');
    const descQuery = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const ancQuery = mockPrisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;

    for (const query of [descQuery, ancQuery]) {
      expect(query.sql).toContain('WITH RECURSIVE');
      expect(query.sql).toContain(`'PARENT_CHILD'::"RelationType"`);
      expect(query.sql).toContain('r."active" = true');
      expect(query.sql).toContain('m."clanId" =');
      expect(query.sql).toContain('DISTINCT ON (id)');
      // BR-13: tuyệt đối không loại trừ nút REMOVED ở tầng CTE
      expect(query.sql).not.toContain('REMOVED');
      expect(query.values).toEqual(['root-1', 'clan-1', 5]);
    }

    // Kiểm tra hướng duyệt đối xứng
    expect(descQuery.sql).toContain('r."fromId" = d.id');
    expect(descQuery.sql).toContain('c."id" = r."toId"');
    expect(descQuery.sql).toContain('c."clanId" = d.clan_id');
    expect(descQuery.sql).toContain('ANY(d.path)');

    expect(ancQuery.sql).toContain('r."toId" = a.id');
    expect(ancQuery.sql).toContain('p."id" = r."fromId"');
    expect(ancQuery.sql).toContain('p."clanId" = a.clan_id');
    expect(ancQuery.sql).toContain('ANY(a.path)');
  });

  it('isAncestor dừng mở rộng nhánh khi chạm ancestorId và không loại trừ nút REMOVED', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([{ isAncestor: false }]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await repo.isAncestor('anc-1', 'desc-1');
    const query = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;

    expect(query.sql).toContain('WITH RECURSIVE');
    expect(query.sql).toContain('r."active" = true');
    expect(query.sql).toContain('p."clanId" = a.clan_id');
    expect(query.sql).toContain('NOT (a.id =');
    expect(query.sql).toContain('ANY(a.path)');
    expect(query.sql).not.toContain('REMOVED');
    expect(query.values).toEqual(['desc-1', 1000, 'anc-1', 'anc-1']);
  });

  it('isAncestor ưu tiên dùng transaction client (tx) khi được truyền từ BE-2', async () => {
    const mockPrisma = createMockPrisma();
    const mockTx = { $queryRaw: jest.fn().mockResolvedValue([{ isAncestor: true }]) };
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    const result = await repo.isAncestor(
      'anc-1',
      'desc-1',
      mockTx as unknown as Prisma.TransactionClient,
    );

    expect(result).toBe(true);
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('getConnectedProfileIds dùng Recursive CTE với UNION (không xét chiều, giữ nút REMOVED) và hỗ trợ tx', async () => {
    const mockPrisma = createMockPrisma();
    const mockTx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'root-1' }, { id: 'child-1' }]),
    };
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.getConnectedProfileIds('', 'root-1')).rejects.toThrow(
      'clanId không được để trống',
    );
    await expect(repo.getConnectedProfileIds('clan-1', '  ')).rejects.toThrow(
      'rootId không được để trống',
    );

    const connected = await repo.getConnectedProfileIds(
      ' clan-1 ',
      ' root-1 ',
      mockTx as unknown as Prisma.TransactionClient,
    );
    expect(connected).toEqual(new Set(['root-1', 'child-1']));
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);

    const query = mockTx.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain('WITH RECURSIVE connected AS');
    expect(query.sql).toMatch(/\bUNION\b/);
    expect(query.sql).not.toContain('UNION ALL');
    expect(query.sql).toContain(`'PARENT_CHILD'::"RelationType"`);
    expect(query.sql).toContain(`'SPOUSE'::"RelationType"`);
    expect(query.sql).toContain('r."active" = true');
    expect(query.sql).not.toContain('REMOVED');
    expect(query.values).toEqual(['root-1', 'clan-1', 'clan-1']);
  });

  it('countUnplacedProfiles dùng Recursive CTE + NOT EXISTS và giữ nút REMOVED làm cầu nối trong CTE (PR 3B)', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([{ count: 3 }]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.countUnplacedProfiles('', 'root-1')).rejects.toThrow(
      'clanId không được để trống',
    );
    const count = await repo.countUnplacedProfiles(' clan-1 ', ' root-1 ');
    expect(count).toBe(3);

    const query = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain('WITH RECURSIVE connected AS');
    expect(query.sql).toContain('NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")');
    expect(query.sql).toContain(`m."status" <> 'REMOVED'::"MemberStatus"`);
    // Chỉ lọc REMOVED ở SELECT ngoài, không lọc bên trong CTE connected
    const [ctePart] = query.sql.split('SELECT COUNT(*)::int AS count');
    expect(ctePart).not.toContain('REMOVED');
  });

  it('getPlacementSummary gom connectedProfiles, unconnectedCount (NOT EXISTS) và viewerConnected trong 1 CTE duy nhất (PR 3B)', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      { connectedProfiles: 5120, unconnectedCount: 7, viewerConnected: true },
    ]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.getPlacementSummary('', 'root-1', null)).rejects.toThrow(
      'clanId không được để trống',
    );
    await expect(repo.getPlacementSummary('clan-1', '  ', null)).rejects.toThrow(
      'rootId không được để trống',
    );
    await expect(repo.getPlacementSummary('clan-1', 'root-1', '   ')).rejects.toThrow(
      'viewerProfileId không được để trống',
    );

    const withViewer = await repo.getPlacementSummary(' clan-1 ', ' root-1 ', ' viewer-1 ');
    expect(withViewer).toEqual({
      connectedProfiles: 5120,
      unconnectedCount: 7,
      viewerConnected: true,
    });
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    const queryWithViewer = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(queryWithViewer.sql).toContain('WITH RECURSIVE connected AS');
    expect(queryWithViewer.sql).toContain('NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")');
    expect(queryWithViewer.sql).toContain('EXISTS (SELECT 1 FROM connected c WHERE c.id =');
    expect(queryWithViewer.sql).toContain(`m."status" <> 'REMOVED'::"MemberStatus"`);
    const [ctePart] = queryWithViewer.sql.split('AS "connectedProfiles"');
    expect(ctePart).not.toContain('REMOVED');
    expect(queryWithViewer.values).toEqual(['root-1', 'clan-1', 'clan-1', 'clan-1', 'viewer-1']);

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      { connectedProfiles: 10, unconnectedCount: 0, viewerConnected: false },
    ]);
    const withoutViewer = await repo.getPlacementSummary('clan-1', 'root-1', null);
    expect(withoutViewer).toEqual({
      connectedProfiles: 10,
      unconnectedCount: 0,
      viewerConnected: false,
    });
    const queryWithoutViewer = mockPrisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(queryWithoutViewer.sql).toContain('FALSE AS "viewerConnected"');
  });

  it('listUnplacedProfiles hỗ trợ lọc chi, cursor, limit + 1, validate limit và trả rỗng khi managedBranchIds = [] (PR 3B)', async () => {
    const mockPrisma = createMockPrisma();
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(
      repo.listUnplacedProfiles({
        clanId: 'clan-1',
        rootId: 'root-1',
        managedBranchIds: null,
        cursor: null,
        limit: 0,
      }),
    ).rejects.toThrow('limit phải là số nguyên dương (>= 1)');

    const emptyRes = await repo.listUnplacedProfiles({
      clanId: 'clan-1',
      rootId: 'root-1',
      managedBranchIds: [],
      cursor: null,
      limit: 20,
    });
    expect(emptyRes).toEqual([]);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();

    const cursorDate = new Date('2026-12-01T00:00:00.000Z');
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: 'p-1',
        fullName: 'Nguyễn Văn Lẻ',
        gender: 'MALE',
        generation: null,
        branchId: 'b-1',
        branchName: 'Chi Trưởng',
        hasAccount: 1,
      },
    ]);
    const rows = await repo.listUnplacedProfiles({
      clanId: 'clan-1',
      rootId: 'root-1',
      managedBranchIds: ['b-1'],
      cursor: { id: 'p-0', createdAt: cursorDate },
      limit: 5,
    });
    expect(rows).toEqual([
      {
        id: 'p-1',
        fullName: 'Nguyễn Văn Lẻ',
        gender: Gender.MALE,
        generation: null,
        branchId: 'b-1',
        branchName: 'Chi Trưởng',
        hasAccount: true,
      },
    ]);

    const query = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain('WITH RECURSIVE connected AS');
    expect(query.sql).toContain('NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")');
    expect(query.sql).toContain('ANY(');
    expect(query.sql).toContain('::text[])');
    expect(query.sql).toContain('m."createdAt" <');
    expect(query.sql).toContain(`::timestamptz AT TIME ZONE 'UTC'`);
    expect(query.sql).toContain('LIMIT');
    expect(query.values).toContain(cursorDate.toISOString());
    expect(query.values).toContain(6);
  });

  it('khử trùng lặp phòng thủ, ánh xạ đúng TreeMemberNode và che tên nút REMOVED thành Khuyết danh', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        id: 'n1',
        fullName: 'Nguyễn Văn A',
        gender: 'MALE',
        status: 'ALIVE',
        generation: 2,
        clanId: 'c1',
        branchId: 'b1',
        depth: 1,
      },
      {
        id: 'n1',
        fullName: 'Nguyễn Văn A',
        gender: 'MALE',
        status: 'ALIVE',
        generation: 2,
        clanId: 'c1',
        branchId: 'b1',
        depth: 2,
      },
      {
        id: 'n-removed',
        fullName: 'Tên Thật Đã Xoá Mềm',
        gender: 'MALE',
        status: 'REMOVED',
        generation: 1,
        clanId: 'c1',
        branchId: 'b1',
        depth: 2,
      },
    ]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    const nodes = await repo.getAncestors('n2', 4);
    expect(nodes).toEqual([
      {
        id: 'n1',
        fullName: 'Nguyễn Văn A',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 2,
        clanId: 'c1',
        branchId: 'b1',
        depth: 1,
      },
      {
        id: 'n-removed',
        fullName: ANONYMOUS_MEMBER_NAME,
        gender: Gender.MALE,
        status: MemberStatus.REMOVED,
        generation: 1,
        clanId: 'c1',
        branchId: 'b1',
        depth: 2,
      },
    ]);
  });

  it('getDescendantsForRoots trả mảng rỗng khi rootIds rỗng và chạy 1 truy vấn CTE với ANY(::text[]) khi có nhiều gốc', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const repo = new TreeRepository(mockPrisma as unknown as PrismaService);

    await expect(repo.getDescendantsForRoots([], 3, 'clan-1')).resolves.toEqual([]);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();

    await expect(repo.getDescendantsForRoots(['root-1', '  '], 3)).rejects.toThrow(
      'rootIds không được để trống',
    );

    await repo.getDescendantsForRoots(['  root-1 ', 'root-2', 'root-1'], 2, ' clan-1 ');
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    const query = mockPrisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain('WITH RECURSIVE');
    expect(query.sql).toContain('m."id" = ANY(');
    expect(query.sql).toContain('::text[]');
    expect(query.sql).toContain('NOT (id = ANY(');
    expect(query.values).toEqual([['root-1', 'root-2'], 'clan-1', 2, ['root-1', 'root-2']]);
  });
});

// ───────────────────────── POSTGRESQL INTEGRATION TESTS ─────────────────────────

/**
 * Integration test của TreeRepository trên PostgreSQL thật (Recursive CTE).
 *
 * Cùng convention với `genealogy.postgres.spec.ts`:
 *   - Chạy khi có `DATABASE_URL` (CI hoặc local Docker PostgreSQL 16).
 *   - Mỗi lần chạy tạo một schema cô lập, `prisma migrate deploy` rồi drop ở `afterAll`,
 *     hoàn toàn không ảnh hưởng dữ liệu dev trên schema `public`.
 *
 * Dữ liệu seed 4 thế hệ đối chiếu trực tiếp từ `apps/api/prisma/seed.ts`
 * (Dòng họ Nguyễn Tộc Đặng Giang — 20 hồ sơ: 12 huyết thống + 8 dâu/rể):
 *   Đời 1: p1Khang (Nguyễn Phúc Khang) ═ p1Mo (Trần Thị Mơ)
 *   Đời 2:
 *     - p2Thinh (Chi Trưởng) ═ p2Hoa
 *     - p2Loc   (Chi Thứ)    ═ p2Mai
 *     - p2Khai  (Chi Thứ)    ═ p2NgocHoa
 *   Đời 3:
 *     - con Thịnh + Hoa: p3An ═ p3Cuc | p3Binh ═ p3Lan | p3Minh ═ p3LanAnh
 *     - con Khải  + Ngọc Hoa: p3Bao ═ p3Ha
 *   Đời 4:
 *     - con An + Cúc: p4Dung, p4Hanh
 *     - con Minh + Lan Anh: p4Vy
 *     - con Bảo + Hà: p4Huy
 */

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('TreeRepository (PostgreSQL integration — B3-01, UC-16)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const isolatedSchema = `test_tree_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const cycleTrigger = 'trg_relationship_no_cycle';

  let isolatedPrisma: PrismaClient;
  let moduleRef: TestingModule;
  let repo: TreeRepository;

  let clanId: string;
  let branchTruongId: string;
  let branchThuId: string;
  let otherClanId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const isolatedUrl = buildIsolatedDatabaseUrl(process.env.DATABASE_URL!, isolatedSchema);
    const prismaCliPath = require.resolve('prisma/build/index.js', { paths: [apiRoot] });

    execFileSync(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: isolatedUrl },
      stdio: 'pipe',
    });

    isolatedPrisma = new PrismaClient({ datasources: { db: { url: isolatedUrl } } });
    await isolatedPrisma.$connect();

    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, TreeModule],
    })
      .overrideProvider(PrismaService)
      .useValue(isolatedPrisma)
      .compile();

    repo = moduleRef.get(TreeRepository);
    await seedFourGenerationClan();
  }, 120_000);

  afterAll(async () => {
    if (isolatedPrisma) {
      await isolatedPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
      await isolatedPrisma.$disconnect();
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  }, 30_000);

  // ───────────────────────── helpers ─────────────────────────

  async function createMember(
    key: string,
    fullName: string,
    gender: Gender,
    generation: number,
    branchId: string | null,
    status: MemberStatus = MemberStatus.ALIVE,
  ): Promise<string> {
    const created = await isolatedPrisma.memberProfile.create({
      data: { clanId, branchId, fullName, gender, generation, status },
    });
    ids[key] = created.id;
    return created.id;
  }

  async function seedFourGenerationClan(): Promise<void> {
    const clan = await isolatedPrisma.clan.create({
      data: {
        clanCode: `CLAN-NGUYEN-DG-${randomUUID().slice(0, 8)}`,
        name: 'Dòng họ Nguyễn Tộc Đặng Giang',
      },
    });
    clanId = clan.id;

    const branchTruong = await isolatedPrisma.branch.create({
      data: { clanId, name: 'Chi Trưởng' },
    });
    const branchThu = await isolatedPrisma.branch.create({
      data: { clanId, name: 'Chi Thứ' },
    });
    branchTruongId = branchTruong.id;
    branchThuId = branchThu.id;

    // Đời 1: Thủy tổ + chính thất
    const p1Khang = await createMember(
      'p1Khang',
      'Nguyễn Phúc Khang',
      Gender.MALE,
      1,
      null,
      MemberStatus.DECEASED,
    );
    const p1Mo = await createMember(
      'p1Mo',
      'Trần Thị Mơ',
      Gender.FEMALE,
      1,
      null,
      MemberStatus.DECEASED,
    );

    // Đời 2
    const p2Thinh = await createMember(
      'p2Thinh',
      'Nguyễn Phúc Thịnh',
      Gender.MALE,
      2,
      branchTruongId,
      MemberStatus.DECEASED,
    );
    const p2Hoa = await createMember(
      'p2Hoa',
      'Lê Thị Hoa',
      Gender.FEMALE,
      2,
      branchTruongId,
      MemberStatus.DECEASED,
    );
    const p2Loc = await createMember('p2Loc', 'Nguyễn Phúc Lộc', Gender.MALE, 2, branchThuId);
    const p2Mai = await createMember('p2Mai', 'Phạm Thị Mai', Gender.FEMALE, 2, branchThuId);
    const p2Khai = await createMember(
      'p2Khai',
      'Nguyễn Văn Khải',
      Gender.MALE,
      2,
      branchThuId,
      MemberStatus.DECEASED,
    );
    const p2NgocHoa = await createMember(
      'p2NgocHoa',
      'Trần Thị Ngọc Hoa',
      Gender.FEMALE,
      2,
      branchThuId,
      MemberStatus.DECEASED,
    );

    // Đời 3
    const p3An = await createMember('p3An', 'Nguyễn Văn An', Gender.MALE, 3, branchTruongId);
    const p3Cuc = await createMember('p3Cuc', 'Hoàng Thị Cúc', Gender.FEMALE, 3, branchTruongId);
    const p3Binh = await createMember('p3Binh', 'Nguyễn Văn Bình', Gender.MALE, 3, branchTruongId);
    const p3Lan = await createMember('p3Lan', 'Vũ Thị Lan', Gender.FEMALE, 3, branchTruongId);
    const p3Minh = await createMember('p3Minh', 'Nguyễn Ngọc Minh', Gender.MALE, 3, branchTruongId);
    const p3LanAnh = await createMember(
      'p3LanAnh',
      'Phạm Thị Lan Anh',
      Gender.FEMALE,
      3,
      branchTruongId,
    );
    const p3Bao = await createMember('p3Bao', 'Nguyễn Quốc Bảo', Gender.MALE, 3, branchThuId);
    const p3Ha = await createMember('p3Ha', 'Lê Thị Thu Hà', Gender.FEMALE, 3, branchThuId);

    // Đời 4
    const p4Dung = await createMember('p4Dung', 'Nguyễn Văn Dũng', Gender.MALE, 4, branchTruongId);
    const p4Hanh = await createMember(
      'p4Hanh',
      'Nguyễn Thị Hạnh',
      Gender.FEMALE,
      4,
      branchTruongId,
    );
    const p4Vy = await createMember('p4Vy', 'Nguyễn Thảo Vy', Gender.FEMALE, 4, branchTruongId);
    const p4Huy = await createMember('p4Huy', 'Nguyễn Gia Huy', Gender.MALE, 4, branchThuId);

    await isolatedPrisma.relationship.createMany({
      data: [
        // Hôn nhân Đời 1
        { type: RelationType.SPOUSE, fromId: p1Khang, toId: p1Mo },
        // Đời 1 -> Đời 2
        { type: RelationType.PARENT_CHILD, fromId: p1Khang, toId: p2Thinh },
        { type: RelationType.PARENT_CHILD, fromId: p1Mo, toId: p2Thinh },
        { type: RelationType.PARENT_CHILD, fromId: p1Khang, toId: p2Loc },
        { type: RelationType.PARENT_CHILD, fromId: p1Mo, toId: p2Loc },
        { type: RelationType.PARENT_CHILD, fromId: p1Khang, toId: p2Khai },
        { type: RelationType.PARENT_CHILD, fromId: p1Mo, toId: p2Khai },
        // Hôn nhân Đời 2
        { type: RelationType.SPOUSE, fromId: p2Thinh, toId: p2Hoa },
        { type: RelationType.SPOUSE, fromId: p2Loc, toId: p2Mai },
        { type: RelationType.SPOUSE, fromId: p2Khai, toId: p2NgocHoa },
        // Đời 2 -> Đời 3
        { type: RelationType.PARENT_CHILD, fromId: p2Thinh, toId: p3An },
        { type: RelationType.PARENT_CHILD, fromId: p2Hoa, toId: p3An },
        { type: RelationType.PARENT_CHILD, fromId: p2Thinh, toId: p3Binh },
        { type: RelationType.PARENT_CHILD, fromId: p2Hoa, toId: p3Binh },
        { type: RelationType.PARENT_CHILD, fromId: p2Thinh, toId: p3Minh },
        { type: RelationType.PARENT_CHILD, fromId: p2Hoa, toId: p3Minh },
        { type: RelationType.PARENT_CHILD, fromId: p2Khai, toId: p3Bao },
        { type: RelationType.PARENT_CHILD, fromId: p2NgocHoa, toId: p3Bao },
        // Hôn nhân Đời 3
        { type: RelationType.SPOUSE, fromId: p3An, toId: p3Cuc },
        { type: RelationType.SPOUSE, fromId: p3Binh, toId: p3Lan },
        { type: RelationType.SPOUSE, fromId: p3Minh, toId: p3LanAnh },
        { type: RelationType.SPOUSE, fromId: p3Bao, toId: p3Ha },
        // Đời 3 -> Đời 4
        { type: RelationType.PARENT_CHILD, fromId: p3An, toId: p4Dung },
        { type: RelationType.PARENT_CHILD, fromId: p3Cuc, toId: p4Dung },
        { type: RelationType.PARENT_CHILD, fromId: p3An, toId: p4Hanh },
        { type: RelationType.PARENT_CHILD, fromId: p3Cuc, toId: p4Hanh },
        { type: RelationType.PARENT_CHILD, fromId: p3Minh, toId: p4Vy },
        { type: RelationType.PARENT_CHILD, fromId: p3LanAnh, toId: p4Vy },
        { type: RelationType.PARENT_CHILD, fromId: p3Bao, toId: p4Huy },
        { type: RelationType.PARENT_CHILD, fromId: p3Ha, toId: p4Huy },
      ],
    });

    // Dòng họ thứ 2 để kiểm chứng cô lập clanId
    const otherClan = await isolatedPrisma.clan.create({
      data: { clanCode: `CLAN-OTHER-${randomUUID().slice(0, 8)}`, name: 'Dòng họ Khác' },
    });
    otherClanId = otherClan.id;
    const otherMember = await isolatedPrisma.memberProfile.create({
      data: { clanId: otherClanId, fullName: 'Người Họ Khác', gender: Gender.MALE, generation: 1 },
    });
    ids.other = otherMember.id;
  }

  /**
   * Chèn tạm một cạnh `PARENT_CHILD` bất thường (cạnh vòng hoặc chéo dòng họ)
   * bằng cách tắt trigger `trg_relationship_no_cycle`, rồi luôn xoá cạnh và bật lại trigger trong `finally`.
   */
  async function withRawParentChildEdge(
    fromId: string,
    toId: string,
    fn: () => Promise<void>,
  ): Promise<void> {
    await isolatedPrisma.$executeRawUnsafe(
      `ALTER TABLE "Relationship" DISABLE TRIGGER "${cycleTrigger}"`,
    );
    try {
      await isolatedPrisma.relationship.create({
        data: { type: RelationType.PARENT_CHILD, fromId, toId, active: true },
      });
      try {
        await fn();
      } finally {
        await isolatedPrisma.relationship
          .delete({
            where: { type_fromId_toId: { type: RelationType.PARENT_CHILD, fromId, toId } },
          })
          .catch(() => undefined);
      }
    } finally {
      await isolatedPrisma.$executeRawUnsafe(
        `ALTER TABLE "Relationship" ENABLE TRIGGER "${cycleTrigger}"`,
      );
    }
  }

  // ───────────────────────── DI binding ─────────────────────────

  it('bind TREE_ANCESTOR_CHECKER vào TreeRepository (BE-2 dùng CTE thật, không còn stub)', () => {
    const checker = moduleRef.get<TreeAncestorChecker>(TREE_ANCESTOR_CHECKER);
    expect(checker).toBe(repo);
  });

  // ───────────────────────── getDescendants ─────────────────────────

  describe('getDescendants', () => {
    it('trả đủ 11 hậu duệ qua 4 thế hệ từ Thủy tổ, đúng độ sâu, không gồm dâu/rể và nút gốc', async () => {
      const nodes = await repo.getDescendants(ids.p1Khang);

      expect(nodes).toHaveLength(11);
      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
      expect(nodes.map((n) => n.fullName)).toEqual(
        expect.arrayContaining([
          'Nguyễn Phúc Thịnh',
          'Nguyễn Phúc Lộc',
          'Nguyễn Văn Khải',
          'Nguyễn Văn An',
          'Nguyễn Văn Bình',
          'Nguyễn Ngọc Minh',
          'Nguyễn Quốc Bảo',
          'Nguyễn Văn Dũng',
          'Nguyễn Thị Hạnh',
          'Nguyễn Thảo Vy',
          'Nguyễn Gia Huy',
        ]),
      );
      // Không bao gồm nút gốc và các hồ sơ dâu/rể
      expect(nodes.map((n) => n.id)).not.toContain(ids.p1Khang);
      expect(nodes.map((n) => n.id)).not.toContain(ids.p1Mo);
      expect(nodes.map((n) => n.fullName)).not.toContain('Lê Thị Hoa');
      expect(nodes.map((n) => n.fullName)).not.toContain('Hoàng Thị Cúc');

      expect(nodes.every((n) => n.clanId === clanId)).toBe(true);
      expect(nodes.find((n) => n.id === ids.p2Thinh)).toMatchObject({
        branchId: branchTruongId,
        generation: 2,
        status: MemberStatus.DECEASED,
        depth: 1,
      });
      expect(nodes.find((n) => n.id === ids.p4Dung)).toMatchObject({
        branchId: branchTruongId,
        generation: 4,
        status: MemberStatus.ALIVE,
        depth: 3,
      });
    });

    it('tôn trọng giới hạn độ sâu maxDepth = 1 (3 con) và maxDepth = 2 (3 con + 4 cháu)', async () => {
      const depth1 = await repo.getDescendants(ids.p1Khang, 1);
      expect(depth1).toHaveLength(3);
      expect(depth1.map((n) => n.id).sort()).toEqual([ids.p2Thinh, ids.p2Loc, ids.p2Khai].sort());
      expect(depth1.every((n) => n.depth === 1)).toBe(true);

      const depth2 = await repo.getDescendants(ids.p1Khang, 2);
      expect(depth2).toHaveLength(7);
      expect(depth2.map((n) => n.depth)).toEqual([1, 1, 1, 2, 2, 2, 2]);
      expect(depth2.map((n) => n.id)).not.toContain(ids.p4Dung);
      expect(depth2.map((n) => n.id)).not.toContain(ids.p4Huy);
    });

    it('kẹp trần maxDepth quá lớn về MAX_TREE_DEPTH và ném BadRequestException khi maxDepth <= 0', async () => {
      const full = await repo.getDescendants(ids.p1Khang, 10_000);
      expect(full).toHaveLength(11);

      await expect(repo.getDescendants(ids.p1Khang, 0)).rejects.toThrow(BadRequestException);
      await expect(repo.getDescendants(ids.p1Khang, -3)).rejects.toThrow(BadRequestException);
    });

    it('lọc đúng clanId khi truyền tường minh và không rò rỉ dữ liệu khác dòng họ', async () => {
      const sameClan = await repo.getDescendants(ids.p1Khang, 10, clanId);
      expect(sameClan).toHaveLength(11);

      const wrongClan = await repo.getDescendants(ids.p1Khang, 10, otherClanId);
      expect(wrongClan).toEqual([]);

      // Giả lập cạnh lỗi chéo dòng họ trong DB: CTE vẫn phải chặn bằng c."clanId" = d.clan_id
      await withRawParentChildEdge(ids.p1Khang, ids.other, async () => {
        const nodes = await repo.getDescendants(ids.p1Khang, 10);
        expect(nodes.map((n) => n.id)).not.toContain(ids.other);
        expect(nodes).toHaveLength(11);
      });
    });

    it('bỏ qua quan hệ đã hết hiệu lực (active = false)', async () => {
      await isolatedPrisma.relationship.updateMany({
        where: { type: RelationType.PARENT_CHILD, fromId: ids.p2Thinh, toId: ids.p3An },
        data: { active: false },
      });
      try {
        const nodes = await repo.getDescendants(ids.p1Khang);
        // Đường từ Khang -> Thịnh -> An bị tắt, nên An, Dũng, Hạnh không còn xuất hiện qua Khang
        expect(nodes.map((n) => n.id)).not.toContain(ids.p3An);
        expect(nodes.map((n) => n.id)).not.toContain(ids.p4Dung);
        expect(nodes.map((n) => n.id)).not.toContain(ids.p4Hanh);
        expect(nodes).toHaveLength(8);
      } finally {
        await isolatedPrisma.relationship.updateMany({
          where: { type: RelationType.PARENT_CHILD, fromId: ids.p2Thinh, toId: ids.p3An },
          data: { active: true },
        });
      }
    });

    it('giữ nút xoá mềm (status = REMOVED) làm cầu nối Khuyết danh theo BR-13 để không làm mất con cháu còn sống', async () => {
      await isolatedPrisma.memberProfile.update({
        where: { id: ids.p3Bao },
        data: { status: MemberStatus.REMOVED },
      });
      try {
        const fromRoot = await repo.getDescendants(ids.p1Khang);
        expect(fromRoot).toHaveLength(11);
        expect(fromRoot.find((n) => n.id === ids.p3Bao)).toMatchObject({
          id: ids.p3Bao,
          fullName: ANONYMOUS_MEMBER_NAME,
          status: MemberStatus.REMOVED,
          depth: 2,
        });
        expect(fromRoot.find((n) => n.id === ids.p4Huy)).toMatchObject({
          id: ids.p4Huy,
          fullName: 'Nguyễn Gia Huy',
          status: MemberStatus.ALIVE,
          depth: 3,
        });

        const fromRemoved = await repo.getDescendants(ids.p3Bao);
        expect(fromRemoved).toHaveLength(1);
        expect(fromRemoved[0]).toMatchObject({
          id: ids.p4Huy,
          fullName: 'Nguyễn Gia Huy',
          status: MemberStatus.ALIVE,
          depth: 1,
        });
      } finally {
        await isolatedPrisma.memberProfile.update({
          where: { id: ids.p3Bao },
          data: { status: MemberStatus.ALIVE },
        });
      }
    });

    it('hồ sơ không tồn tại trả mảng rỗng', async () => {
      await expect(repo.getDescendants(randomUUID())).resolves.toEqual([]);
    });

    it('getDescendantsForRoots gộp hậu duệ của cặp vợ chồng gốc trong 1 truy vấn CTE và khử trùng lặp', async () => {
      const nodes = await repo.getDescendantsForRoots([ids.p1Khang, ids.p1Mo], 2, clanId);
      expect(nodes).toHaveLength(7);
      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 1, 2, 2, 2, 2]);
      expect(nodes.map((n) => n.id)).not.toContain(ids.p1Khang);
      expect(nodes.map((n) => n.id)).not.toContain(ids.p1Mo);
    });
  });

  // ───────────────────────── getAncestors ─────────────────────────

  describe('getAncestors', () => {
    it('trả đủ 6 tổ tiên qua 3 đời của Đời 4 (cả cha lẫn mẹ và dâu), không gồm chính hồ sơ', async () => {
      const nodes = await repo.getAncestors(ids.p4Dung);

      expect(nodes).toHaveLength(6);
      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 2, 2, 3, 3]);
      expect(nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([
          ids.p3An,
          ids.p3Cuc,
          ids.p2Thinh,
          ids.p2Hoa,
          ids.p1Khang,
          ids.p1Mo,
        ]),
      );
      expect(nodes.map((n) => n.id)).not.toContain(ids.p4Dung);
      expect(nodes.every((n) => n.clanId === clanId)).toBe(true);
    });

    it('tôn trọng maxDepth = 1 (cha/mẹ) và maxDepth = 2 (cha/mẹ + ông/bà)', async () => {
      const depth1 = await repo.getAncestors(ids.p4Dung, 1);
      expect(depth1).toHaveLength(2);
      expect(depth1.map((n) => n.id).sort()).toEqual([ids.p3An, ids.p3Cuc].sort());

      const depth2 = await repo.getAncestors(ids.p4Dung, 2);
      expect(depth2).toHaveLength(4);
      expect(depth2.map((n) => n.id).sort()).toEqual(
        [ids.p3An, ids.p3Cuc, ids.p2Thinh, ids.p2Hoa].sort(),
      );
    });

    it('lọc đúng clanId và bỏ qua quan hệ active = false', async () => {
      await expect(repo.getAncestors(ids.p4Dung, 10, otherClanId)).resolves.toEqual([]);

      await isolatedPrisma.relationship.updateMany({
        where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Cuc, toId: ids.p4Dung },
        data: { active: false },
      });
      try {
        const ancestors = await repo.getAncestors(ids.p4Dung, 1);
        expect(ancestors.map((n) => n.id)).toEqual([ids.p3An]);
      } finally {
        await isolatedPrisma.relationship.updateMany({
          where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Cuc, toId: ids.p4Dung },
          data: { active: true },
        });
      }
    });

    it('giữ nút xoá mềm (status = REMOVED) làm cầu nối Khuyết danh theo BR-13 khi duyệt ngược tổ tiên', async () => {
      await isolatedPrisma.memberProfile.update({
        where: { id: ids.p3Bao },
        data: { status: MemberStatus.REMOVED },
      });
      try {
        const ancestorsOfHuy = await repo.getAncestors(ids.p4Huy);
        expect(ancestorsOfHuy).toHaveLength(6);
        expect(ancestorsOfHuy.find((n) => n.id === ids.p3Bao)).toMatchObject({
          id: ids.p3Bao,
          fullName: ANONYMOUS_MEMBER_NAME,
          status: MemberStatus.REMOVED,
          depth: 1,
        });
        expect(ancestorsOfHuy.map((n) => n.id)).toEqual(
          expect.arrayContaining([
            ids.p3Bao,
            ids.p3Ha,
            ids.p2Khai,
            ids.p2NgocHoa,
            ids.p1Khang,
            ids.p1Mo,
          ]),
        );

        const ancestorsOfRemoved = await repo.getAncestors(ids.p3Bao);
        expect(ancestorsOfRemoved).toHaveLength(4);
        expect(ancestorsOfRemoved.map((n) => n.id)).toEqual(
          expect.arrayContaining([ids.p2Khai, ids.p2NgocHoa, ids.p1Khang, ids.p1Mo]),
        );
      } finally {
        await isolatedPrisma.memberProfile.update({
          where: { id: ids.p3Bao },
          data: { status: MemberStatus.ALIVE },
        });
      }
    });

    it('hồ sơ thủy tổ không có tổ tiên trả mảng rỗng', async () => {
      await expect(repo.getAncestors(ids.p1Khang)).resolves.toEqual([]);
    });
  });

  // ───────────────────────── isAncestor ─────────────────────────

  describe('isAncestor', () => {
    it('trả true với tổ tiên trực tiếp và gián tiếp (ông cố, bà cố, dâu đời trước)', async () => {
      await expect(repo.isAncestor(ids.p1Khang, ids.p4Dung)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.p1Mo, ids.p4Dung)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.p2Hoa, ids.p4Dung)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.p3Cuc, ids.p4Dung)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.p1Khang, ids.p4Huy)).resolves.toBe(true);
    });

    it('trả false khi đảo chiều, tự thân, anh chị em, vợ chồng hoặc nhánh khác', async () => {
      await expect(repo.isAncestor(ids.p4Dung, ids.p1Khang)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p1Khang, ids.p1Khang)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p3An, ids.p3Binh)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p4Dung, ids.p4Hanh)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p1Khang, ids.p1Mo)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p2Loc, ids.p4Dung)).resolves.toBe(false);
    });

    it('không vượt qua ranh giới dòng họ hoặc quan hệ active = false, nhưng vẫn xuyên qua nút REMOVED (BR-13 & trigger parity)', async () => {
      await expect(repo.isAncestor(ids.other, ids.p4Dung)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p1Khang, ids.other)).resolves.toBe(false);
      await expect(repo.isAncestor(randomUUID(), ids.p4Dung)).resolves.toBe(false);

      await isolatedPrisma.relationship.updateMany({
        where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Bao, toId: ids.p4Huy },
        data: { active: false },
      });
      await isolatedPrisma.relationship.updateMany({
        where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Ha, toId: ids.p4Huy },
        data: { active: false },
      });
      try {
        await expect(repo.isAncestor(ids.p1Khang, ids.p4Huy)).resolves.toBe(false);
      } finally {
        await isolatedPrisma.relationship.updateMany({
          where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Bao, toId: ids.p4Huy },
          data: { active: true },
        });
        await isolatedPrisma.relationship.updateMany({
          where: { type: RelationType.PARENT_CHILD, fromId: ids.p3Ha, toId: ids.p4Huy },
          data: { active: true },
        });
      }

      // BR-13: nút trung gian REMOVED vẫn giữ cầu nối huyết thống để khớp trigger fn_check_ancestor_cycle
      // và chặn hôn nhân trực hệ giữa p1Khang và p4Huy trong RelationshipService.
      await isolatedPrisma.memberProfile.update({
        where: { id: ids.p3Bao },
        data: { status: MemberStatus.REMOVED },
      });
      try {
        await expect(repo.isAncestor(ids.p3Bao, ids.p4Huy)).resolves.toBe(true);
        await expect(repo.isAncestor(ids.p1Khang, ids.p4Huy)).resolves.toBe(true);
        await expect(repo.isAncestor(ids.p1Khang, ids.p3Bao)).resolves.toBe(true);
      } finally {
        await isolatedPrisma.memberProfile.update({
          where: { id: ids.p3Bao },
          data: { status: MemberStatus.ALIVE },
        });
      }
    });

    it('đọc nhất quán các cạnh chưa commit bên trong Prisma transaction (tx)', async () => {
      const rollbackSentinel = new Error('ROLLBACK_TX_TEST');
      await expect(
        isolatedPrisma.$transaction(async (tx) => {
          const tempChild = await tx.memberProfile.create({
            data: {
              clanId,
              branchId: branchTruongId,
              fullName: 'Con Tạm Đời 5',
              gender: Gender.MALE,
              generation: 5,
            },
          });
          await tx.relationship.create({
            data: { type: RelationType.PARENT_CHILD, fromId: ids.p4Dung, toId: tempChild.id },
          });

          // Qua tx thấy ngay cạnh chưa commit; gọi qua prisma ngoài tx sẽ trả false
          await expect(repo.isAncestor(ids.p1Khang, tempChild.id, tx)).resolves.toBe(true);
          await expect(repo.isAncestor(ids.p1Khang, tempChild.id)).resolves.toBe(false);
          throw rollbackSentinel;
        }),
      ).rejects.toThrow(rollbackSentinel);
    });
  });

  // ───────────────────────── Chống vòng lặp & khử trùng lặp DAG ─────────────────────────

  describe('chống vòng lặp (path) và khử trùng lặp DAG', () => {
    it('dừng an toàn không lặp vô hạn khi tồn tại cạnh ngược Đời 4 -> Đời 1', async () => {
      await withRawParentChildEdge(ids.p4Dung, ids.p1Khang, async () => {
        const descendants = await repo.getDescendants(ids.p1Khang, 100);
        expect(descendants).toHaveLength(11);
        expect(Math.max(...descendants.map((n) => n.depth))).toBe(3);
        expect(new Set(descendants.map((n) => n.id)).size).toBe(11);

        const ancestors = await repo.getAncestors(ids.p4Dung, 100);
        expect(ancestors).toHaveLength(6);
        expect(new Set(ancestors.map((n) => n.id)).size).toBe(6);

        // Khi có cạnh ngược Dũng -> Khang, Dũng trở thành "tổ tiên" của Khang mà không treo đệ quy
        await expect(repo.isAncestor(ids.p4Dung, ids.p1Khang)).resolves.toBe(true);
      });
    });

    it('khử trùng lặp khi một hậu duệ có nhiều đường đi khác độ sâu (giữ depth nhỏ nhất)', async () => {
      // Tạo đường tắt trực tiếp Khang -> An (depth = 1) song song với Khang -> Thịnh -> An (depth = 2)
      await isolatedPrisma.relationship.create({
        data: {
          type: RelationType.PARENT_CHILD,
          fromId: ids.p1Khang,
          toId: ids.p3An,
          active: true,
        },
      });
      try {
        const descendants = await repo.getDescendants(ids.p1Khang, 10);
        const anNodes = descendants.filter((n) => n.id === ids.p3An);
        expect(anNodes).toHaveLength(1);
        expect(anNodes[0].depth).toBe(1);
        expect(new Set(descendants.map((n) => n.id)).size).toBe(11);
      } finally {
        await isolatedPrisma.relationship.delete({
          where: {
            type_fromId_toId: {
              type: RelationType.PARENT_CHILD,
              fromId: ids.p1Khang,
              toId: ids.p3An,
            },
          },
        });
      }
    });
  });
});
