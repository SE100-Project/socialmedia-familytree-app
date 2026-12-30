import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { ConflictException } from '@nestjs/common';
import {
  Gender,
  MemberStatus,
  PrismaClient,
  RelationshipEndReason,
  RelationType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PolicyService } from '../auth/policy.service';
import type { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from '../tree/tree.repository';
import { RelationshipService } from './relationship.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('Ghi nhận ly hôn trên PostgreSQL thật (ADR-0014)', () => {
  const schema = `test_divorce_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let prisma: PrismaClient;
  let treeRepo: TreeRepository;
  let relationshipService: RelationshipService;
  let clanId: string;
  let branchId: string;
  let actorId: string;
  let rootId: string;
  let spouseId: string;
  let childId: string;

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
    const prismaAsService = prisma as unknown as PrismaService;
    treeRepo = new TreeRepository(prismaAsService);
    const policy = new PolicyService();
    const audit = new AuditService(prismaAsService);
    relationshipService = new RelationshipService(
      prismaAsService,
      policy,
      audit,
      treeRepo,
      treeRepo,
    );

    const clan = await prisma.clan.create({
      data: { clanCode: 'DIVPG01', name: 'Họ kiểm thử ly hôn' },
    });
    clanId = clan.id;

    const branch = await prisma.branch.create({
      data: { clanId, name: 'Chi Trưởng' },
    });
    branchId = branch.id;

    const actor = await prisma.account.create({
      data: {
        accountCode: 'DIVACTOR1',
        phone: '0912222201',
        displayName: 'Trưởng họ kiểm thử',
        passwordHash: 'test-hash',
      },
    });
    actorId = actor.id;

    const root = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Nguyễn Văn Chồng',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 1,
      },
    });
    rootId = root.id;
    await prisma.clan.update({
      where: { id: clanId },
      data: { rootProfileId: rootId },
    });

    const spouse = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Trần Thị Vợ',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
        generation: 1,
      },
    });
    spouseId = spouse.id;

    const child = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Nguyễn Văn Con',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    childId = child.id;
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  }, 30_000);

  it('ba ràng buộc CHECK trên Relationship chặn đúng dữ liệu sai', async () => {
    const p1 = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Kiểm CHECK 1',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    const p2 = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Kiểm CHECK 2',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });

    // 1. chk_relationship_end_reason_spouse: PARENT_CHILD không được có endReason
    await expect(
      prisma.relationship.create({
        data: {
          type: RelationType.PARENT_CHILD,
          fromId: p1.id,
          toId: p2.id,
          endReason: RelationshipEndReason.DIVORCED,
          active: true,
        },
      }),
    ).rejects.toThrow(/chk_relationship_end_reason_spouse/);

    // 2. chk_relationship_end_date_reason: endDate không được có khi endReason = null
    await expect(
      prisma.relationship.create({
        data: {
          type: RelationType.SPOUSE,
          fromId: p1.id,
          toId: p2.id,
          endReason: null,
          endDate: new Date('2024-05-01T00:00:00.000Z'),
          active: true,
        },
      }),
    ).rejects.toThrow(/chk_relationship_end_date_reason/);

    // 3. chk_relationship_end_date_order: endDate không được trước startDate
    await expect(
      prisma.relationship.create({
        data: {
          type: RelationType.SPOUSE,
          fromId: p1.id,
          toId: p2.id,
          startDate: new Date('2024-06-01T00:00:00.000Z'),
          endReason: RelationshipEndReason.DIVORCED,
          endDate: new Date('2024-01-01T00:00:00.000Z'),
          active: true,
        },
      }),
    ).rejects.toThrow(/chk_relationship_end_date_order/);
  });

  it('ghi nhận ly hôn qua RelationshipService thật vẫn giữ người vợ/chồng cũ trong TreeRepository.getConnectedProfileIds và hỗ trợ khôi phục', async () => {
    const spouseRel = await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: rootId,
        toId: spouseId,
        startDate: new Date('2010-01-01T00:00:00.000Z'),
        active: true,
      },
    });
    await prisma.relationship.createMany({
      data: [
        { type: RelationType.PARENT_CHILD, fromId: rootId, toId: childId, active: true },
        { type: RelationType.PARENT_CHILD, fromId: spouseId, toId: childId, active: true },
      ],
    });

    const divorced = await prisma.$transaction((tx) =>
      relationshipService.applyRecordDivorceInTx(tx, {
        clanId,
        relationshipId: spouseRel.id,
        actorId,
        endDate: new Date('2024-05-01T00:00:00.000Z'),
      }),
    );

    expect(divorced.active).toBe(true);
    expect(divorced.endReason).toBe(RelationshipEndReason.DIVORCED);
    expect(divorced.endDate?.toISOString().slice(0, 10)).toBe('2024-05-01');

    const connected = await treeRepo.getConnectedProfileIds(clanId, rootId);
    expect(connected.has(rootId)).toBe(true);
    expect(connected.has(spouseId)).toBe(true);
    expect(connected.has(childId)).toBe(true);

    const restored = await prisma.$transaction((tx) =>
      relationshipService.applyRestoreMarriageInTx(tx, {
        clanId,
        relationshipId: spouseRel.id,
        actorId,
      }),
    );
    expect(restored.active).toBe(true);
    expect(restored.endReason).toBeNull();
    expect(restored.endDate).toBeNull();
  });

  it('hai lần ghi nhận ly hôn đồng thời chỉ một lần thành công, lần kia ném 409 ConflictException', async () => {
    const pA = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Đồng thời A',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    const pB = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Đồng thời B',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    const concRel = await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: pA.id,
        toId: pB.id,
        startDate: new Date('2018-01-01T00:00:00.000Z'),
        active: true,
      },
    });

    const settled = await Promise.allSettled([
      prisma.$transaction((tx) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: concRel.id,
          actorId,
          endDate: new Date('2024-06-01T00:00:00.000Z'),
        }),
      ),
      prisma.$transaction((tx) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: concRel.id,
          actorId,
          endDate: new Date('2024-06-02T00:00:00.000Z'),
        }),
      ),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const saved = await prisma.relationship.findUniqueOrThrow({ where: { id: concRel.id } });
    expect(saved.active).toBe(true);
    expect(saved.endReason).toBe(RelationshipEndReason.DIVORCED);

    const auditCount = await prisma.auditLog.count({
      where: { entityId: concRel.id, action: 'RECORD_DIVORCE' },
    });
    expect(auditCount).toBe(1);
  });

  it('hai lần khôi phục hôn nhân đồng thời chỉ một lần thành công, lần kia ném 409 ConflictException', async () => {
    const pA = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Khôi phục đồng thời A',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    const pB = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName: 'Khôi phục đồng thời B',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
        generation: 2,
      },
    });
    const concRel = await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: pA.id,
        toId: pB.id,
        startDate: new Date('2018-01-01T00:00:00.000Z'),
        active: true,
        endReason: RelationshipEndReason.DIVORCED,
        endDate: new Date('2024-06-01T00:00:00.000Z'),
      },
    });

    const settled = await Promise.allSettled([
      prisma.$transaction((tx) =>
        relationshipService.applyRestoreMarriageInTx(tx, {
          clanId,
          relationshipId: concRel.id,
          actorId,
        }),
      ),
      prisma.$transaction((tx) =>
        relationshipService.applyRestoreMarriageInTx(tx, {
          clanId,
          relationshipId: concRel.id,
          actorId,
        }),
      ),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const saved = await prisma.relationship.findUniqueOrThrow({ where: { id: concRel.id } });
    expect(saved.active).toBe(true);
    expect(saved.endReason).toBeNull();
    expect(saved.endDate).toBeNull();

    const auditCount = await prisma.auditLog.count({
      where: { entityId: concRel.id, action: 'RESTORE_MARRIAGE' },
    });
    expect(auditCount).toBe(1);
  });
});
