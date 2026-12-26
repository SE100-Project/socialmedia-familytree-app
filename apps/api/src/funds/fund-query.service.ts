import { BadRequestException, Injectable } from '@nestjs/common';
import { MemberStatus, Prisma, TransactionType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { getTodayVietnamDateKey, parseStrictIsoDate } from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { PrismaService } from '../prisma/prisma.service';
import {
  FundLedgerItemDto,
  FundLedgerQueryDto,
  FundLedgerResponseDto,
  FundLedgerSummaryDto,
  FundSummaryDto,
  FundSummaryQueryDto,
} from './dto';
import { FundAccessService } from './fund-access.service';
import { toMoneyNumber } from './fund-ledger';

const ZERO = new Prisma.Decimal(0);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LEDGER_ROW_INCLUDE = {
  fund: { select: { id: true, name: true, branchId: true } },
  reversedBy: { select: { id: true } },
  adjustedBy: { select: { id: true } },
  contributionRequest: {
    select: {
      campaignId: true,
      campaign: { select: { name: true } },
    },
  },
  financialVouchers: {
    select: { mediaAssetId: true, fileName: true, fileType: true, fileSize: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.FundTransactionInclude;

type LedgerTransactionRow = Prisma.FundTransactionGetPayload<{
  include: typeof LEDGER_ROW_INCLUDE;
}>;

interface LedgerCursorTuple {
  occurredAt: Date;
  createdAt: Date;
  id: string;
}

interface PeriodRange {
  from: string | null;
  to: string | null;
  start?: Date;
  end?: Date;
}

/**
 * B3-09 (UC-33): Dịch vụ truy vấn số dư quỹ và sổ thu chi chi tiết.
 * - Số dư luôn tính trực tiếp từ sổ giao dịch (`FundTransaction`), khớp hoàn toàn với `v_so_du_quy` (BR-09)
 *   và cùng quy tắc kỳ báo cáo giờ Việt Nam (`+07:00`) / `RepeatableRead` với `FinancialReportService` (UC-34).
 * - Bút toán đảo là giao dịch ngược chiều nên tự bù trừ; yêu cầu đóng góp chưa duyệt không có giao dịch nên không tính.
 * - Quỹ ngoài phạm vi quyền xem trả `404` như quỹ không tồn tại để tránh rò rỉ quỹ chi khác.
 */
@Injectable()
export class FundQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
  ) {}

  async getFundSummary(
    user: AuthUser,
    fundId: string,
    query: FundSummaryQueryDto = {},
  ): Promise<FundSummaryDto> {
    const period = this.parsePeriod(query.from, query.to);
    const viewer = await this.access.resolveViewer(user);

    const { fund, summary } = await this.prisma.$transaction(
      async (tx) => {
        const found = await tx.fund.findUnique({
          where: { id: fundId },
          include: { branch: { select: { name: true } } },
        });
        this.access.assertCanView(viewer, found);
        const computed = await this.computeSummaryInTx(tx, found!, period);
        return { fund: found!, summary: computed };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return {
      fundId: fund.id,
      code: fund.code,
      name: fund.name,
      purpose: fund.purpose,
      scope: fund.scope,
      branchId: fund.branchId,
      branchName: fund.branch?.name ?? null,
      currency: 'VND',
      canManage: this.access.canManage(user, fund),
      from: period.from,
      to: period.to,
      fundOpeningBalance: toMoneyNumber(fund.openingBalance),
      ...summary,
      generatedAt: new Date().toISOString(),
    };
  }

  async getFundLedger(
    user: AuthUser,
    fundId: string,
    query: FundLedgerQueryDto = {},
  ): Promise<FundLedgerResponseDto> {
    const period = this.parsePeriod(query.from, query.to);
    const viewer = await this.access.resolveViewer(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const search = query.search?.trim() || undefined;

    const { fund, summary, rows, hasMore } = await this.prisma.$transaction(
      async (tx) => {
        const found = await tx.fund.findUnique({
          where: { id: fundId },
          include: { branch: { select: { name: true } } },
        });
        this.access.assertCanView(viewer, found);

        const andClauses: Prisma.FundTransactionWhereInput[] = [{ fundId: found!.id }];
        const occurredAtFilter = this.buildOccurredAtFilter(period);
        if (occurredAtFilter) {
          andClauses.push({ occurredAt: occurredAtFilter });
        }
        if (query.type) {
          andClauses.push({ type: query.type });
        }
        if (query.includeReversals === false) {
          andClauses.push({ reversesId: null });
        }
        if (search) {
          andClauses.push({
            OR: [
              { description: { contains: search, mode: 'insensitive' } },
              { beneficiaryName: { contains: search, mode: 'insensitive' } },
            ],
          });
        }
        if (query.cursor?.trim()) {
          const cursorTuple = await this.resolveLedgerCursor(tx, found!.id, query.cursor);
          andClauses.push(this.buildLedgerKeysetWhere(cursorTuple));
        }

        const [computedSummary, fetchedRows] = await Promise.all([
          this.computeSummaryInTx(tx, found!, period),
          tx.fundTransaction.findMany({
            where: { AND: andClauses },
            include: LEDGER_ROW_INCLUDE,
            orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
          }),
        ]);

        return {
          fund: found!,
          summary: computedSummary,
          rows: fetchedRows.slice(0, limit),
          hasMore: fetchedRows.length > limit,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const names = await this.loadNames(
      fund.clanId,
      rows.map((row) => row.createdById),
    );
    const items: FundLedgerItemDto[] = rows.map((row) => this.mapLedgerItem(row, names));
    const lastRow = rows[rows.length - 1];
    const nextCursor = hasMore && lastRow ? this.encodeLedgerCursor(lastRow) : null;

    return {
      fundId: fund.id,
      code: fund.code,
      name: fund.name,
      scope: fund.scope,
      branchId: fund.branchId,
      branchName: fund.branch?.name ?? null,
      currency: 'VND',
      from: period.from,
      to: period.to,
      summary,
      items,
      nextCursor,
    };
  }

  private parsePeriod(from?: string, to?: string): PeriodRange {
    const normalizedFrom = from?.trim() || null;
    const normalizedTo = to?.trim() || null;
    if (normalizedFrom) parseStrictIsoDate(normalizedFrom, 'Ngày đầu kỳ');
    if (normalizedTo) parseStrictIsoDate(normalizedTo, 'Ngày cuối kỳ');
    if (normalizedFrom && normalizedTo && normalizedFrom > normalizedTo) {
      throw new BadRequestException('Ngày đầu kỳ không được sau ngày cuối kỳ');
    }
    return {
      from: normalizedFrom,
      to: normalizedTo,
      start: normalizedFrom ? new Date(`${normalizedFrom}T00:00:00.000+07:00`) : undefined,
      end: normalizedTo ? new Date(`${normalizedTo}T23:59:59.999+07:00`) : undefined,
    };
  }

  private buildOccurredAtFilter(period: PeriodRange): Prisma.DateTimeFilter | undefined {
    if (!period.start && !period.end) return undefined;
    return {
      ...(period.start ? { gte: period.start } : {}),
      ...(period.end ? { lte: period.end } : {}),
    };
  }

  private async computeSummaryInTx(
    tx: Prisma.TransactionClient,
    fund: { id: string; openingBalance: Prisma.Decimal },
    period: PeriodRange,
  ): Promise<FundLedgerSummaryDto> {
    const occurredAtFilter = this.buildOccurredAtFilter(period);
    const hasPeriodFilter = Boolean(period.start || period.end);

    const [before, during, reversals, allTime] = await Promise.all([
      period.start
        ? this.sumByType(tx, fund.id, { occurredAt: { lt: period.start } })
        : Promise.resolve(this.emptyTypeSummary()),
      this.sumByType(tx, fund.id, occurredAtFilter ? { occurredAt: occurredAtFilter } : {}),
      this.sumByType(tx, fund.id, {
        ...(occurredAtFilter ? { occurredAt: occurredAtFilter } : {}),
        reversesId: { not: null },
      }),
      hasPeriodFilter ? this.sumByType(tx, fund.id, {}) : Promise.resolve(null),
    ]);

    const { INCOME, EXPENSE } = TransactionType;
    const opening = fund.openingBalance.plus(before(INCOME).amount).minus(before(EXPENSE).amount);
    const periodIncome = during(INCOME);
    const periodExpense = during(EXPENSE);
    const closing = opening.plus(periodIncome.amount).minus(periodExpense.amount);

    const liveTotals = allTime ?? during;
    const currentBalance = fund.openingBalance
      .plus(liveTotals(INCOME).amount)
      .minus(liveTotals(EXPENSE).amount);

    const closingNumber = toMoneyNumber(closing);
    return {
      openingBalance: toMoneyNumber(opening),
      totalIncome: toMoneyNumber(periodIncome.amount),
      incomeFromReversals: toMoneyNumber(reversals(INCOME).amount),
      totalExpense: toMoneyNumber(periodExpense.amount),
      expenseFromReversals: toMoneyNumber(reversals(EXPENSE).amount),
      balance: closingNumber,
      closingBalance: closingNumber,
      currentBalance: toMoneyNumber(currentBalance),
      transactionCount: periodIncome.count + periodExpense.count,
      incomeCount: periodIncome.count,
      expenseCount: periodExpense.count,
    };
  }

  private emptyTypeSummary() {
    return () => ({ amount: ZERO, count: 0 });
  }

  private async sumByType(
    tx: Prisma.TransactionClient,
    fundId: string,
    where: Prisma.FundTransactionWhereInput,
  ): Promise<(type: TransactionType) => { amount: Prisma.Decimal; count: number }> {
    const rows = await tx.fundTransaction.groupBy({
      by: ['type'],
      where: { ...where, fundId },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return (type: TransactionType) => {
      const matched = rows.find((row) => row.type === type);
      return {
        amount: matched?._sum.amount ?? ZERO,
        count: matched?._count._all ?? 0,
      };
    };
  }

  private encodeLedgerCursor(row: { occurredAt: Date; createdAt: Date; id: string }): string {
    const payload = JSON.stringify({
      o: row.occurredAt.toISOString(),
      c: row.createdAt.toISOString(),
      id: row.id,
    });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  private async resolveLedgerCursor(
    tx: Prisma.TransactionClient,
    fundId: string,
    rawCursor: string,
  ): Promise<LedgerCursorTuple> {
    const trimmed = rawCursor.trim();
    if (!trimmed) {
      throw new BadRequestException('Con trỏ phân trang sổ quỹ không hợp lệ');
    }

    // Tương thích ngược nếu client truyền UUID giao dịch trực tiếp
    if (UUID_REGEX.test(trimmed)) {
      const row = await tx.fundTransaction.findFirst({
        where: { id: trimmed, fundId },
        select: { id: true, occurredAt: true, createdAt: true },
      });
      if (!row) {
        throw new BadRequestException('Con trỏ phân trang sổ quỹ không hợp lệ hoặc ngoài quỹ này');
      }
      return {
        occurredAt: row.occurredAt,
        createdAt: row.createdAt,
        id: row.id,
      };
    }

    try {
      const parsed = JSON.parse(Buffer.from(trimmed, 'base64url').toString('utf8')) as {
        o?: unknown;
        c?: unknown;
        id?: unknown;
      };
      if (
        typeof parsed.o !== 'string' ||
        typeof parsed.c !== 'string' ||
        typeof parsed.id !== 'string' ||
        !UUID_REGEX.test(parsed.id)
      ) {
        throw new Error('Invalid cursor shape');
      }
      const occurredAt = new Date(parsed.o);
      const createdAt = new Date(parsed.c);
      if (Number.isNaN(occurredAt.getTime()) || Number.isNaN(createdAt.getTime())) {
        throw new Error('Invalid cursor timestamp');
      }
      return { occurredAt, createdAt, id: parsed.id };
    } catch {
      throw new BadRequestException('Con trỏ phân trang sổ quỹ không hợp lệ');
    }
  }

  private buildLedgerKeysetWhere(cursor: LedgerCursorTuple): Prisma.FundTransactionWhereInput {
    return {
      OR: [
        { occurredAt: { lt: cursor.occurredAt } },
        { occurredAt: cursor.occurredAt, createdAt: { lt: cursor.createdAt } },
        {
          occurredAt: cursor.occurredAt,
          createdAt: cursor.createdAt,
          id: { lt: cursor.id },
        },
      ],
    };
  }

  /** Tên người ghi sổ theo hồ sơ trong dòng họ; hồ sơ REMOVED hiện "Khuyết danh" (BR-13). */
  private async loadNames(clanId: string, accountIds: string[]): Promise<Map<string, string>> {
    const uniqueIds = Array.from(new Set(accountIds));
    if (uniqueIds.length === 0) return new Map();

    const where = { clanId, accountId: { in: uniqueIds } };
    const profileFields = { fullName: true, status: true } as const;
    const [links, ownProfiles] = await Promise.all([
      this.prisma.accountProfileLink.findMany({
        where,
        select: { accountId: true, profile: { select: profileFields } },
      }),
      this.prisma.memberProfile.findMany({ where, select: { accountId: true, ...profileFields } }),
    ]);
    const nameOf = (profile: { fullName: string; status: MemberStatus }) =>
      profile.status === MemberStatus.REMOVED ? ANONYMOUS_PROFILE_NAME : profile.fullName;
    return new Map([
      ...ownProfiles.map((own) => [own.accountId!, nameOf(own)] as const),
      ...links.map((link) => [link.accountId, nameOf(link.profile)] as const),
    ]);
  }

  private mapLedgerItem(row: LedgerTransactionRow, names: Map<string, string>): FundLedgerItemDto {
    return {
      id: row.id,
      fundId: row.fundId,
      fundName: row.fund.name,
      branchId: row.fund.branchId,
      type: row.type,
      currency: 'VND',
      amount: toMoneyNumber(row.amount),
      occurredDate: getTodayVietnamDateKey(row.occurredAt),
      description: row.description,
      beneficiaryName: row.beneficiaryName,
      contributionRequestId: row.contributionRequestId,
      campaignId: row.contributionRequest?.campaignId ?? null,
      campaignName: row.contributionRequest?.campaign?.name ?? null,
      reversesId: row.reversesId,
      reversedById: row.reversedBy?.id ?? null,
      adjustmentOfId: row.adjustmentOfId,
      adjustedById: row.adjustedBy?.id ?? null,
      isReversed: row.reversedBy !== null,
      isReversal: row.reversesId !== null,
      createdById: row.createdById,
      createdByName: names.get(row.createdById) ?? ANONYMOUS_PROFILE_NAME,
      createdAt: row.createdAt.toISOString(),
      vouchers: row.financialVouchers.map((voucher) => ({
        mediaId: voucher.mediaAssetId,
        fileName: voucher.fileName,
        mimeType: voucher.fileType,
        sizeBytes: voucher.fileSize,
      })),
    };
  }
}
