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
});
