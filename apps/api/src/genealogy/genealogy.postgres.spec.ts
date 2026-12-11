import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  Gender,
  MemberStatus,
  PrismaClient,
  RelationType,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import { GenealogyModule } from './genealogy.module';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';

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

    await profileService.updateProfile(clanHead, linkOnlyBhProfile.id, {
      expectedUpdatedAt: linkOnlyBhProfile.updatedAt.toISOString(),
      status: MemberStatus.DECEASED,
      deathDate: '2026-10-12',
    });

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
});
