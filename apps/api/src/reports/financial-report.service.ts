import { Injectable } from '@nestjs/common';
import { FundScope, Prisma, TransactionType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { toMoneyNumber } from '../funds/fund-ledger';
import { PrismaService } from '../prisma/prisma.service';
import { toCsv } from './csv';
import { FinancialReportDto, FinancialReportQueryDto } from './dto';
import { formatDateKey, formatTimestamp, ReportFile } from './report-file';
import {
  parseReportPeriod,
  REPORT_AUDIT_ENTITY_TYPE,
  ReportScopeService,
} from './report-scope.service';

const ZERO = new Prisma.Decimal(0);

/** UC-34: tổng thu, tổng chi và số dư của từng quỹ trong một kỳ, tính từ sổ giao dịch (FR-38, FR-40). */
@Injectable()
export class FinancialReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly audit: AuditService,
  ) {}

  async getReport(user: AuthUser, query: FinancialReportQueryDto): Promise<FinancialReportDto> {
    return (await this.build(user, query, 'VIEW_FINANCIAL_REPORT')).report;
  }

  async exportCsv(user: AuthUser, query: FinancialReportQueryDto): Promise<ReportFile> {
    const { clanId, branchId, report } = await this.build(
      user,
      query,
      'EXPORT_FINANCIAL_REPORT',
    );
    await this.audit.log({
      actorId: user.id,
      action: 'EXPORT_FINANCIAL_REPORT',
      entityType: REPORT_AUDIT_ENTITY_TYPE,
      entityId: clanId,
      after: {
        clanId,
        branchId,
        fundId: query.fundId ?? null,
        from: query.from,
        to: query.to,
        format: 'csv',
      },
    });
    const content = toCsv([
      ['Báo cáo tài chính theo quỹ'],
      ['Kỳ báo cáo', `${formatDateKey(report.from)} - ${formatDateKey(report.to)}`],
      ['Quỹ', query.fundId ? (report.funds[0]?.name ?? '') : 'Tất cả quỹ được quản lý'],
      ['Thời điểm xuất', formatTimestamp(report.generatedAt)],
      ['Đơn vị', report.currency],
      [],
      [
        'Mã quỹ',
        'Tên quỹ',
        'Phạm vi',
        'Số dư đầu kỳ',
        'Tổng thu',
        'Trong đó đảo khoản chi',
        'Tổng chi',
        'Trong đó đảo khoản thu',
        'Số dư cuối kỳ',
        'Số giao dịch',
      ],
      ...report.funds.map((fund) => [
        fund.code,
        fund.name,
        fund.scope === FundScope.CLAN ? 'Toàn họ' : (fund.branchName ?? ''),
        fund.openingBalance,
        fund.totalIncome,
        fund.incomeFromReversals,
        fund.totalExpense,
        fund.expenseFromReversals,
        fund.closingBalance,
        fund.transactionCount,
      ]),
    ]);
    return { fileName: `bao-cao-tai-chinh_${report.from}_${report.to}.csv`, content };
  }

  private async build(user: AuthUser, query: FinancialReportQueryDto, action: string) {
    const { start, end } = parseReportPeriod(query.from, query.to);
    const { clanId, branchId, funds: where } = await this.scope.resolveFunds(user, query, action);

    // Đọc cùng một ảnh chụp dữ liệu: giao dịch ghi giữa hai truy vấn sẽ làm lệch số dư đầu và cuối kỳ
    const { funds, before, during, reversals } = await this.prisma.$transaction(
      async (tx) => {
        const funds = await tx.fund.findMany({
          where,
          include: { branch: { select: { name: true } } },
          orderBy: [{ scope: 'asc' }, { code: 'asc' }],
        });
        const fundIds = funds.map((fund) => fund.id);
        const inPeriod = { gte: start, lte: end };
        return {
          funds,
          before: await this.sumByFund(tx, fundIds, { occurredAt: { lt: start } }),
          during: await this.sumByFund(tx, fundIds, { occurredAt: inPeriod }),
          reversals: await this.sumByFund(tx, fundIds, {
            occurredAt: inPeriod,
            reversesId: { not: null },
          }),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const report: FinancialReportDto = {
      from: query.from,
      to: query.to,
      generatedAt: new Date().toISOString(),
      currency: 'VND',
      funds: funds.map((fund) => {
        const { INCOME, EXPENSE } = TransactionType;
        const opening = fund.openingBalance
          .plus(before(fund.id, INCOME).amount)
          .minus(before(fund.id, EXPENSE).amount);
        const income = during(fund.id, INCOME);
        const expense = during(fund.id, EXPENSE);
        return {
          fundId: fund.id,
          code: fund.code,
          name: fund.name,
          scope: fund.scope,
          branchName: fund.branch?.name ?? null,
          openingBalance: toMoneyNumber(opening),
          totalIncome: toMoneyNumber(income.amount),
          incomeFromReversals: toMoneyNumber(reversals(fund.id, INCOME).amount),
          totalExpense: toMoneyNumber(expense.amount),
          expenseFromReversals: toMoneyNumber(reversals(fund.id, EXPENSE).amount),
          closingBalance: toMoneyNumber(opening.plus(income.amount).minus(expense.amount)),
          transactionCount: income.count + expense.count,
        };
      }),
    };
    return { clanId, branchId, report };
  }

  /** Cộng giao dịch theo quỹ và loại ngay ở CSDL; quỹ không có giao dịch nào trả về 0. */
  private async sumByFund(
    tx: Prisma.TransactionClient,
    fundIds: string[],
    where: Prisma.FundTransactionWhereInput,
  ) {
    const rows =
      fundIds.length === 0
        ? []
        : await tx.fundTransaction.groupBy({
            by: ['fundId', 'type'],
            where: { ...where, fundId: { in: fundIds } },
            _sum: { amount: true },
            _count: { _all: true },
          });
    return (fundId: string, type: TransactionType) => {
      const row = rows.find((item) => item.fundId === fundId && item.type === type);
      return { amount: row?._sum.amount ?? ZERO, count: row?._count._all ?? 0 };
    };
  }
}
