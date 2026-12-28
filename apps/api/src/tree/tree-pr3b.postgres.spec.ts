import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { Gender, MemberStatus, PostEmbedType, Prisma, PrismaClient, RelationType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from './tree.repository';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('PR 3B trên PostgreSQL thật (TreeRepository & Post share partial index)', () => {
  const schema = `test_tree_pr3b_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let prisma: PrismaClient;
  let repo: TreeRepository;
  let clanId: string;
  let branchId: string;
  let rootId: string;
  let removedBridgeId: string;
  let connectedViaBridgeId: string;
  let authorId: string;
  const unplacedRecords: Array<{ id: string; createdAt: Date }> = [];
  let targetPostId: string;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('schema', schema);
    const apiRoot = path.resolve(__dirname, '../..');
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js', { paths: [apiRoot] }), 'migrate', 'deploy'],
      { cwd: apiRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' },
    );

    prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    repo = new TreeRepository(prisma as unknown as PrismaService);

    const clan = await prisma.clan.create({
      data: { clanCode: 'PR3B', name: 'Họ kiểm thử PR 3B' },
    });
    clanId = clan.id;

    const branch = await prisma.branch.create({
      data: { clanId, name: 'Chi Trưởng' },
    });
    branchId = branch.id;

    const root = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Cụ Tổ',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
        generation: 1,
      },
    });
    rootId = root.id;
    await prisma.clan.update({
      where: { id: clanId },
      data: { rootProfileId: rootId },
    });

    const bridge = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Nút cầu nối đã xóa mềm',
        gender: Gender.MALE,
        status: MemberStatus.REMOVED,
        generation: 2,
      },
    });
    removedBridgeId = bridge.id;

    const child = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Con nối qua nút REMOVED',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
        generation: 3,
      },
    });
    connectedViaBridgeId = child.id;

    await prisma.relationship.createMany({
      data: [
        { type: RelationType.PARENT_CHILD, fromId: rootId, toId: removedBridgeId, active: true },
        {
          type: RelationType.PARENT_CHILD,
          fromId: removedBridgeId,
          toId: connectedViaBridgeId,
          active: true,
        },
      ],
    });

    // 1 hồ sơ REMOVED rời (không được tính vào unconnectedCount)
    await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Hồ sơ rời đã xóa mềm',
        gender: Gender.MALE,
        status: MemberStatus.REMOVED,
        generation: 2,
      },
    });

    // 6 hồ sơ chờ xếp vị trí với khoảng thời gian < 7 giờ (nhạy cảm với lệch múi giờ Asia/Ho_Chi_Minh)
    // và 2 hồ sơ trùng createdAt để kiểm chứng tie-breaker theo id.
    const baseMs = Date.UTC(2026, 11, 20, 10, 0, 0);
    const timestamps = [
      baseMs + 5 * 60_000,
      baseMs + 4 * 60_000,
      baseMs + 3 * 60_000,
      baseMs + 3 * 60_000,
      baseMs + 2 * 60_000,
      baseMs + 1 * 60_000,
    ];
    for (let i = 0; i < timestamps.length; i += 1) {
      const createdAt = new Date(timestamps[i]);
      const created = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId,
          fullName: `Hồ sơ chờ ${i + 1}`,
          gender: i % 2 === 0 ? Gender.MALE : Gender.FEMALE,
          status: MemberStatus.ALIVE,
          createdAt,
        },
      });
      unplacedRecords.push({ id: created.id, createdAt });
    }

    const author = await prisma.account.create({
      data: {
        accountCode: 'PR3BAUTH1',
        phone: '0911111101',
        displayName: 'Tác giả thử nghiệm',
        passwordHash: 'test-hash',
      },
    });
    authorId = author.id;

    const targetPost = await prisma.post.create({
      data: {
        clanId,
        branchId: null,
        authorId,
        category: 'Kỷ niệm gia đình',
        content: 'Bài viết gốc',
      },
    });
    targetPostId = targetPost.id;

    await prisma.post.create({
      data: {
        clanId,
        branchId: null,
        authorId,
        category: 'Kỷ niệm gia đình',
        content: 'Bài chia sẻ',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetPostId },
      },
    });
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  }, 30_000);

  it('listUnplacedProfiles phân trang cursor chính xác khi phiên PostgreSQL đặt múi giờ Asia/Ho_Chi_Minh', async () => {
    const expectedIds = [...unplacedRecords]
      .sort((a, b) => {
        const diff = b.createdAt.getTime() - a.createdAt.getTime();
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
      .map((r) => r.id);
    const createdAtById = new Map(unplacedRecords.map((r) => [r.id, r.createdAt]));

    const collectedIds = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'`);

      const all: string[] = [];
      let cursor: { id: string; createdAt: Date } | null = null;
      const limit = 2;

      for (let page = 0; page < 10; page += 1) {
        const rows = await repo.listUnplacedProfiles(
          {
            clanId,
            rootId,
            managedBranchIds: null,
            cursor,
            limit,
          },
          tx,
        );
        const pageRows = rows.slice(0, limit);
        for (const row of pageRows) {
          all.push(row.id);
        }
        if (rows.length <= limit) {
          break;
        }
        const last = pageRows[pageRows.length - 1];
        cursor = { id: last.id, createdAt: createdAtById.get(last.id)! };
      }

      return all;
    });

    expect(new Set(collectedIds).size).toBe(expectedIds.length);
    expect(collectedIds).toEqual(expectedIds);
  });

  it('getPlacementSummary trả đúng connectedProfiles, unconnectedCount và viewerConnected (giữ nút REMOVED làm cầu nối)', async () => {
    const summaryPlaced = await repo.getPlacementSummary(clanId, rootId, connectedViaBridgeId);
    expect(summaryPlaced).toEqual({
      connectedProfiles: 3, // root + removedBridge + connectedViaBridge
      unconnectedCount: unplacedRecords.length, // loại trừ hồ sơ REMOVED rời
      viewerConnected: true,
    });

    const summaryWaiting = await repo.getPlacementSummary(clanId, rootId, unplacedRecords[0].id);
    expect(summaryWaiting).toEqual({
      connectedProfiles: 3,
      unconnectedCount: unplacedRecords.length,
      viewerConnected: false,
    });

    const summaryNoViewer = await repo.getPlacementSummary(clanId, rootId, null);
    expect(summaryNoViewer.viewerConnected).toBe(false);
  });

  it('truy vấn đếm bài chia sẻ dùng đúng partial expression index Post_clanId_share_targetPostId_published_idx', async () => {
    const ids = [targetPostId];

    const [aggregatePlanText, notifyPlanText] = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL enable_seqscan = off`);

      const aggregateExplain = await tx.$queryRaw<Array<{ 'QUERY PLAN': unknown }>>(Prisma.sql`
        EXPLAIN (FORMAT JSON)
        SELECT
          ("embedPayload"->>'targetPostId') AS "targetPostId",
          COUNT(*)::int AS "count"
        FROM "Post"
        WHERE "clanId" = ${clanId}
          AND "status" = 'PUBLISHED'::"ContentStatus"
          AND "embedType" = 'SHARE'::"PostEmbedType"
          AND ("embedPayload"->>'targetPostId') = ANY(${ids}::text[])
        GROUP BY ("embedPayload"->>'targetPostId')
      `);

      const notifyExplain = await tx.$queryRaw<Array<{ 'QUERY PLAN': unknown }>>(Prisma.sql`
        EXPLAIN (FORMAT JSON)
        SELECT COUNT(DISTINCT "authorId")::int AS "count"
        FROM "Post"
        WHERE "clanId" = ${clanId}
          AND "status" = 'PUBLISHED'::"ContentStatus"
          AND "embedType" = 'SHARE'::"PostEmbedType"
          AND ("embedPayload"->>'targetPostId') = ${targetPostId}
          AND "authorId" <> ${authorId}
      `);

      return [
        JSON.stringify(aggregateExplain[0]?.['QUERY PLAN']),
        JSON.stringify(notifyExplain[0]?.['QUERY PLAN']),
      ];
    });

    expect(aggregatePlanText).toContain('Post_clanId_share_targetPostId_published_idx');
    expect(notifyPlanText).toContain('Post_clanId_share_targetPostId_published_idx');
  });
});
