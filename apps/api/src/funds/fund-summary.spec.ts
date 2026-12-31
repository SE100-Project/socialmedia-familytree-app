import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { FundScope, Prisma, RoleType, TransactionType } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { PrismaService } from '../prisma/prisma.service';
import { FundsSummaryQueryDto } from './dto';
import { FundAccessService } from './fund-access.service';
import { FundQueryService } from './fund-query.service';
import { FundService } from './fund.service';
import { FundsController } from './funds.controller';

describe('FundService.getFundsSummary & FundsController (PR 3B)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const branchC = '44444444-4444-4444-8444-444444444444';

  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const memberBranchB: AuthUser = {
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-b' }],
    roles: [],
  };

  const branchHeadBInBranchC: AuthUser = {
    id: 'acc-bh-b',
    profileId: 'prof-bh-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-bh-b' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchB }],
  };

  const unlinkedUser: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  const techSupportUser: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function makeService(opts: {
    fundCount: number;
    openingBalance?: Prisma.Decimal | null;
    txSums?: Array<{ type: TransactionType; _sum: { amount: Prisma.Decimal | null } }>;
    profileBranchByProfileId?: Record<string, string | null>;
  }) {
    const prisma = {
      memberProfile: {
        findFirst: jest.fn(async ({ where }: { where: { id: string } }) => ({
          branchId: opts.profileBranchByProfileId?.[where.id] ?? null,
        })),
      },
      fund: {
        aggregate: jest.fn(async () => ({
          _count: { _all: opts.fundCount },
          _sum: { openingBalance: opts.openingBalance ?? null },
        })),
        findMany: jest.fn(),
      },
      fundTransaction: {
        groupBy: jest.fn(async () => opts.txSums ?? []),
        findMany: jest.fn(),
      },
    };
    const access = new FundAccessService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      {} as AuditService,
    );
    const service = new FundService(prisma as unknown as PrismaService, access, {} as AuditService);
    const fundQueries = new FundQueryService(prisma as unknown as PrismaService, access);
    const controller = new FundsController(service, fundQueries);
    return { service, controller, prisma, access };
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
    expect(prisma.fund.findMany).not.toHaveBeenCalled();
    expect(prisma.fundTransaction.findMany).not.toHaveBeenCalled();
  });

  it('tính đúng tổng số dư đầu, tổng thu, tổng chi và balance kèm filter scope/branchId cho Trưởng họ', async () => {
    const { controller, prisma } = makeService({
      fundCount: 2,
      openingBalance: new Prisma.Decimal(5_000_000),
      txSums: [
        { type: TransactionType.INCOME, _sum: { amount: new Prisma.Decimal(12_000_000) } },
        { type: TransactionType.EXPENSE, _sum: { amount: new Prisma.Decimal(3_500_000) } },
      ],
    });

    const summary = await controller.summary(clanHead, {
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
    expect(prisma.fund.findMany).not.toHaveBeenCalled();
    expect(prisma.fundTransaction.findMany).not.toHaveBeenCalled();
  });

  it('áp đúng phạm vi chi của PolicyService/FundAccessService cho thành viên thường và Trưởng chi', async () => {
    const { service, prisma } = makeService({
      fundCount: 1,
      openingBalance: new Prisma.Decimal(0),
      txSums: [{ type: TransactionType.INCOME, _sum: { amount: new Prisma.Decimal(1_000_000) } }],
      profileBranchByProfileId: {
        'prof-member-b': branchB,
        'prof-bh-b': branchC,
      },
    });

    await service.getFundsSummary(memberBranchB, {});
    expect(prisma.fund.aggregate).toHaveBeenNthCalledWith(1, {
      where: {
        AND: [
          { clanId, OR: [{ branchId: null }, { branchId: { in: [branchB] } }] },
          { scope: undefined, branchId: undefined },
        ],
      },
      _count: { _all: true },
      _sum: { openingBalance: true },
    });

    await service.getFundsSummary(branchHeadBInBranchC, { scope: FundScope.BRANCH });
    expect(prisma.fund.aggregate).toHaveBeenNthCalledWith(2, {
      where: {
        AND: [
          { clanId, OR: [{ branchId: null }, { branchId: { in: [branchC, branchB] } }] },
          { scope: FundScope.BRANCH, branchId: undefined },
        ],
      },
      _count: { _all: true },
      _sum: { openingBalance: true },
    });
  });

  it('chặn 403 đối với tài khoản chưa liên kết hồ sơ và Kỹ thuật viên chưa liên kết', async () => {
    const { service, prisma } = makeService({ fundCount: 1 });
    await expect(service.getFundsSummary(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
    await expect(service.getFundsSummary(techSupportUser, {})).rejects.toThrow(ForbiddenException);
    expect(prisma.fund.aggregate).not.toHaveBeenCalled();
  });

  it('giữ đúng số dư âm nếu tổng chi vượt quá số dư đầu + tổng thu', async () => {
    const { service } = makeService({
      fundCount: 1,
      openingBalance: new Prisma.Decimal(100_000),
      txSums: [{ type: TransactionType.EXPENSE, _sum: { amount: new Prisma.Decimal(250_000) } }],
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

  it('validate FundsSummaryQueryDto cho scope và branchId', async () => {
    const valid = plainToInstance(FundsSummaryQueryDto, {
      scope: FundScope.BRANCH,
      branchId: branchA,
    });
    expect(await validate(valid)).toHaveLength(0);

    const invalid = plainToInstance(FundsSummaryQueryDto, {
      scope: 'INVALID_SCOPE',
      branchId: 'not-a-uuid',
    });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property).sort()).toEqual(['branchId', 'scope']);
  });
});
