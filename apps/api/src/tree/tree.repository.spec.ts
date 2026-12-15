import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { Gender, PrismaClient } from '@prisma/client';
import { TREE_ANCESTOR_CHECKER } from '../genealogy/tree-ancestor.port';
import type { TreeAncestorChecker } from '../genealogy/tree-ancestor.port';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { TreeModule } from './tree.module';
import { TreeRepository } from './tree.repository';

/**
 * Integration test của TreeRepository trên PostgreSQL thật (recursive CTE).
 *
 * Cùng convention với genealogy.postgres.spec.ts:
 *   - Chỉ chạy khi có DATABASE_URL (CI set sẵn; local chạy `pnpm db:up` rồi export
 *     DATABASE_URL hoặc dùng biến trong apps/api/.env).
 *   - Mỗi lần chạy tạo một schema riêng, `prisma migrate deploy` rồi drop ở afterAll,
 *     nên không đụng dữ liệu của schema public.
 *
 * Cây dùng trong test (4 thế hệ):
 *   G1: p1 (ông) ═ p2 (bà)
 *   G2: c1 (con trai) ═ s1 (dâu)   |   c2 (con gái) ═ s2 (rể)
 *   G3: g1 (cháu) ═ s3 (dâu)       |   g2 (cháu gái)   |   g3 (cháu, con của c2)
 *   G4: gg1 (chắt, con của g1 + s3)
 *
 * Dâu/rể (s1, s2, s3) không có cha/mẹ trong dòng họ nên không nằm trong kết quả
 * hậu duệ, nhưng vẫn là tổ tiên của các đời sau.
 */

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('TreeRepository (UC-16, recursive CTE)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const isolatedSchema = `test_tree_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const cycleTrigger = 'trg_relationship_no_cycle';

  let isolatedPrisma: PrismaClient;
  let moduleRef: TestingModule;
  let repo: TreeRepository;

  let clanId: string;
  let branchId: string;
  let otherClanId: string;
  /** id hồ sơ theo khoá gợi nhớ: p1, p2, c1, ... */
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
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'tree-test-secret-key-1234567890' })],
        }),
        PrismaModule,
        TreeModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(isolatedPrisma)
      .compile();

    repo = moduleRef.get(TreeRepository);
    await seedFamily();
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
  ): Promise<string> {
    const created = await isolatedPrisma.memberProfile.create({
      data: { clanId, branchId, fullName, gender, generation },
    });
    ids[key] = created.id;
    return created.id;
  }

  async function linkParentChild(parentId: string, childId: string): Promise<void> {
    await isolatedPrisma.relationship.create({
      data: { type: 'PARENT_CHILD', fromId: parentId, toId: childId },
    });
  }

  async function linkSpouse(a: string, b: string): Promise<void> {
    await isolatedPrisma.relationship.create({ data: { type: 'SPOUSE', fromId: a, toId: b } });
  }

  async function seedFamily(): Promise<void> {
    const clan = await isolatedPrisma.clan.create({
      data: { clanCode: `TEST-UC16-${randomUUID().slice(0, 8)}`, name: 'Họ Test UC-16' },
    });
    clanId = clan.id;
    const branch = await isolatedPrisma.branch.create({ data: { clanId, name: 'Chi test' } });
    branchId = branch.id;

    const p1 = await createMember('p1', 'Nguyễn Văn Tổ', Gender.MALE, 1);
    const p2 = await createMember('p2', 'Nguyễn Thị Tổ', Gender.FEMALE, 1);
    await linkSpouse(p1, p2);

    const c1 = await createMember('c1', 'Nguyễn Văn Con', Gender.MALE, 2);
    const c2 = await createMember('c2', 'Nguyễn Thị Con', Gender.FEMALE, 2);
    await linkParentChild(p1, c1);
    await linkParentChild(p2, c1);
    await linkParentChild(p1, c2);
    await linkParentChild(p2, c2);

    const s1 = await createMember('s1', 'Trần Thị Dâu', Gender.FEMALE, 2);
    const s2 = await createMember('s2', 'Lê Văn Rể', Gender.MALE, 2);
    await linkSpouse(c1, s1);
    await linkSpouse(c2, s2);

    const g1 = await createMember('g1', 'Nguyễn Văn Cháu', Gender.MALE, 3);
    const g2 = await createMember('g2', 'Nguyễn Thị Cháu', Gender.FEMALE, 3);
    const g3 = await createMember('g3', 'Nguyễn Văn Cháu Ba', Gender.MALE, 3);
    await linkParentChild(c1, g1);
    await linkParentChild(s1, g1);
    await linkParentChild(c1, g2);
    await linkParentChild(s1, g2);
    await linkParentChild(c2, g3);
    await linkParentChild(s2, g3);

    const s3 = await createMember('s3', 'Phạm Thị Dâu', Gender.FEMALE, 3);
    await linkSpouse(g1, s3);

    const gg1 = await createMember('gg1', 'Nguyễn Thị Chắt', Gender.FEMALE, 4);
    await linkParentChild(g1, gg1);
    await linkParentChild(s3, gg1);

    // Dòng họ khác để kiểm tra lọc clanId.
    const otherClan = await isolatedPrisma.clan.create({
      data: { clanCode: `TEST-UC16-OTHER-${randomUUID().slice(0, 8)}`, name: 'Họ Khác' },
    });
    otherClanId = otherClan.id;
    const otherMember = await isolatedPrisma.memberProfile.create({
      data: { clanId: otherClanId, fullName: 'Người Họ Khác', gender: Gender.MALE },
    });
    ids.other = otherMember.id;
  }

  /**
   * Chèn tạm một cạnh ngược (chắt -> tổ tiên) để mô phỏng dữ liệu có vòng.
   * DB có trigger chặn vòng khi ghi nên phải tắt trigger; luôn bật lại và xoá cạnh
   * trong finally, kể cả khi assertion bên trong throw.
   */
  async function withCycleEdge(fn: () => Promise<void>): Promise<void> {
    await isolatedPrisma.$executeRawUnsafe(
      `ALTER TABLE "Relationship" DISABLE TRIGGER "${cycleTrigger}"`,
    );
    try {
      await linkParentChild(ids.gg1, ids.p1);
      try {
        await fn();
      } finally {
        await isolatedPrisma.relationship
          .delete({
            where: {
              type_fromId_toId: { type: 'PARENT_CHILD', fromId: ids.gg1, toId: ids.p1 },
            },
          })
          .catch(() => undefined);
      }
    } finally {
      await isolatedPrisma.$executeRawUnsafe(
        `ALTER TABLE "Relationship" ENABLE TRIGGER "${cycleTrigger}"`,
      );
    }
  }

  // ───────────────────────── tests ─────────────────────────

  it('bind TREE_ANCESTOR_CHECKER vào TreeRepository (BE-2 dùng thật, không còn stub)', () => {
    const checker = moduleRef.get<TreeAncestorChecker>(TREE_ANCESTOR_CHECKER);
    expect(checker).toBe(repo);
  });

  describe('getDescendants', () => {
    it('trả đủ 4 thế hệ hậu duệ, đúng độ sâu, không gồm dâu/rể', async () => {
      const nodes = await repo.getDescendants(ids.p1);

      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 2, 2, 2, 3]);
      expect(nodes.map((n) => n.fullName)).toEqual(
        expect.arrayContaining([
          'Nguyễn Văn Con',
          'Nguyễn Thị Con',
          'Nguyễn Văn Cháu',
          'Nguyễn Thị Cháu',
          'Nguyễn Văn Cháu Ba',
          'Nguyễn Thị Chắt',
        ]),
      );
      expect(nodes).toHaveLength(6);
      // Dâu/rể không có cha mẹ trong dòng họ nên không phải hậu duệ.
      expect(nodes.map((n) => n.fullName)).not.toContain('Trần Thị Dâu');
      expect(nodes.every((n) => n.clanId === clanId)).toBe(true);
      expect(nodes.find((n) => n.id === ids.c1)).toMatchObject({ generation: 2, depth: 1 });
    });

    it('tôn trọng giới hạn độ sâu maxDepth = 2 (con + cháu)', async () => {
      const nodes = await repo.getDescendants(ids.p1, 2);

      expect(nodes).toHaveLength(5);
      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 2, 2, 2]);
      expect(nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([ids.c1, ids.c2, ids.g1, ids.g2, ids.g3]),
      );
      expect(nodes.map((n) => n.id)).not.toContain(ids.gg1);
    });

    it('maxDepth = 1 chỉ trả con trực tiếp', async () => {
      const nodes = await repo.getDescendants(ids.p1, 1);

      expect(nodes).toHaveLength(2);
      expect(nodes.map((n) => n.id).sort()).toEqual([ids.c1, ids.c2].sort());
      expect(nodes.every((n) => n.depth === 1)).toBe(true);
    });

    it('kẹp maxDepth quá lớn về MAX_TREE_DEPTH (luôn có giới hạn)', async () => {
      const nodes = await repo.getDescendants(ids.p1, 10_000);

      expect(nodes).toHaveLength(6);
    });

    it('hồ sơ không tồn tại trả mảng rỗng', async () => {
      await expect(repo.getDescendants(randomUUID())).resolves.toEqual([]);
    });
  });

  describe('getAncestors', () => {
    it('trả đủ tổ tiên 3 đời (cả cha và mẹ), không gồm chính hồ sơ', async () => {
      const nodes = await repo.getAncestors(ids.gg1);

      expect(nodes).toHaveLength(6);
      expect(nodes.map((n) => n.depth)).toEqual([1, 1, 2, 2, 3, 3]);
      expect(nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([ids.g1, ids.s3, ids.c1, ids.s1, ids.p1, ids.p2]),
      );
      expect(nodes.map((n) => n.id)).not.toContain(ids.gg1);
    });

    it('tôn trọng maxDepth: chỉ lấy 2 đời gần nhất', async () => {
      const nodes = await repo.getAncestors(ids.gg1, 2);

      expect(nodes).toHaveLength(4);
      expect(nodes.map((n) => n.id).sort()).toEqual([ids.g1, ids.s3, ids.c1, ids.s1].sort());
    });

    it('maxDepth = 1 chỉ trả cha/mẹ trực tiếp', async () => {
      const nodes = await repo.getAncestors(ids.gg1, 1);

      expect(nodes).toHaveLength(2);
      expect(nodes.map((n) => n.id).sort()).toEqual([ids.g1, ids.s3].sort());
    });

    it('hồ sơ gốc không có tổ tiên trả mảng rỗng', async () => {
      await expect(repo.getAncestors(ids.p1)).resolves.toEqual([]);
    });
  });

  describe('isAncestor', () => {
    it('đúng với ông cố và bà cố', async () => {
      await expect(repo.isAncestor(ids.p1, ids.gg1)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.p2, ids.gg1)).resolves.toBe(true);
    });

    it('sai khi đảo chiều hoặc cùng một hồ sơ', async () => {
      await expect(repo.isAncestor(ids.gg1, ids.p1)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p1, ids.p1)).resolves.toBe(false);
    });

    it('anh/chị/em ruột không phải tổ tiên của nhau', async () => {
      await expect(repo.isAncestor(ids.c1, ids.c2)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.g1, ids.g2)).resolves.toBe(false);
    });

    it('dâu/rể vẫn là tổ tiên của con cháu mình', async () => {
      await expect(repo.isAncestor(ids.s1, ids.gg1)).resolves.toBe(true);
      await expect(repo.isAncestor(ids.s3, ids.gg1)).resolves.toBe(true);
    });

    it('không vượt qua ranh giới dòng họ', async () => {
      await expect(repo.isAncestor(ids.other, ids.gg1)).resolves.toBe(false);
      await expect(repo.isAncestor(ids.p1, ids.other)).resolves.toBe(false);
    });

    it('hồ sơ không tồn tại trả false', async () => {
      await expect(repo.isAncestor(randomUUID(), ids.gg1)).resolves.toBe(false);
    });
  });

  describe('validate đầu vào', () => {
    it('từ chối profileId rỗng', async () => {
      await expect(repo.getDescendants('  ')).rejects.toThrow('profileId không được để trống');
      await expect(repo.getAncestors('')).rejects.toThrow('profileId không được để trống');
    });

    it('từ chối maxDepth không phải số nguyên', async () => {
      await expect(repo.getDescendants(ids.p1, 1.5)).rejects.toThrow('maxDepth phải là số nguyên');
    });
  });

  describe('chống vòng lặp (path) và dữ liệu xấu', () => {
    it('vẫn dừng đúng khi tồn tại cạnh ngược chắt -> tổ tiên', async () => {
      await withCycleEdge(async () => {
        const descendants = await repo.getDescendants(ids.p1, 100);
        expect(descendants).toHaveLength(6);
        expect(Math.max(...descendants.map((n) => n.depth))).toBe(3);
        expect(new Set(descendants.map((n) => n.id)).size).toBe(6);

        const ancestors = await repo.getAncestors(ids.gg1, 100);
        expect(ancestors).toHaveLength(6);
        expect(new Set(ancestors.map((n) => n.id)).size).toBe(6);

        // Sau khi thêm cạnh ngược, chắt trở thành "tổ tiên" của tổ tiên.
        await expect(repo.isAncestor(ids.gg1, ids.p1)).resolves.toBe(true);
      });
    });
  });
});
