import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberStatus,
  PrismaClient,
  ProfileRequestType,
  RelationType,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from '../tree/tree.repository';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import {
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventBus,
  MemberDeceasedEvent,
} from './death-record.events';
import { GenealogyModule } from './genealogy.module';
import { ProfileUpdateRequestService } from './profile-update-request.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';
import { TREE_ANCESTOR_CHECKER, TreeAncestorChecker } from './tree-ancestor.port';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('Genealogy PostgreSQL Concurrency & Persistence Integration (CI Postgres 16)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const isolatedSchema = `test_genealogy_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

  let isolatedPrisma: PrismaClient;
  let moduleRef: TestingModule;
  let clanService: ClanService;
  let branchService: BranchService;
  let profileService: ProfileService;
  let relationshipService: RelationshipService;
  let updateRequestService: ProfileUpdateRequestService;
  let ancestorChecker: TreeAncestorChecker;
  let domainEvents: GenealogyDomainEventBus;

  beforeAll(async () => {
    const baseUrl = process.env.DATABASE_URL!;
    const isolatedUrl = buildIsolatedDatabaseUrl(baseUrl, isolatedSchema);
    const prismaCliPath = require.resolve('prisma/build/index.js', { paths: [apiRoot] });

    execFileSync(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: isolatedUrl },
      stdio: 'pipe',
    });

    isolatedPrisma = new PrismaClient({
      datasources: { db: { url: isolatedUrl } },
    });
    await isolatedPrisma.$connect();

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'pg-test-secret-key-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        GenealogyModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(isolatedPrisma)
      .compile();

    clanService = moduleRef.get(ClanService);
    branchService = moduleRef.get(BranchService);
    profileService = moduleRef.get(ProfileService);
    relationshipService = moduleRef.get(RelationshipService);
    updateRequestService = moduleRef.get(ProfileUpdateRequestService);
    ancestorChecker = moduleRef.get<TreeAncestorChecker>(TREE_ANCESTOR_CHECKER);
    domainEvents = moduleRef.get(GenealogyDomainEventBus);
  }, 60_000);

  afterAll(async () => {
    if (isolatedPrisma) {
      await isolatedPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
      await isolatedPrisma.$disconnect();
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  async function createTestAccount(suffix: string) {
    const phoneDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    return isolatedPrisma.account.create({
      data: {
        accountCode: `PG${suffix.slice(0, 6).toUpperCase()}`,
        phone: `09${phoneDigits}`,
        email: `pg_${suffix}_${randomUUID().slice(0, 6)}@giapha.local`,
        passwordHash: 'hash',
        status: AccountStatus.ACTIVE,
      },
    });
  }

  it('serializes concurrent createClan calls and enforces case-insensitive branch uniqueness on PostgreSQL', async () => {
    const founder1 = await createTestAccount('fnd001');
    const founder2 = await createTestAccount('fnd002');

    const user1: AuthUser = {
      id: founder1.id,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    const user2: AuthUser = {
      id: founder2.id,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };

    const clanResults = await Promise.allSettled([
      clanService.createClan(user1, {
        name: 'Dòng họ Postgres Một',
        clanCode: 'CLAN-PG-1',
        ancestor: { fullName: 'Cụ Tổ PG', gender: Gender.MALE },
        creator: { fullName: 'Trưởng Họ 1', gender: Gender.MALE, generation: 3 },
      }),
      clanService.createClan(user2, {
        name: 'Dòng họ Postgres Hai',
        clanCode: 'CLAN-PG-2',
        ancestor: { fullName: 'Cụ Tổ PG 2', gender: Gender.MALE },
        creator: { fullName: 'Trưởng Họ 2', gender: Gender.MALE, generation: 3 },
      }),
    ]);

    const fulfilledClans = clanResults.filter((r) => r.status === 'fulfilled');
    const rejectedClans = clanResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(fulfilledClans).toHaveLength(1);
    expect(rejectedClans).toHaveLength(1);
    expect(rejectedClans[0].reason).toBeInstanceOf(ConflictException);
    expect(await isolatedPrisma.clan.count()).toBe(1);

    const init = (
      fulfilledClans[0] as PromiseFulfilledResult<Awaited<ReturnType<ClanService['createClan']>>>
    ).value;
    const winnerAccountId = init.creatorProfile.accountId!;
    const clanHead: AuthUser = {
      id: winnerAccountId,
      profileId: init.creatorProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: init.creatorProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null }],
    };

    const branchResults = await Promise.allSettled([
      branchService.createBranch(clanHead, { name: 'Chi Ba' }),
      branchService.createBranch(clanHead, { name: 'chi ba' }),
    ]);

    const fulfilledBranches = branchResults.filter((r) => r.status === 'fulfilled');
    const rejectedBranches = branchResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(fulfilledBranches).toHaveLength(1);
    expect(rejectedBranches).toHaveLength(1);
    expect(rejectedBranches[0].reason).toBeInstanceOf(ConflictException);
    expect(await isolatedPrisma.branch.count({ where: { clanId: init.clan.id } })).toBe(1);
  });

  it('hydrates link-only Branch Heads, locks link-only DECEASED accounts with audit, ranks >10 duplicates, and protects relationship lifecycle on PostgreSQL', async () => {
    const clan = await isolatedPrisma.clan.findFirstOrThrow();
    const headRole = await isolatedPrisma.roleAssignment.findFirstOrThrow({
      where: { clanId: clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    const headProfile = await isolatedPrisma.memberProfile.findFirstOrThrow({
      where: { clanId: clan.id, accountId: headRole.accountId },
    });
    const clanHead: AuthUser = {
      id: headRole.accountId,
      profileId: headProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    const branch = await branchService.createBranch(clanHead, { name: 'Chi Tư' });

    // 1. Link-only AccountProfileLink Branch Head hydration & DECEASED lock
    const bhAccount = await createTestAccount('bh0001');
    const linkOnlyBhProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Trưởng Chi Tư Link Only',
      gender: Gender.MALE,
      generation: 3,
    });
    await isolatedPrisma.accountProfileLink.create({
      data: {
        accountId: bhAccount.id,
        clanId: clan.id,
        profileId: linkOnlyBhProfile.id,
      },
    });

    await branchService.updateBranch(clanHead, branch.id, {
      branchHeadProfileId: linkOnlyBhProfile.id,
    });

    const listedBranches = await branchService.listBranches(clanHead, { search: 'Chi Tư' });
    expect(listedBranches.items).toHaveLength(1);
    expect(listedBranches.items[0].branchHead).toEqual({
      accountId: bhAccount.id,
      profileId: linkOnlyBhProfile.id,
      fullName: 'Trưởng Chi Tư Link Only',
    });

    // Chặn đi vòng UC-14 qua updateProfile trực tiếp
    await expect(
      profileService.updateProfile(clanHead, linkOnlyBhProfile.id, {
        expectedUpdatedAt: linkOnlyBhProfile.updatedAt.toISOString(),
        status: MemberStatus.DECEASED,
        deathDate: '2026-10-12',
      }),
    ).rejects.toThrow(BadRequestException);

    // Thực thi ghi nhận qua đời chuẩn UC-14 (applyDeathRecordInTx)
    const deathRes = await isolatedPrisma.$transaction((tx) =>
      profileService.applyDeathRecordInTx(tx, {
        clanId: clan.id,
        profileId: linkOnlyBhProfile.id,
        actorId: clanHead.id,
        deathDate: '2026-10-12',
        deathCalendar: CalendarType.SOLAR,
        reason: 'Xác nhận qua đời (UC-14)',
        expectedUpdatedAt: linkOnlyBhProfile.updatedAt,
      }),
    );
    expect(deathRes.profile.status).toBe(MemberStatus.DECEASED);

    // Chặn chuyển ngược DECEASED -> ALIVE sau khi đã khóa tài khoản
    await expect(
      profileService.updateProfile(clanHead, linkOnlyBhProfile.id, {
        expectedUpdatedAt: deathRes.profile.updatedAt.toISOString(),
        status: MemberStatus.ALIVE,
      }),
    ).rejects.toThrow(BadRequestException);

    const lockedAcc = await isolatedPrisma.account.findUniqueOrThrow({
      where: { id: bhAccount.id },
    });
    expect(lockedAcc.status).toBe(AccountStatus.LOCKED);

    const activeBhRoles = await isolatedPrisma.roleAssignment.findMany({
      where: {
        clanId: clan.id,
        accountId: bhAccount.id,
        type: RoleType.BRANCH_HEAD,
        validTo: null,
      },
    });
    expect(activeBhRoles).toHaveLength(0);

    const lockAudit = await isolatedPrisma.auditLog.findFirst({
      where: { action: 'LOCK_ACCOUNT', entityType: 'ACCOUNT', entityId: bhAccount.id },
    });
    expect(lockAudit).not.toBeNull();
    expect(lockAudit?.reason).toBe('Xác nhận qua đời (UC-14)');

    // 2. findPotentialDuplicates with >10 same-name rows in PostgreSQL
    for (let i = 1; i <= 11; i++) {
      await profileService.createProfile(clanHead, {
        branchId: branch.id,
        fullName: 'Nguyễn Trùng Postgres',
        gender: Gender.MALE,
        generation: 2,
        birthDate: `196${i % 10}-02-0${(i % 9) + 1}`,
      });
    }
    const exactMatch = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Nguyễn Trùng Postgres',
      gender: Gender.MALE,
      generation: 5,
      birthDate: '1998-07-19',
    });
    const dupResults = await profileService.findPotentialDuplicates(clanHead, {
      fullName: 'nguyễn trùng postgres',
      birthDate: '1998-07-19',
    });
    expect(dupResults).toHaveLength(10);
    expect(dupResults[0].id).toBe(exactMatch.id);

    // 3. Relationship reactivation preserving startDate, concurrent deactivate, and REMOVED protection
    const spouseProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Trần Thị Postgres',
      gender: Gender.FEMALE,
      generation: 5,
    });
    const rel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: exactMatch.id,
      toId: spouseProfile.id,
      startDate: '2018-05-20',
    });

    const deactResults = await Promise.allSettled([
      relationshipService.deactivateRelationship(clanHead, rel.id),
      relationshipService.deactivateRelationship(clanHead, rel.id),
    ]);
    expect(deactResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const deactRejected = deactResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(deactRejected).toHaveLength(1);
    expect(deactRejected[0].reason).toBeInstanceOf(BadRequestException);

    const reactivated = await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: exactMatch.id,
      toId: spouseProfile.id,
    });
    expect(reactivated.active).toBe(true);
    expect(reactivated.startDate?.toISOString().slice(0, 10)).toBe('2018-05-20');

    await profileService.softDeleteProfile(clanHead, spouseProfile.id);
    await expect(relationshipService.deactivateRelationship(clanHead, rel.id)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('synchronizes softDeleteProfile with deactivateRelationship on PostgreSQL without interleaving', async () => {
    const clan = await isolatedPrisma.clan.findFirstOrThrow();
    const headRole = await isolatedPrisma.roleAssignment.findFirstOrThrow({
      where: { clanId: clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    const headProfile = await isolatedPrisma.memberProfile.findFirstOrThrow({
      where: { clanId: clan.id, accountId: headRole.accountId },
    });
    const clanHead: AuthUser = {
      id: headRole.accountId,
      profileId: headProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    const branch = await branchService.createBranch(clanHead, { name: 'Chi Năm' });

    // 1. Direction 1: softDelete holds profile_lifecycle lock uncommitted -> deactivate waits & rejects (relationship stays active)
    const pRaceA = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Nguyễn Đồng Thời A',
      gender: Gender.MALE,
      generation: 3,
    });
    const pRaceB = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Lê Đồng Thời B',
      gender: Gender.FEMALE,
      generation: 3,
    });
    const raceRel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: pRaceA.id,
      toId: pRaceB.id,
    });

    let markSoftDeleteReady!: () => void;
    const softDeleteReady = new Promise<void>((resolve) => {
      markSoftDeleteReady = resolve;
    });
    let releaseSoftDeleteCommit!: () => void;
    const softDeleteGate = new Promise<void>((resolve) => {
      releaseSoftDeleteCommit = resolve;
    });

    const softDeleteTxPromise = isolatedPrisma.$transaction(
      async (tx) => {
        const deleted = await profileService.applySoftDeleteInTx(tx, {
          clanId: clan.id,
          profileId: pRaceA.id,
          actorId: clanHead.id,
        });
        markSoftDeleteReady();
        await softDeleteGate;
        return deleted;
      },
      { timeout: 15_000 },
    );

    await softDeleteReady;

    let deactivateSettled = false;
    const deactivatePromise = relationshipService
      .deactivateRelationship(clanHead, raceRel.id)
      .finally(() => {
        deactivateSettled = true;
      });

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(deactivateSettled).toBe(false);

    releaseSoftDeleteCommit();
    const deletedRaceA = await softDeleteTxPromise;
    expect(deletedRaceA.status).toBe(MemberStatus.REMOVED);
    await expect(deactivatePromise).rejects.toThrow(BadRequestException);

    const persistedRaceRel = await isolatedPrisma.relationship.findUniqueOrThrow({
      where: { id: raceRel.id },
    });
    expect(persistedRaceRel.active).toBe(true);

    // 2. Direction 2: deactivate holds profile_lifecycle lock uncommitted -> softDelete waits until deactivate commits
    const pRevA = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Nguyễn Ngược Chiều A',
      gender: Gender.MALE,
      generation: 3,
    });
    const pRevB = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Trần Ngược Chiều B',
      gender: Gender.FEMALE,
      generation: 3,
    });
    const revRel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: pRevA.id,
      toId: pRevB.id,
    });

    let markDeactivateReady!: () => void;
    const deactivateReady = new Promise<void>((resolve) => {
      markDeactivateReady = resolve;
    });
    let releaseDeactivateCommit!: () => void;
    const deactivateGate = new Promise<void>((resolve) => {
      releaseDeactivateCommit = resolve;
    });

    const deactivateTxPromise = isolatedPrisma.$transaction(
      async (tx) => {
        const deactivated = await relationshipService.applyDeactivateRelationshipInTx(tx, {
          clanId: clan.id,
          relationshipId: revRel.id,
          actorId: clanHead.id,
        });
        markDeactivateReady();
        await deactivateGate;
        return deactivated;
      },
      { timeout: 15_000 },
    );

    await deactivateReady;

    let softDeleteSettled = false;
    const softDeleteWaitPromise = profileService
      .softDeleteProfile(clanHead, pRevA.id)
      .finally(() => {
        softDeleteSettled = true;
      });

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(softDeleteSettled).toBe(false);

    releaseDeactivateCommit();
    const [deactOutcome, softDelOutcome] = await Promise.all([
      deactivateTxPromise,
      softDeleteWaitPromise,
    ]);
    expect(deactOutcome.active).toBe(false);
    expect(softDelOutcome.status).toBe(MemberStatus.REMOVED);

    // 3. True concurrent Promise.allSettled on PostgreSQL
    const pConcA = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Nguyễn Song Song A',
      gender: Gender.MALE,
      generation: 3,
    });
    const pConcB = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Phạm Song Song B',
      gender: Gender.FEMALE,
      generation: 3,
    });
    const concRel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: pConcA.id,
      toId: pConcB.id,
    });

    const [concSoftDeleteRes, concDeactivateRes] = await Promise.allSettled([
      profileService.softDeleteProfile(clanHead, pConcA.id),
      relationshipService.deactivateRelationship(clanHead, concRel.id),
    ]);

    expect(concSoftDeleteRes.status).toBe('fulfilled');
    const finalConcProfile = await isolatedPrisma.memberProfile.findUniqueOrThrow({
      where: { id: pConcA.id },
    });
    const finalConcRel = await isolatedPrisma.relationship.findUniqueOrThrow({
      where: { id: concRel.id },
    });
    expect(finalConcProfile.status).toBe(MemberStatus.REMOVED);

    if (concDeactivateRes.status === 'rejected') {
      expect(concDeactivateRes.reason).toBeInstanceOf(BadRequestException);
      expect(finalConcRel.active).toBe(true);
    } else {
      expect(finalConcRel.active).toBe(false);
    }
  });

  it('B2-04: blocks 3-gen & 5-gen ancestor cycles, direct-lineage spouse, and duplicate edges via real TreeRepository on PostgreSQL', async () => {
    expect(ancestorChecker).toBeInstanceOf(TreeRepository);

    const clan = await isolatedPrisma.clan.findFirstOrThrow();
    const headRole = await isolatedPrisma.roleAssignment.findFirstOrThrow({
      where: { clanId: clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    const headLink = await isolatedPrisma.accountProfileLink.findFirstOrThrow({
      where: { clanId: clan.id, accountId: headRole.accountId },
    });
    const clanHead: AuthUser = {
      id: headRole.accountId,
      profileId: headLink.profileId,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headLink.profileId }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    const branch = await branchService.createBranch(clanHead, { name: 'Chi Kiểm Thử Vòng B2-04' });

    const gens = [];
    for (let g = 1; g <= 5; g++) {
      gens.push(
        await profileService.createProfile(clanHead, {
          branchId: branch.id,
          fullName: `Hồ Sơ Đời ${g}`,
          gender: Gender.MALE,
          generation: g,
        }),
      );
    }

    // Link 5-generation chain: G1 -> G2 -> G3 -> G4 -> G5
    for (let i = 0; i < 4; i++) {
      await relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: gens[i].id,
        toId: gens[i + 1].id,
      });
    }

    const isAncestorSpy = jest.spyOn(ancestorChecker, 'isAncestor');
    try {
      // 3-generation cycle: G3 -> G1 blocked at service layer via TreeRepository.isAncestor
      await expect(
        relationshipService.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: gens[2].id,
          toId: gens[0].id,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(isAncestorSpy).toHaveBeenCalledWith(gens[0].id, gens[2].id, expect.anything());

      // 5-generation cycle: G5 -> G1 blocked at service layer via TreeRepository.isAncestor
      await expect(
        relationshipService.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: gens[4].id,
          toId: gens[0].id,
        }),
      ).rejects.toThrow(BadRequestException);

      // Direct-lineage SPOUSE across 4 generations (G1 <-> G4) blocked via TreeRepository.isAncestor
      await expect(
        relationshipService.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: gens[0].id,
          toId: gens[3].id,
        }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      isAncestorSpy.mockRestore();
    }

    // Duplicate PARENT_CHILD rejected with 409
    await expect(
      relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: gens[0].id,
        toId: gens[1].id,
      }),
    ).rejects.toThrow(ConflictException);

    // Self-reference rejected with 400
    await expect(
      relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: gens[0].id,
        toId: gens[0].id,
      }),
    ).rejects.toThrow(BadRequestException);

    // Symmetric duplicate SPOUSE (A->B then B->A) rejected with 409
    const spousePeer = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Vợ Đời 3',
      gender: Gender.FEMALE,
      generation: 3,
    });
    await relationshipService.createRelationship(clanHead, {
      type: RelationType.SPOUSE,
      fromId: gens[2].id,
      toId: spousePeer.id,
    });
    await expect(
      relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: spousePeer.id,
        toId: gens[2].id,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('B2-07: enforces atomic approval, BR-12 no-self-approval, rollback on version conflict, and concurrent approve/cancel on PostgreSQL', async () => {
    const clan = await isolatedPrisma.clan.findFirstOrThrow();
    const headRole = await isolatedPrisma.roleAssignment.findFirstOrThrow({
      where: { clanId: clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    const headLink = await isolatedPrisma.accountProfileLink.findFirstOrThrow({
      where: { clanId: clan.id, accountId: headRole.accountId },
    });
    const clanHead: AuthUser = {
      id: headRole.accountId,
      profileId: headLink.profileId,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headLink.profileId }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    const branch = await branchService.createBranch(clanHead, { name: 'Chi Duyệt Phả Hệ B2-07' });

    const bhAcc = await createTestAccount('b207bh');
    const bhProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Trưởng Chi Duyệt B2-07',
      gender: Gender.MALE,
      generation: 3,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: bhProfile.id },
      data: { accountId: bhAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: bhAcc.id, clanId: clan.id, profileId: bhProfile.id },
    });
    await branchService.updateBranch(clanHead, branch.id, { branchHeadProfileId: bhProfile.id });

    const branchHead: AuthUser = {
      id: bhAcc.id,
      profileId: bhProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: bhProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: clan.id, branchId: branch.id }],
    };

    const memberAcc = await createTestAccount('b207mb');
    const memberProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Thành Viên Gửi Yêu Cầu B2-07',
      gender: Gender.MALE,
      generation: 4,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: memberProfile.id },
      data: { accountId: memberAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: memberAcc.id, clanId: clan.id, profileId: memberProfile.id },
    });
    const member: AuthUser = {
      id: memberAcc.id,
      profileId: memberProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: memberProfile.id }],
      roles: [],
    };

    // 1. Concurrent double-approve on ADD_CHILD -> only 1 succeeds, 1 profile + 1 decision created
    const addChildReq = await updateRequestService.createRequest(member, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: memberProfile.id,
      proposed: {
        profile: { fullName: 'Con Đời Năm Qua Duyệt PG', gender: Gender.FEMALE },
      },
      reason: 'Thêm con mới qua duyệt PostgreSQL',
    });
    expect(addChildReq.branchId).toBe(branch.id);

    // Self-approval blocked (BR-12)
    await expect(updateRequestService.approveRequest(member, addChildReq.id, {})).rejects.toThrow(
      BadRequestException,
    );

    const doubleApprove = await Promise.allSettled([
      updateRequestService.approveRequest(branchHead, addChildReq.id, { reason: 'Trưởng chi duyệt' }),
      updateRequestService.approveRequest(clanHead, addChildReq.id, { reason: 'Trưởng họ duyệt' }),
    ]);
    expect(doubleApprove.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failedApprove = doubleApprove.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failedApprove.reason).toBeInstanceOf(ConflictException);

    const decisionsForAdd = await isolatedPrisma.approvalDecision.findMany({
      where: { profileUpdateRequestId: addChildReq.id },
    });
    expect(decisionsForAdd).toHaveLength(1);
    const createdChildren = await isolatedPrisma.memberProfile.findMany({
      where: { clanId: clan.id, fullName: 'Con Đời Năm Qua Duyệt PG' },
    });
    expect(createdChildren).toHaveLength(1);

    // 2. Concurrent approve vs cancel -> only 1 succeeds
    const raceCancelReq = await updateRequestService.createRequest(member, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: memberProfile.id,
      proposed: { bio: 'Đua duyệt và hủy' },
      reason: 'Kiểm thử đua approve và cancel',
    });
    const raceCancel = await Promise.allSettled([
      updateRequestService.approveRequest(branchHead, raceCancelReq.id, {}),
      updateRequestService.cancelRequest(member, raceCancelReq.id),
    ]);
    expect(raceCancel.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      (raceCancel.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
    ).toBeInstanceOf(ConflictException);

    // 3. Escalation + version conflict rollback on PostgreSQL
    const freshTarget = await isolatedPrisma.memberProfile.findUniqueOrThrow({
      where: { id: memberProfile.id },
    });
    const conflictReq = await updateRequestService.createRequest(member, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: memberProfile.id,
      proposed: {
        bio: 'Tiểu sử cũ sẽ xung đột',
        expectedUpdatedAt: freshTarget.updatedAt.toISOString(),
      },
      reason: 'Kiểm thử chuyển cấp và rollback khi xung đột phiên bản',
    });
    await updateRequestService.addMessage(branchHead, conflictReq.id, {
      content: 'Cần thêm minh chứng',
      requestAdditionalInfo: true,
    });
    await updateRequestService.escalateRequest(branchHead, conflictReq.id, {
      reason: 'Chuyển Trưởng họ quyết định',
    });
    // Sau khi chuyển cấp, Trưởng chi không được duyệt nữa
    await expect(
      updateRequestService.approveRequest(branchHead, conflictReq.id, {}),
    ).rejects.toThrow(ForbiddenException);

    // Biến đổi hồ sơ trực tiếp để tạo xung đột phiên bản khi Trưởng họ duyệt
    await new Promise((resolve) => setTimeout(resolve, 15));
    await profileService.updateProfile(clanHead, memberProfile.id, {
      expectedUpdatedAt: freshTarget.updatedAt.toISOString(),
      bio: 'Bản sửa xen ngang trên PG',
    });
    await expect(
      updateRequestService.approveRequest(clanHead, conflictReq.id, {}),
    ).rejects.toThrow(ConflictException);

    // Giao dịch phải rollback hoàn toàn: yêu cầu giữ nguyên PENDING, chưa có ApprovalDecision
    const afterConflictReq = await isolatedPrisma.profileUpdateRequest.findUniqueOrThrow({
      where: { id: conflictReq.id },
      include: { decision: true },
    });
    expect(afterConflictReq.status).toBe(RequestStatus.PENDING);
    expect(afterConflictReq.decision).toBeNull();
  });

  it('B2-08 (UC-14): enforces no-lock-while-PENDING, full role revocation, account lock, tree preservation, audit, single event emission, and concurrent/repeat guards on PostgreSQL', async () => {
    const clan = await isolatedPrisma.clan.findFirstOrThrow();
    const headRole = await isolatedPrisma.roleAssignment.findFirstOrThrow({
      where: { clanId: clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    const headLink = await isolatedPrisma.accountProfileLink.findFirstOrThrow({
      where: { clanId: clan.id, accountId: headRole.accountId },
    });
    const clanHead: AuthUser = {
      id: headRole.accountId,
      profileId: headLink.profileId,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headLink.profileId }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    const branch = await branchService.createBranch(clanHead, { name: 'Chi Ghi Nhận Qua Đời B2-08' });

    const bhAcc = await createTestAccount('b208bh');
    const bhProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Trưởng Chi B2-08',
      gender: Gender.MALE,
      generation: 3,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: bhProfile.id },
      data: { accountId: bhAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: bhAcc.id, clanId: clan.id, profileId: bhProfile.id },
    });
    await branchService.updateBranch(clanHead, branch.id, { branchHeadProfileId: bhProfile.id });
    const branchHead: AuthUser = {
      id: bhAcc.id,
      profileId: bhProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: bhProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: clan.id, branchId: branch.id }],
    };

    const targetAcc = await createTestAccount('b208tg');
    const targetProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Thành Viên Qua Đời B2-08',
      gender: Gender.MALE,
      birthDate: '1965-03-10',
      generation: 3,
    });
    // Link-only account + active role with future validTo to verify full revocation & locking
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: targetAcc.id, clanId: clan.id, profileId: targetProfile.id },
    });
    const futureRole = await isolatedPrisma.roleAssignment.create({
      data: {
        accountId: targetAcc.id,
        clanId: clan.id,
        branchId: null,
        type: RoleType.TECH_SUPPORT,
        validTo: new Date(Date.now() + 86_400_000),
      },
    });

    const childProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Con Của Thành Viên B2-08',
      gender: Gender.FEMALE,
      generation: 4,
    });
    const treeEdge = await relationshipService.createRelationship(clanHead, {
      type: RelationType.PARENT_CHILD,
      fromId: targetProfile.id,
      toId: childProfile.id,
    });

    const submitterAcc = await createTestAccount('b208sb');
    const submitterProfile = await profileService.createProfile(clanHead, {
      branchId: branch.id,
      fullName: 'Người Gửi B2-08',
      gender: Gender.FEMALE,
      generation: 4,
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: submitterAcc.id, clanId: clan.id, profileId: submitterProfile.id },
    });
    const submitter: AuthUser = {
      id: submitterAcc.id,
      profileId: submitterProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: submitterProfile.id }],
      roles: [],
    };

    const receivedEvents: MemberDeceasedEvent[] = [];
    const unsubscribe = domainEvents.onMemberDeceased((ev) => {
      receivedEvents.push(ev);
    });

    try {
      // 1. Gửi yêu cầu qua đời -> PENDING: KHÔNG khóa tài khoản, KHÔNG thu hồi vai trò, 0 sự kiện
      const deathReq = await updateRequestService.createDeathRecordRequest(submitter, {
        profileId: targetProfile.id,
        deathDate: '2026-05-20',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nghĩa trang gia tộc',
        reason: 'Báo tin buồn theo giấy chứng tử',
      });
      expect(deathReq.status).toBe(RequestStatus.PENDING);

      const pendingAcc = await isolatedPrisma.account.findUniqueOrThrow({ where: { id: targetAcc.id } });
      const pendingRole = await isolatedPrisma.roleAssignment.findUniqueOrThrow({ where: { id: futureRole.id } });
      expect(pendingAcc.status).toBe(AccountStatus.ACTIVE);
      expect(pendingRole.validTo!.getTime()).toBeGreaterThan(Date.now());
      expect(receivedEvents).toHaveLength(0);

      // Chặn gửi trùng yêu cầu khi đang PENDING
      await expect(
        updateRequestService.createDeathRecordRequest(submitter, {
          profileId: targetProfile.id,
          deathDate: '2026-05-20',
          reason: 'Gửi lặp khi đang chờ duyệt',
        }),
      ).rejects.toThrow(ConflictException);

      // 2. Hai lượt duyệt đồng thời trên PostgreSQL -> chỉ 1 lượt thành công, 1 sự kiện lịch giỗ
      const doubleApprove = await Promise.allSettled([
        updateRequestService.approveRequest(branchHead, deathReq.id, { reason: 'Trưởng chi duyệt' }),
        updateRequestService.approveRequest(clanHead, deathReq.id, { reason: 'Trưởng họ duyệt' }),
      ]);
      expect(doubleApprove.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        (doubleApprove.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
      ).toBeInstanceOf(ConflictException);

      const finalProfile = await isolatedPrisma.memberProfile.findUniqueOrThrow({
        where: { id: targetProfile.id },
      });
      const finalAccount = await isolatedPrisma.account.findUniqueOrThrow({
        where: { id: targetAcc.id },
      });
      const finalRole = await isolatedPrisma.roleAssignment.findUniqueOrThrow({
        where: { id: futureRole.id },
      });
      const finalEdge = await isolatedPrisma.relationship.findUniqueOrThrow({
        where: { id: treeEdge.id },
      });

      expect(finalProfile.status).toBe(MemberStatus.DECEASED);
      expect(finalProfile.deathCalendar).toBe(CalendarType.LUNAR);
      expect(finalAccount.status).toBe(AccountStatus.LOCKED);
      expect(finalRole.validTo!.getTime()).toBeLessThanOrEqual(Date.now());
      expect(finalEdge.active).toBe(true); // Giữ nguyên cấu trúc cây

      const deathAudits = await isolatedPrisma.auditLog.findMany({
        where: {
          OR: [
            { entityType: 'ACCOUNT', entityId: targetAcc.id, action: 'LOCK_ACCOUNT' },
            { entityType: 'ROLE_ASSIGNMENT', entityId: futureRole.id, action: 'REVOKE_ROLE_ON_DEATH' },
            { entityType: 'MEMBER_PROFILE', entityId: targetProfile.id, action: 'MARK_DECEASED' },
          ],
        },
      });
      expect(deathAudits).toHaveLength(3);

      expect(receivedEvents).toHaveLength(1);
      expect(receivedEvents[0]).toMatchObject({
        eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
        eventId: deathReq.id,
        profileId: targetProfile.id,
        deathDate: '2026-05-20',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nghĩa trang gia tộc',
        lockedAccountId: targetAcc.id,
        revokedRoleIds: [futureRole.id],
      });

      // 3. Chặn gửi lại ghi nhận qua đời sau khi đã duyệt
      await expect(
        updateRequestService.createDeathRecordRequest(submitter, {
          profileId: targetProfile.id,
          deathDate: '2026-05-20',
          reason: 'Gửi lặp sau duyệt',
        }),
      ).rejects.toThrow(BadRequestException);

      // 4. Kiểm chứng rollback trên PostgreSQL khi xung đột phiên bản -> không khóa TK, không phát sự kiện
      const rollbackAcc = await createTestAccount('b208rb');
      const rollbackProfile = await profileService.createProfile(clanHead, {
        branchId: branch.id,
        fullName: 'Hồ Sơ Rollback B2-08',
        gender: Gender.MALE,
        generation: 4,
      });
      await isolatedPrisma.accountProfileLink.create({
        data: { accountId: rollbackAcc.id, clanId: clan.id, profileId: rollbackProfile.id },
      });

      const rbReq = await updateRequestService.createDeathRecordRequest(submitter, {
        profileId: rollbackProfile.id,
        deathDate: '2026-05-21',
        expectedUpdatedAt: rollbackProfile.updatedAt.toISOString(),
        reason: 'Kiểm thử rollback trên PG',
      });
      await new Promise((resolve) => setTimeout(resolve, 15));
      await profileService.updateProfile(clanHead, rollbackProfile.id, {
        expectedUpdatedAt: rollbackProfile.updatedAt.toISOString(),
        bio: 'Sửa xen ngang trước khi duyệt qua đời',
      });

      await expect(updateRequestService.approveRequest(clanHead, rbReq.id, {})).rejects.toThrow(
        ConflictException,
      );

      const rbAccAfter = await isolatedPrisma.account.findUniqueOrThrow({ where: { id: rollbackAcc.id } });
      const rbProfAfter = await isolatedPrisma.memberProfile.findUniqueOrThrow({
        where: { id: rollbackProfile.id },
      });
      expect(rbAccAfter.status).toBe(AccountStatus.ACTIVE);
      expect(rbProfAfter.status).toBe(MemberStatus.ALIVE);
      expect(receivedEvents).toHaveLength(1); // Không phát thêm sự kiện nào
    } finally {
      unsubscribe();
    }
  });
});
