import { FundScope, Prisma, RoleType, TransactionType } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import type { PrismaService } from '../prisma/prisma.service';
import { FundAccessService } from './fund-access.service';
import { FundService } from './fund.service';

describe('FundService.getFundsSummary (PR 3B)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeService(opts: {
    fundCount: number;
    openingBalance?: Prisma.Decimal | null;
    txSums?: Array<{ type: TransactionType; _sum: { amount: Prisma.Decimal | null } }>;
  }) {
    const prisma = {
      fund: {
        aggregate: jest.fn(async () => ({
          _count: { _all: opts.fundCount },
          _sum: { openingBalance: opts.openingBalance ?? null },
        })),
      },
      fundTransaction: {
        groupBy: jest.fn(async () => opts.txSums ?? []),
      },
    };
    const access = {
      resolveViewer: jest.fn(async () => ({
        clanId,
        isClanHead: true,
        allowedBranchIds: [branchA],
      })),
      visibleWhere: jest.fn(() => ({ clanId })),
    };
    const service = new FundService(
      prisma as unknown as PrismaService,
      access as unknown as FundAccessService,
      {} as AuditService,
    );
    return { service, prisma, access };
  }

  it('trả 0 và không truy vấn fundTransaction khi không có quỹ phù hợp', async () => {
    const { service, prisma } = makeService({ fundCount: 0, openingBalance: null });
    await expect(service.getFundsSummary(clanHead, {})).resolves.toEqual({
      fundCount: 0,
      currency: 'VND',
      openingBalance: 0,
      totalIncome: 0,
      totalExpense: 0,
      balance: 0,
    });
    expect(prisma.fundTransaction.groupBy).not.toHaveBeenCalled();
  });

  it('tính đúng tổng số dư đầu, tổng thu, tổng chi và balance kèm filter scope/branchId', async () => {
    const { service, prisma } = makeService({
      fundCount: 2,
      openingBalance: new Prisma.Decimal(5_000_000),
      txSums: [
        { type: TransactionType.INCOME, _sum: { amount: new Prisma.Decimal(12_000_000) } },
        { type: TransactionType.EXPENSE, _sum: { amount: new Prisma.Decimal(3_500_000) } },
      ],
    });

    const summary = await service.getFundsSummary(clanHead, {
      scope: FundScope.BRANCH,
      branchId: branchA,
    });
    expect(summary).toEqual({
      fundCount: 2,
      currency: 'VND',
      openingBalance: 5_000_000,
      totalIncome: 12_000_000,
      totalExpense: 3_500_000,
      balance: 13_500_000,
    });
    const expectedWhere = {
      AND: [{ clanId }, { scope: FundScope.BRANCH, branchId: branchA }],
    };
    expect(prisma.fund.aggregate).toHaveBeenCalledWith({
      where: expectedWhere,
      _count: { _all: true },
      _sum: { openingBalance: true },
    });
    expect(prisma.fundTransaction.groupBy).toHaveBeenCalledWith({
      by: ['type'],
      where: { fund: expectedWhere },
      _sum: { amount: true },
    });
  });

  it('giữ đúng số dư âm nếu tổng chi vượt quá số dư đầu + tổng thu', async () => {
    const { service } = makeService({
      fundCount: 1,
      openingBalance: new Prisma.Decimal(100_000),
      txSums: [
        { type: TransactionType.EXPENSE, _sum: { amount: new Prisma.Decimal(250_000) } },
      ],
    });

    await expect(service.getFundsSummary(clanHead, {})).resolves.toEqual({
      fundCount: 1,
      currency: 'VND',
      openingBalance: 100_000,
      totalIncome: 0,
      totalExpense: 250_000,
      balance: -150_000,
    });
  });
});
