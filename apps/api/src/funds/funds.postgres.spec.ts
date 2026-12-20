import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  FundScope,
  Gender,
  Prisma,
  PrismaClient,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuditQueryService } from '../audit/audit-query.service';
import { AuthUser } from '../auth/auth.guard';
import { BranchService } from '../genealogy/branch.service';
import { ClanService } from '../genealogy/clan.service';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { ProfileService } from '../genealogy/profile.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { FundExpenseService } from './fund-expense.service';
import { FundsModule } from './funds.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('Funds Expense & Reversal PostgreSQL 16 Concurrency Integration (B2-11 / UC-32)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const isolatedSchema = `test_funds_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

  let isolatedPrisma: PrismaClient;
  let moduleRef: TestingModule;
  let clanService: ClanService;
  let branchService: BranchService;
  let profileService: ProfileService;
  let fundExpenseService: FundExpenseService;
  let auditQueryService: AuditQueryService;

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
          load: [() => ({ JWT_ACCESS_SECRET: 'pg-funds-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        GenealogyModule,
        FundsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(isolatedPrisma)
      .compile();

    clanService = moduleRef.get(ClanService);
    branchService = moduleRef.get(BranchService);
    profileService = moduleRef.get(ProfileService);
    fundExpenseService = moduleRef.get(FundExpenseService);
    auditQueryService = moduleRef.get(AuditQueryService);
  }, 60_000);

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
    if (isolatedPrisma) {
      await isolatedPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
      await isolatedPrisma.$disconnect();
    }
  });

  async function createTestAccount(suffix: string) {
    const phoneDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    return isolatedPrisma.account.create({
      data: {
        accountCode: `FN${suffix.slice(0, 6).toUpperCase()}`,
        phone: `09${phoneDigits}`,
        email: `fn_${suffix}_${randomUUID().slice(0, 6)}@giapha.local`,
        passwordHash: 'hash',
        status: AccountStatus.ACTIVE,
      },
    });
  }

  it('kiểm chứng trên PostgreSQL 16: hai khoản chi đồng thời không làm âm số dư, retry Idempotency-Key không trừ 2 lần, đảo đồng thời chỉ 1 thành công và Audit UC-40 đúng phạm vi', async () => {
    const headAcc = await createTestAccount('head01');
    const bhAcc = await createTestAccount('bh0001');
    const memberBAcc = await createTestAccount('memb01');

    const init = await clanService.createClan(
      { id: headAcc.id, profileId: null, clanId: null, profileLinks: [], roles: [] },
      {
        name: 'Họ Nguyễn Funds Postgres',
        clanCode: 'CLAN-FN-PG',
        ancestor: { fullName: 'Cụ Thủy Tổ', gender: Gender.MALE },
        creator: { fullName: 'Trưởng họ Quỹ', gender: Gender.MALE },
      },
    );

    const clanHead: AuthUser = {
      id: headAcc.id,
      profileId: init.creatorProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: init.creatorProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null }],
    };

    const branchA = await branchService.createBranch(clanHead, { name: 'Chi Trưởng' });
    const branchB = await branchService.createBranch(clanHead, { name: 'Chi Thứ' });

    const bhProfile = await profileService.createProfile(clanHead, {
      branchId: branchA.id,
      fullName: 'Trưởng Chi A',
      gender: Gender.MALE,
      generation: 2,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: bhProfile.id },
      data: { accountId: bhAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: bhAcc.id, clanId: init.clan.id, profileId: bhProfile.id },
    });
    await branchService.updateBranch(clanHead, branchA.id, { branchHeadProfileId: bhProfile.id });

    const branchHeadA: AuthUser = {
      id: bhAcc.id,
      profileId: bhProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: bhProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: init.clan.id, branchId: branchA.id }],
    };

    const memberBProfile = await profileService.createProfile(clanHead, {
      branchId: branchB.id,
      fullName: 'Thành viên Chi B',
      gender: Gender.FEMALE,
      generation: 3,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: memberBProfile.id },
      data: { accountId: memberBAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: memberBAcc.id, clanId: init.clan.id, profileId: memberBProfile.id },
    });
    const memberB: AuthUser = {
      id: memberBAcc.id,
      profileId: memberBProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: memberBProfile.id }],
      roles: [],
    };

    const branchAFund = await isolatedPrisma.fund.create({
      data: {
        clanId: init.clan.id,
        branchId: branchA.id,
        scope: FundScope.BRANCH,
        name: 'Quỹ Chi Trưởng Postgres',
        openingBalance: new Prisma.Decimal('15000000'),
      },
    });

    const voucher = {
      fileName: 'hoa-don-pg.pdf',
      fileType: 'application/pdf',
      fileSize: 95_000,
      storageUrl: `clans/${init.clan.id}/vouchers/hoa-don-pg.pdf`,
    };

    // 1. Hai khoản chi 10M song song trên quỹ 15M -> đúng 1 thành công, 1 trả 400 vượt số dư
    const raceExpenses = await Promise.allSettled([
      fundExpenseService.recordExpense(branchHeadA, branchAFund.id, {
        amount: 10_000_000,
        occurredAt: '2026-10-14T09:00:00.000Z',
        description: 'Chi đồng thời A',
        vouchers: [voucher],
      }),
      fundExpenseService.recordExpense(clanHead, branchAFund.id, {
        amount: 10_000_000,
        occurredAt: '2026-10-14T09:00:00.000Z',
        description: 'Chi đồng thời B',
        vouchers: [voucher],
      }),
    ]);

    expect(raceExpenses.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(raceExpenses.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(
      (raceExpenses.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
    ).toBeInstanceOf(BadRequestException);

    const winner = (
      raceExpenses.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>
    ).value;
    expect(winner.balance.currentBalance).toBe('5000000');

    // 2. Retry với Idempotency-Key -> không trừ tiền hai lần
    const idem1 = await fundExpenseService.recordExpense(
      branchHeadA,
      branchAFund.id,
      {
        amount: 2_000_000,
        occurredAt: '2026-10-15T09:00:00.000Z',
        description: 'Chi có khóa chống lặp',
        vouchers: [voucher],
      },
      'pg-idem-exp-01',
    );
    const idem2 = await fundExpenseService.recordExpense(
      branchHeadA,
      branchAFund.id,
      {
        amount: 2_000_000,
        occurredAt: '2026-10-15T09:00:00.000Z',
        description: 'Chi có khóa chống lặp',
        vouchers: [voucher],
      },
      'pg-idem-exp-01',
    );
    expect(idem1.idempotentReplay).toBe(false);
    expect(idem2.idempotentReplay).toBe(true);
    expect(idem2.transaction.id).toBe(idem1.transaction.id);
    expect(idem2.balance.currentBalance).toBe('3000000');

    // 3. Hai lượt đảo song song trên cùng 1 giao dịch -> đúng 1 thành công, 1 trả 409 Conflict
    const raceReverse = await Promise.allSettled([
      fundExpenseService.reverseTransaction(branchHeadA, branchAFund.id, idem1.transaction.id, {
        reason: 'Đảo đồng thời 1',
      }),
      fundExpenseService.reverseTransaction(clanHead, branchAFund.id, idem1.transaction.id, {
        reason: 'Đảo đồng thời 2',
      }),
    ]);
    expect(raceReverse.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(raceReverse.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(
      (raceReverse.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
    ).toBeInstanceOf(ConflictException);
    expect((await fundExpenseService.getFundBalanceSummary(branchAFund.id)).currentBalance).toBe(
      '5000000',
    );

    // 4. Điều chỉnh nguyên tử trên giao dịch winner (10M -> 8M) => số dư 5M + 10M - 8M = 7M
    const adjusted = await fundExpenseService.adjustTransaction(
      branchHeadA,
      branchAFund.id,
      winner.transaction.id,
      {
        amount: 8_000_000,
        reason: 'Đối soát lại hóa đơn còn 8 triệu',
      },
    );
    expect(adjusted.replacementTransaction.type).toBe(TransactionType.EXPENSE);
    expect(adjusted.balance.currentBalance).toBe('7000000');

    // 5. Bảo vệ phạm vi xem & Audit UC-40
    await expect(
      fundExpenseService.getTransactionDetail(memberB, branchAFund.id, winner.transaction.id),
    ).rejects.toThrow(ForbiddenException);

    const auditPage = await auditQueryService.listAuditLogs(branchHeadA, {
      entityType: 'FUND_TRANSACTION',
    });
    expect(auditPage.items.some((a) => a.action === 'CREATE_FUND_EXPENSE')).toBe(true);
    expect(auditPage.items.some((a) => a.action === 'REVERSE_FUND_TRANSACTION')).toBe(true);
    expect(auditPage.items.some((a) => a.action === 'ADJUST_FUND_TRANSACTION')).toBe(true);
  });
});
