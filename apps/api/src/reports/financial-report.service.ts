import { Injectable } from '@nestjs/common';
import { FundScope, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import {
  computeFundPeriodBreakdown,
  sumFundTransactionsByType,
  toMoneyNumber,
} from '../funds/fund-ledger';
import { PrismaService } from '../prisma/prisma.service';
import { toCsv } from './csv';
import { FinancialReportDto, FinancialReportQueryDto } from './dto';
import { formatDateKey, formatTimestamp, ReportFile } from './report-file';
import {
  parseReportPeriod,
  REPORT_AUDIT_ENTITY_TYPE,
  ReportScopeService,
} from './report-scope.service';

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
    const { clanId, branchId, report } = await this.build(user, query, 'EXPORT_FINANCIAL_REPORT');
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
          before: await sumFundTransactionsByType(tx, fundIds, { occurredAt: { lt: start } }),
          during: await sumFundTransactionsByType(tx, fundIds, { occurredAt: inPeriod }),
          reversals: await sumFundTransactionsByType(tx, fundIds, {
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
        const breakdown = computeFundPeriodBreakdown(fund, { before, during, reversals });
        return {
          fundId: fund.id,
          code: fund.code,
          name: fund.name,
          scope: fund.scope,
          branchName: fund.branch?.name ?? null,
          openingBalance: toMoneyNumber(breakdown.openingBalance),
          totalIncome: toMoneyNumber(breakdown.totalIncome),
          incomeFromReversals: toMoneyNumber(breakdown.incomeFromReversals),
          totalExpense: toMoneyNumber(breakdown.totalExpense),
          expenseFromReversals: toMoneyNumber(breakdown.expenseFromReversals),
          closingBalance: toMoneyNumber(breakdown.closingBalance),
          transactionCount: breakdown.transactionCount,
        };
      }),
    };
    return { clanId, branchId, report };
  }
}
