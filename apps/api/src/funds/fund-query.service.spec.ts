import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { FundScope, MemberStatus, Prisma, RoleType, TransactionType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { PrismaService } from '../prisma/prisma.service';
import { FinancialReportService } from '../reports/financial-report.service';
import { ReportScopeService } from '../reports/report-scope.service';
import { FundLedgerQueryDto, FundSummaryQueryDto } from './dto';
import { FundAccessService } from './fund-access.service';
import { FundQueryService } from './fund-query.service';
import { FundService } from './fund.service';
import { FundsController } from './funds.controller';

interface MockFund {
  id: string;
  clanId: string;
  branchId: string | null;
  scope: FundScope;
  code: string;
  name: string;
  purpose: string | null;
  openingBalance: Prisma.Decimal;
  branch: { name: string } | null;
}

interface MockVoucher {
  mediaAssetId: string | null;
  fileName: string;
  fileType: string;
  fileSize: number | null;
  contributionRequestId: string | null;
}

interface MockTx {
  id: string;
  fundId: string;
  type: TransactionType;
  amount: Prisma.Decimal;
  occurredAt: Date;
  createdAt: Date;
  description: string;
  beneficiaryName: string | null;
  contributionRequestId: string | null;
  contributionRequest: { campaignId: string; campaign: { name: string } } | null;
  reversesId: string | null;
  reversedBy: { id: string } | null;
  adjustmentOfId: string | null;
  adjustedBy: { id: string } | null;
  createdById: string;
  financialVouchers: MockVoucher[];
}

describe('FundQueryService — B3-09 (UC-33): Số dư quỹ & Sổ thu chi', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';

  const clanFundId = '33333333-3333-4333-8333-333333333301';
  const branchAFundId = '33333333-3333-4333-8333-333333333302';
  const branchBFundId = '33333333-3333-4333-8333-333333333303';
  const emptyFundId = '33333333-3333-4333-8333-333333333304';
  const otherClanFundId = '33333333-3333-4333-8333-333333333399';

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
    roles: [],
  };

  const branchHeadA: AuthUser = {
    id: 'acc-head-a',
    profileId: 'prof-head-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const memberB: AuthUser = {
    id: 'acc-member-b',
    profileId: 'prof-member-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-b' }],
    roles: [],
  };

  const techSupport: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function makeHarness() {
    const funds: MockFund[] = [
      {
        id: clanFundId,
        clanId,
        branchId: null,
        scope: FundScope.CLAN,
        code: 'KHUYEN-HOC',
        name: 'Quỹ Khuyến học Toàn họ',
        purpose: 'Trao học bổng hàng năm',
        openingBalance: new Prisma.Decimal(1_000_000),
        branch: null,
      },
      {
        id: branchAFundId,
        clanId,
        branchId: branchA,
        scope: FundScope.BRANCH,
        code: 'CHI-A',
        name: 'Quỹ Chi Trưởng',
        purpose: 'Tu sửa nhà thờ Chi Trưởng',
        openingBalance: new Prisma.Decimal(0),
        branch: { name: 'Chi Trưởng' },
      },
      {
        id: branchBFundId,
        clanId,
        branchId: branchB,
        scope: FundScope.BRANCH,
        code: 'CHI-B',
        name: 'Quỹ Chi Thứ',
        purpose: 'Quỹ nội bộ Chi Thứ',
        openingBalance: new Prisma.Decimal(500_000),
        branch: { name: 'Chi Thứ' },
      },
      {
        id: emptyFundId,
        clanId,
        branchId: null,
        scope: FundScope.CLAN,
        code: 'QUY-MOI',
        name: 'Quỹ mới chưa có giao dịch',
        purpose: null,
        openingBalance: new Prisma.Decimal(0),
        branch: null,
      },
      {
        id: otherClanFundId,
        clanId: otherClanId,
        branchId: null,
        scope: FundScope.CLAN,
        code: 'HO-KHAC',
        name: 'Quỹ Họ Khác',
        purpose: null,
        openingBalance: new Prisma.Decimal(0),
        branch: null,
      },
    ];

    const tx1Id = '44444444-4444-4444-8444-444444444401';
    const tx2Id = '44444444-4444-4444-8444-444444444402';
    const tx3Id = '44444444-4444-4444-8444-444444444403';
    const tx4Id = '44444444-4444-4444-8444-444444444404';
    const tx5Id = '44444444-4444-4444-8444-444444444405';

    const transactions: MockTx[] = [
      // Trước kỳ 01/2026 (tháng 12/2025 giờ VN): thu 2.000.000
      {
        id: tx1Id,
        fundId: clanFundId,
        type: TransactionType.INCOME,
        amount: new Prisma.Decimal(2_000_000),
        occurredAt: new Date('2025-12-20T00:00:00.000+07:00'),
        createdAt: new Date('2025-12-20T01:00:00.000Z'),
        description: 'Đóng góp cuối năm 2025',
        beneficiaryName: null,
        contributionRequestId: 'cr-1',
        contributionRequest: {
          campaignId: 'camp-1',
          campaign: { name: 'Khuyến học 2025' },
        },
        reversesId: null,
        reversedBy: null,
        adjustmentOfId: null,
        adjustedBy: null,
        createdById: clanHead.id,
        // Biên lai đóng góp cá nhân (contributionRequestId != null) không bao giờ được lọt ra sổ công khai
        financialVouchers: [
          {
            mediaAssetId: '55555555-5555-4555-8555-555555555599',
            fileName: 'bien-lai-ca-nhan.jpg',
            fileType: 'image/jpeg',
            fileSize: 51200,
            contributionRequestId: 'cr-1',
          },
        ],
      },
      // Trong kỳ 01/2026: thu 1.500.000
      {
        id: tx2Id,
        fundId: clanFundId,
        type: TransactionType.INCOME,
        amount: new Prisma.Decimal(1_500_000),
        occurredAt: new Date('2026-01-10T00:00:00.000+07:00'),
        createdAt: new Date('2026-01-10T02:00:00.000Z'),
        description: 'Đóng góp khuyến học đợt 1/2026',
        beneficiaryName: null,
        contributionRequestId: 'cr-2',
        contributionRequest: {
          campaignId: 'camp-2',
          campaign: { name: 'Khuyến học 2026' },
        },
        reversesId: null,
        reversedBy: null,
        adjustmentOfId: null,
        adjustedBy: null,
        createdById: clanHead.id,
        financialVouchers: [],
      },
      // Trong kỳ 01/2026: chi 800.000 (có chứng từ khoản chi, sau đó bị đảo bởi tx4)
      {
        id: tx3Id,
        fundId: clanFundId,
        type: TransactionType.EXPENSE,
        amount: new Prisma.Decimal(800_000),
        occurredAt: new Date('2026-01-15T00:00:00.000+07:00'),
        createdAt: new Date('2026-01-15T03:00:00.000Z'),
        description: 'Mua vở thưởng học sinh giỏi',
        beneficiaryName: 'Nhà sách Phương Nam',
        contributionRequestId: null,
        contributionRequest: null,
        reversesId: null,
        reversedBy: { id: tx4Id },
        adjustmentOfId: null,
        adjustedBy: null,
        createdById: 'acc-removed-creator',
        financialVouchers: [
          {
            mediaAssetId: '55555555-5555-4555-8555-555555555501',
            fileName: 'hoa-don-vo.pdf',
            fileType: 'application/pdf',
            fileSize: 204800,
            contributionRequestId: null,
          },
        ],
      },
      // Trong kỳ 01/2026: bút toán đảo khoản chi tx3 (+800.000 INCOME) lúc 23:30 ngày 31/01 giờ VN (= 16:30 UTC)
      {
        id: tx4Id,
        fundId: clanFundId,
        type: TransactionType.INCOME,
        amount: new Prisma.Decimal(800_000),
        occurredAt: new Date('2026-01-31T23:30:00.000+07:00'),
        createdAt: new Date('2026-01-31T16:35:00.000Z'),
        description: 'Đảo giao dịch nhập nhầm số tiền',
        beneficiaryName: null,
        contributionRequestId: null,
        contributionRequest: null,
        reversesId: tx3Id,
        reversedBy: null,
        adjustmentOfId: null,
        adjustedBy: null,
        createdById: clanHead.id,
        financialVouchers: [],
      },
      // Ranh giới múi giờ: 00:15 ngày 01/02/2026 giờ VN (= 2026-01-31T17:15:00Z) -> phải thuộc tháng 02/2026, KHÔNG lọt vào tháng 01/2026
      {
        id: tx5Id,
        fundId: clanFundId,
        type: TransactionType.EXPENSE,
        amount: new Prisma.Decimal(200_000),
        occurredAt: new Date('2026-02-01T00:15:00.000+07:00'),
        createdAt: new Date('2026-01-31T17:20:00.000Z'),
        description: 'Chi nước uống họp đầu tháng 2',
        beneficiaryName: 'Cửa hàng tạp hóa Minh Tâm',
        contributionRequestId: null,
        contributionRequest: null,
        reversesId: null,
        reversedBy: null,
        adjustmentOfId: null,
        adjustedBy: null,
        createdById: clanHead.id,
        financialVouchers: [],
      },
    ];

    const profiles = [
      {
        id: 'prof-clan-head',
        clanId,
        branchId: branchA,
        accountId: clanHead.id,
        fullName: 'Nguyễn Văn Trưởng Họ',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-head-a',
        clanId,
        branchId: branchA,
        accountId: branchHeadA.id,
        fullName: 'Trưởng Chi A',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-member-a',
        clanId,
        branchId: branchA,
        accountId: memberA.id,
        fullName: 'Thành Viên Chi A',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-member-b',
        clanId,
        branchId: branchB,
        accountId: memberB.id,
        fullName: 'Thành Viên Chi B',
        status: MemberStatus.ALIVE,
      },
      {
        id: 'prof-removed-creator',
        clanId,
        branchId: branchA,
        accountId: 'acc-removed-creator',
        fullName: 'Tên Đã Xóa Mềm',
        status: MemberStatus.REMOVED,
      },
    ];

    const matchesTxWhere = (row: MockTx, where?: Record<string, any>): boolean => {
      if (!where) return true;
      if (where.fundId) {
        if (typeof where.fundId === 'string' && row.fundId !== where.fundId) return false;
        if (Array.isArray(where.fundId.in) && !where.fundId.in.includes(row.fundId)) return false;
      }
      if (where.type && row.type !== where.type) return false;
      if ('reversesId' in where) {
        if (where.reversesId === null && row.reversesId !== null) return false;
        if (where.reversesId?.not === null && row.reversesId === null) return false;
      }
      if (where.occurredAt) {
        if (where.occurredAt instanceof Date) {
          if (row.occurredAt.getTime() !== where.occurredAt.getTime()) return false;
        } else {
          if (where.occurredAt.gte && row.occurredAt.getTime() < where.occurredAt.gte.getTime())
            return false;
          if (where.occurredAt.lte && row.occurredAt.getTime() > where.occurredAt.lte.getTime())
            return false;
          if (where.occurredAt.lt && !(row.occurredAt.getTime() < where.occurredAt.lt.getTime()))
            return false;
        }
      }
      if (where.createdAt) {
        if (where.createdAt instanceof Date) {
          if (row.createdAt.getTime() !== where.createdAt.getTime()) return false;
        } else if (
          where.createdAt.lt &&
          !(row.createdAt.getTime() < where.createdAt.lt.getTime())
        ) {
          return false;
        }
      }
      if (where.id) {
        if (typeof where.id === 'string' && row.id !== where.id) return false;
        if (where.id.lt && !(row.id < where.id.lt)) return false;
      }
      if (where.description?.contains) {
        if (
          !row.description.toLowerCase().includes(String(where.description.contains).toLowerCase())
        ) {
          return false;
        }
      }
      if (where.beneficiaryName?.contains) {
        if (
          !row.beneficiaryName ||
          !row.beneficiaryName
            .toLowerCase()
            .includes(String(where.beneficiaryName.contains).toLowerCase())
        ) {
          return false;
        }
      }
      if (Array.isArray(where.AND) && !where.AND.every((sub: any) => matchesTxWhere(row, sub))) {
        return false;
      }
      if (Array.isArray(where.OR) && !where.OR.some((sub: any) => matchesTxWhere(row, sub))) {
        return false;
      }
      return true;
    };

    const prisma: any = {
      memberProfile: {
        findFirst: jest.fn(
          async ({ where }: any) =>
            profiles.find((p) => p.id === where.id && p.clanId === where.clanId) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          profiles.filter(
            (p) =>
              (!where?.clanId || p.clanId === where.clanId) &&
              (!where?.accountId?.in || where.accountId.in.includes(p.accountId)),
          ),
        ),
      },
      accountProfileLink: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      fund: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
          return funds.find((f) => f.id === where.id) ?? null;
        }),
        findMany: jest.fn(async ({ where }: any) => {
          return funds.filter((f) => !where?.id || f.id === where.id);
        }),
      },
      fundTransaction: {
        groupBy: jest.fn(async ({ where }: any) => {
          const matched = transactions.filter((row) => matchesTxWhere(row, where));
          const map = new Map<
            string,
            { fundId: string; type: TransactionType; sum: Prisma.Decimal; count: number }
          >();
          for (const row of matched) {
            const key = `${row.fundId}:${row.type}`;
            const cur = map.get(key) ?? {
              fundId: row.fundId,
              type: row.type,
              sum: new Prisma.Decimal(0),
              count: 0,
            };
            cur.sum = cur.sum.plus(row.amount);
            cur.count += 1;
            map.set(key, cur);
          }
          return Array.from(map.values()).map((val) => ({
            fundId: val.fundId,
            type: val.type,
            _sum: { amount: val.sum },
            _count: { _all: val.count },
          }));
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          return transactions.find((t) => matchesTxWhere(t, where)) ?? null;
        }),
        findMany: jest.fn(async ({ where, include, take }: any) => {
          const voucherWhere = include?.financialVouchers?.where;
          const matched = transactions
            .filter((t) => matchesTxWhere(t, where))
            .sort(
              (a, b) =>
                b.occurredAt.getTime() - a.occurredAt.getTime() ||
                b.createdAt.getTime() - a.createdAt.getTime() ||
                b.id.localeCompare(a.id),
            )
            .map((t) => {
              const fund = funds.find((f) => f.id === t.fundId)!;
              const filteredVouchers = t.financialVouchers.filter((v) => {
                if (voucherWhere && 'contributionRequestId' in voucherWhere) {
                  return v.contributionRequestId === voucherWhere.contributionRequestId;
                }
                return true;
              });
              return {
                ...t,
                financialVouchers: filteredVouchers,
                fund: { id: fund.id, name: fund.name, branchId: fund.branchId },
              };
            });
          return take !== undefined ? matched.slice(0, take) : matched;
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const policy = new PolicyService();
    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const access = new FundAccessService(prisma as unknown as PrismaService, policy, audit);
    const fundQueries = new FundQueryService(prisma as unknown as PrismaService, access);
    const fundService = new FundService(prisma as unknown as PrismaService, access, audit);
    const controller = new FundsController(fundService, fundQueries);
    const reportScope = new ReportScopeService(prisma as unknown as PrismaService, access);
    const financialReport = new FinancialReportService(
      prisma as unknown as PrismaService,
      reportScope,
      audit,
    );

    return {
      controller,
      fundQueries,
      financialReport,
      txIds: { tx1Id, tx2Id, tx3Id, tx4Id, tx5Id },
    };
  }

  it('tính đúng tổng thu/chi/số dư toàn thời gian và theo kỳ/tháng giờ Việt Nam, khớp hoàn toàn với FinancialReportService (UC-34) và xử lý quỹ rỗng', async () => {
    const { controller, financialReport } = makeHarness();

    // 1) Toàn thời gian (không truyền from/to/month):
    // openingBalance = 1.000.000
    // totalIncome = 2.000.000 + 1.500.000 + 800.000 = 4.300.000
    // totalExpense = 800.000 + 200.000 = 1.000.000
    // balance = 1.000.000 + 4.300.000 - 1.000.000 = 4.300.000
    const allTime = await controller.getSummary(memberA, clanFundId, {});
    expect(allTime).toMatchObject({
      fundId: clanFundId,
      code: 'KHUYEN-HOC',
      currency: 'VND',
      canManage: false,
      from: null,
      to: null,
      fundOpeningBalance: 1_000_000,
      openingBalance: 1_000_000,
      totalIncome: 4_300_000,
      incomeFromReversals: 800_000,
      totalExpense: 1_000_000,
      expenseFromReversals: 0,
      balance: 4_300_000,
      closingBalance: 4_300_000,
      currentBalance: 4_300_000,
      transactionCount: 5,
      incomeCount: 3,
      expenseCount: 2,
    });

    // 2) Lọc kỳ 2026-01-01..2026-01-31 (múi giờ Việt Nam +07:00):
    // tx4 (23:30 31/01 VN) được tính vào tháng 01; tx5 (00:15 01/02 VN = 17:15 31/01 UTC) bị loại khỏi tháng 01
    const janSummary = await controller.getSummary(clanHead, clanFundId, {
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(janSummary).toMatchObject({
      canManage: true,
      from: '2026-01-01',
      to: '2026-01-31',
      fundOpeningBalance: 1_000_000,
      openingBalance: 3_000_000,
      totalIncome: 2_300_000,
      incomeFromReversals: 800_000,
      totalExpense: 800_000,
      balance: 4_500_000,
      closingBalance: 4_500_000,
      currentBalance: 4_300_000,
      transactionCount: 3,
    });

    // 3) Lọc theo month=2026-01 cho kết quả giống hệt from/to 2026-01-01..2026-01-31 và khớp FinancialReportService (UC-34)
    const janByMonth = await controller.getSummary(clanHead, clanFundId, { month: '2026-01' });
    const uc34Report = await financialReport.getReport(clanHead, {
      fundId: clanFundId,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    const uc34Fund = uc34Report.funds[0];
    expect(janByMonth).toMatchObject({
      from: '2026-01-01',
      to: '2026-01-31',
      openingBalance: uc34Fund.openingBalance,
      totalIncome: uc34Fund.totalIncome,
      incomeFromReversals: uc34Fund.incomeFromReversals,
      totalExpense: uc34Fund.totalExpense,
      expenseFromReversals: uc34Fund.expenseFromReversals,
      closingBalance: uc34Fund.closingBalance,
      transactionCount: uc34Fund.transactionCount,
    });

    // 4) Quỹ rỗng (không có giao dịch nào): trả về 0 đầy đủ, không lỗi
    const emptySummary = await controller.getSummary(memberA, emptyFundId, {});
    expect(emptySummary).toMatchObject({
      openingBalance: 0,
      totalIncome: 0,
      totalExpense: 0,
      balance: 0,
      currentBalance: 0,
      transactionCount: 0,
    });
    const emptyLedger = await controller.getLedger(memberA, emptyFundId, {});
    expect(emptyLedger.items).toEqual([]);
    expect(emptyLedger.nextCursor).toBeNull();
    expect(emptyLedger.summary.balance).toBe(0);
  });

  it('sổ thu chi lọc kỳ/tháng/loại/tìm kiếm/bút toán đảo, phân trang cursor ổn định, chỉ trả chứng từ quỹ (không lộ biên lai cá nhân) và che tên REMOVED (BR-13)', async () => {
    const { controller, txIds } = makeHarness();

    // Phân trang limit = 2 trên kỳ tháng 01/2026: trang 1 [tx4, tx3], trang 2 [tx2]
    const page1 = await controller.getLedger(memberA, clanFundId, {
      month: '2026-01',
      limit: 2,
    });
    expect(page1.from).toBe('2026-01-01');
    expect(page1.to).toBe('2026-01-31');
    expect(page1.items.map((i) => i.id)).toEqual([txIds.tx4Id, txIds.tx3Id]);
    expect(page1.nextCursor).toBeTruthy();

    // tx3 có chứng từ khoản chi và người tạo là hồ sơ REMOVED -> hiển thị ANONYMOUS_MEMBER_NAME ("Khuyết danh")
    const tx3View = page1.items[1];
    expect(tx3View.vouchers).toEqual([
      {
        mediaId: '55555555-5555-4555-8555-555555555501',
        fileName: 'hoa-don-vo.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 204800,
      },
    ]);
    expect(tx3View.createdByName).toBe(ANONYMOUS_MEMBER_NAME);
    expect(tx3View.isReversed).toBe(true);
    expect(JSON.stringify(tx3View)).not.toContain('Tên Đã Xóa Mềm');

    const page2 = await controller.getLedger(memberA, clanFundId, {
      month: '2026-01',
      limit: 2,
      cursor: page1.nextCursor!,
    });
    expect(page2.items.map((i) => i.id)).toEqual([txIds.tx2Id]);
    expect(page2.nextCursor).toBeNull();
    expect(page2.items[0].campaignName).toBe('Khuyến học 2026');

    // tx1 (biên lai đóng góp cá nhân) KHÔNG bao giờ trả biên lai riêng tư trong sổ thu chi công khai
    const decLedger = await controller.getLedger(memberA, clanFundId, { month: '2025-12' });
    expect(decLedger.items.map((i) => i.id)).toEqual([txIds.tx1Id]);
    expect(decLedger.items[0].vouchers).toEqual([]);

    // Lọc loại EXPENSE + tìm theo người thụ hưởng
    const expenseOnly = await controller.getLedger(memberA, clanFundId, {
      type: TransactionType.EXPENSE,
      search: 'Phương Nam',
    });
    expect(expenseOnly.items.map((i) => i.id)).toEqual([txIds.tx3Id]);

    // Ẩn bút toán đảo (includeReversals = false) -> loại tx4
    const withoutReversals = await controller.getLedger(memberA, clanFundId, {
      includeReversals: false,
    });
    expect(withoutReversals.items.map((i) => i.id)).not.toContain(txIds.tx4Id);

    // Tương thích ngược cursor truyền UUID trực tiếp
    const byUuidCursor = await controller.getLedger(memberA, clanFundId, {
      limit: 2,
      cursor: txIds.tx4Id,
    });
    expect(byUuidCursor.items.map((i) => i.id)).toEqual([txIds.tx3Id, txIds.tx2Id]);

    // Con trỏ sai định dạng, ngày đầu > ngày cuối hoặc dùng chung month + from/to -> 400
    await expect(
      controller.getLedger(memberA, clanFundId, { cursor: 'bad-cursor' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getSummary(memberA, clanFundId, { from: '2026-02-01', to: '2026-01-01' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getSummary(memberA, clanFundId, { month: '2026-01', from: '2026-01-01' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('kiểm soát quyền truy cập: chặn quỹ chi khác/dòng họ khác (404), chặn KTV chưa liên kết hồ sơ (403)', async () => {
    const { controller } = makeHarness();

    // KTV không có hồ sơ -> 403
    await expect(controller.getSummary(techSupport, clanFundId, {})).rejects.toThrow(
      ForbiddenException,
    );
    await expect(controller.getLedger(techSupport, clanFundId, {})).rejects.toThrow(
      ForbiddenException,
    );

    // Thành viên Chi A xem được Quỹ Chi A, nhưng bị 404 khi gọi Quỹ Chi B hoặc Quỹ Họ Khác
    const okBranchA = await controller.getSummary(memberA, branchAFundId, {});
    expect(okBranchA.fundId).toBe(branchAFundId);
    expect(okBranchA.canManage).toBe(false);

    const headAView = await controller.getSummary(branchHeadA, branchAFundId, {});
    expect(headAView.canManage).toBe(true);

    await expect(controller.getSummary(memberA, branchBFundId, {})).rejects.toThrow(
      NotFoundException,
    );
    await expect(controller.getLedger(memberA, branchBFundId, {})).rejects.toThrow(
      NotFoundException,
    );
    await expect(controller.getSummary(clanHead, otherClanFundId, {})).rejects.toThrow(
      NotFoundException,
    );

    // Trưởng họ xem được mọi quỹ chi trong họ
    const headViewB = await controller.getSummary(clanHead, branchBFundId, {});
    expect(headViewB.balance).toBe(500_000);
    expect(headViewB.canManage).toBe(true);
  });

  it('ValidationPipe xác thực FundSummaryQueryDto (from/to/month) và FundLedgerQueryDto', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const validLedger = (await pipe.transform(
      {
        from: '2026-01-01',
        to: '2026-01-31',
        type: 'EXPENSE',
        includeReversals: 'false',
        limit: '15',
      },
      { type: 'query', metatype: FundLedgerQueryDto },
    )) as FundLedgerQueryDto;
    expect(validLedger).toMatchObject({
      from: '2026-01-01',
      to: '2026-01-31',
      type: TransactionType.EXPENSE,
      includeReversals: false,
      limit: 15,
    });

    const validMonth = (await pipe.transform(
      { month: '2026-02' },
      { type: 'query', metatype: FundSummaryQueryDto },
    )) as FundSummaryQueryDto;
    expect(validMonth).toMatchObject({ month: '2026-02' });

    await expect(
      pipe.transform({ from: '01-01-2026' }, { type: 'query', metatype: FundSummaryQueryDto }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform({ month: '2026-13' }, { type: 'query', metatype: FundSummaryQueryDto }),
    ).rejects.toThrow(BadRequestException);
  });
});
