import { BadRequestException, Injectable } from '@nestjs/common';
import { MemberStatus, Prisma, RequestStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { toMoneyNumber } from '../funds/fund-ledger';
import { getTodayVietnamDateKey } from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { CsvCell, toCsv } from './csv';
import {
  ContributionReportDto,
  ContributionReportItemDto,
  ContributionReportItemsQueryDto,
  ContributionReportQueryDto,
} from './dto';
import { formatDateKey, formatTimestamp, ReportFile } from './report-file';
import {
  FundReportScope,
  parseReportPeriod,
  REPORT_AUDIT_ENTITY_TYPE,
  ReportScopeService,
} from './report-scope.service';

type Db = Prisma.TransactionClient;

interface Contributor {
  name: string;
  branchName: string | null;
  generation: number | null;
}

const UNKNOWN_CONTRIBUTOR: Contributor = {
  name: ANONYMOUS_PROFILE_NAME,
  branchName: null,
  generation: null,
};

const CONTRIBUTOR_PROFILE = {
  fullName: true,
  status: true,
  generation: true,
  branch: { select: { name: true } },
} satisfies Prisma.MemberProfileSelect;

function toContributor(
  profile: Prisma.MemberProfileGetPayload<{ select: typeof CONTRIBUTOR_PROFILE }>,
): Contributor {
  if (profile.status === MemberStatus.REMOVED) return UNKNOWN_CONTRIBUTOR;
  return {
    name: profile.fullName,
    branchName: profile.branch?.name ?? null,
    generation: profile.generation,
  };
}

const ITEM_INCLUDE = {
  transaction: { select: { id: true } },
  campaign: { select: { name: true, fund: { select: { id: true, name: true } } } },
} satisfies Prisma.ContributionRequestInclude;

const ITEM_ORDER = [
  { transferredAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ContributionRequestOrderByWithRelationInput[];

/**
 * UC-35: đóng góp đã xác nhận theo từng cá nhân. Chỉ tính yêu cầu đã duyệt có khoản thu chưa bị đảo,
 * nên khoản chờ, bị từ chối, bị đảo và bút toán đảo của khoản chi không được tính (ADR-0004 mục 4).
 */
@Injectable()
export class ContributionReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly audit: AuditService,
  ) {}

  async getReport(
    user: AuthUser,
    query: ContributionReportQueryDto,
  ): Promise<ContributionReportDto> {
    const { clanId, where } = await this.buildWhere(user, query, 'VIEW_CONTRIBUTION_REPORT');
    return this.summarize(this.prisma, clanId, where);
  }

  /** Chi tiết từng khoản để đối chiếu với tổng ở `getReport`. */
  async listItems(
    user: AuthUser,
    query: ContributionReportItemsQueryDto,
  ): Promise<PaginatedResult<ContributionReportItemDto>> {
    const { clanId, where } = await this.buildWhere(user, query, 'VIEW_CONTRIBUTION_REPORT');
    const limit = query.limit ?? 20;
    const rows = await this.prisma.contributionRequest.findMany({
      where: { AND: [where, await this.afterCursor(where, query.cursor)] },
      include: ITEM_INCLUDE,
      orderBy: ITEM_ORDER,
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: this.toItems(
        page,
        await this.loadContributors(
          this.prisma,
          clanId,
          page.map((row) => row.requesterId),
        ),
      ),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async exportCsv(user: AuthUser, query: ContributionReportQueryDto): Promise<ReportFile> {
    const { clanId, branchId, where } = await this.buildWhere(
      user,
      query,
      'EXPORT_CONTRIBUTION_REPORT',
    );
    // Tổng và chi tiết phải lấy từ cùng một ảnh chụp dữ liệu để khớp nhau trong tệp
    const { report, items, fund, campaign } = await this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.contributionRequest.findMany({
          where,
          include: ITEM_INCLUDE,
          orderBy: ITEM_ORDER,
        });
        const people = await this.loadContributors(
          tx,
          clanId,
          rows.map((row) => row.requesterId),
        );
        return {
          report: this.buildSummaryFromRows(rows, people),
          items: this.toItems(rows, people),
          fund: query.fundId
            ? await tx.fund.findUnique({ where: { id: query.fundId }, select: { name: true } })
            : null,
          campaign: query.campaignId
            ? await tx.campaign.findUnique({
                where: { id: query.campaignId },
                select: { name: true, fund: { select: { name: true } } },
              })
            : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 },
    );
    await this.audit.log({
      actorId: user.id,
      action: 'EXPORT_CONTRIBUTION_REPORT',
      entityType: REPORT_AUDIT_ENTITY_TYPE,
      entityId: clanId,
      after: {
        clanId,
        branchId,
        fundId: query.fundId ?? null,
        campaignId: query.campaignId ?? null,
        contributorId: query.contributorId ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
        format: 'csv',
        contributionCount: report.contributionCount,
      },
    });

    // Chỉ lấy tên từ chính kết quả: tra hồ sơ theo mã sẽ lộ tên người không góp vào quỹ mình quản lý
    const contributorLabel = query.contributorId
      ? (report.contributors[0]?.contributorName ??
        `Không có khoản phù hợp (mã ${query.contributorId})`)
      : 'Tất cả';
    const rows: CsvCell[][] = [
      ['Báo cáo đóng góp theo cá nhân'],
      ['Quỹ', fund?.name ?? campaign?.fund.name ?? 'Tất cả quỹ được quản lý'],
      ['Đợt huy động', campaign?.name ?? 'Tất cả'],
      ['Người đóng góp', contributorLabel],
      ['Từ ngày', query.from ? formatDateKey(query.from) : 'Không giới hạn'],
      ['Đến ngày', query.to ? formatDateKey(query.to) : 'Không giới hạn'],
      ['Thời điểm xuất', formatTimestamp(report.generatedAt)],
      ['Đơn vị', report.currency],
      [],
      ['Tổng hợp theo cá nhân'],
      ['Người đóng góp', 'Chi', 'Đời', 'Số khoản', 'Tổng tiền'],
      ...report.contributors.map((row) => [
        row.contributorName,
        row.branchName,
        row.generation,
        row.contributionCount,
        row.totalAmount,
      ]),
      ['Tổng cộng', null, null, report.contributionCount, report.totalAmount],
      [],
      ['Chi tiết từng khoản'],
      ['Ngày chuyển', 'Người đóng góp', 'Quỹ', 'Đợt huy động', 'Số tiền', 'Mã đóng góp', 'Mã giao dịch'],
      ...items.map((item) => [
        formatDateKey(item.transferredDate),
        item.contributorName,
        item.fundName,
        item.campaignName,
        item.amount,
        item.contributionId,
        item.transactionId,
      ]),
    ];
    return {
      fileName: `bao-cao-dong-gop_${getTodayVietnamDateKey()}.csv`,
      content: toCsv(rows),
    };
  }

  private async buildWhere(
    user: AuthUser,
    query: ContributionReportQueryDto,
    action: string,
  ): Promise<Omit<FundReportScope, 'funds'> & { where: Prisma.ContributionRequestWhereInput }> {
    const { start, end } = parseReportPeriod(query.from, query.to);
    const { clanId, branchId, funds } = await this.scope.resolveFunds(user, query, action);
    return {
      clanId,
      branchId,
      where: {
        status: RequestStatus.APPROVED,
        campaignId: query.campaignId,
        requesterId: query.contributorId,
        transferredAt: { gte: start, lte: end },
        campaign: { fund: funds },
        transaction: { is: { reversedBy: { is: null } } },
      },
    };
  }

  private buildSummaryFromGroups(
    groups: Array<{
      requesterId: string;
      totalAmount: Prisma.Decimal;
      contributionCount: number;
    }>,
    people: Map<string, Contributor>,
  ): ContributionReportDto {
    const contributors = groups
      .map((group) => {
        const person = people.get(group.requesterId) ?? UNKNOWN_CONTRIBUTOR;
        return {
          contributorId: group.requesterId,
          contributorName: person.name,
          branchName: person.branchName,
          generation: person.generation,
          totalAmount: toMoneyNumber(group.totalAmount),
          contributionCount: group.contributionCount,
        };
      })
      .sort(
        (a, b) =>
          a.contributorName.localeCompare(b.contributorName, 'vi') ||
          a.contributorId.localeCompare(b.contributorId),
      );
    return {
      groupBy: 'person',
      generatedAt: new Date().toISOString(),
      currency: 'VND',
      totalAmount: toMoneyNumber(
        groups.reduce((total, group) => total.plus(group.totalAmount), new Prisma.Decimal(0)),
      ),
      contributionCount: contributors.reduce((count, row) => count + row.contributionCount, 0),
      contributors,
    };
  }

  private buildSummaryFromRows(
    rows: Array<{ requesterId: string; amount: Prisma.Decimal }>,
    people: Map<string, Contributor>,
  ): ContributionReportDto {
    const grouped = new Map<
      string,
      { requesterId: string; totalAmount: Prisma.Decimal; contributionCount: number }
    >();
    for (const row of rows) {
      const existing = grouped.get(row.requesterId);
      if (existing) {
        existing.totalAmount = existing.totalAmount.plus(row.amount);
        existing.contributionCount += 1;
      } else {
        grouped.set(row.requesterId, {
          requesterId: row.requesterId,
          totalAmount: new Prisma.Decimal(row.amount),
          contributionCount: 1,
        });
      }
    }
    return this.buildSummaryFromGroups(Array.from(grouped.values()), people);
  }

  private async summarize(
    db: Db,
    clanId: string,
    where: Prisma.ContributionRequestWhereInput,
    loadedPeople?: Map<string, Contributor>,
  ): Promise<ContributionReportDto> {
    const groups = await db.contributionRequest.groupBy({
      by: ['requesterId'],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    });
    const people =
      loadedPeople ??
      (await this.loadContributors(
        db,
        clanId,
        groups.map((group) => group.requesterId),
      ));
    return this.buildSummaryFromGroups(
      groups.map((group) => ({
        requesterId: group.requesterId,
        totalAmount: group._sum.amount ?? new Prisma.Decimal(0),
        contributionCount: group._count._all,
      })),
      people,
    );
  }

  private toItems(
    rows: Array<Prisma.ContributionRequestGetPayload<{ include: typeof ITEM_INCLUDE }>>,
    people: Map<string, Contributor>,
  ): ContributionReportItemDto[] {
    return rows.map((row) => ({
      contributionId: row.id,
      transactionId: row.transaction!.id,
      contributorId: row.requesterId,
      contributorName: (people.get(row.requesterId) ?? UNKNOWN_CONTRIBUTOR).name,
      fundId: row.campaign.fund.id,
      fundName: row.campaign.fund.name,
      campaignId: row.campaignId,
      campaignName: row.campaign.name,
      transferredDate: getTodayVietnamDateKey(row.transferredAt),
      amount: toMoneyNumber(row.amount),
    }));
  }

  /** Hồ sơ đã xóa mềm hiện "Khuyết danh" và không kèm chi, đời (BR-13); số tiền vẫn giữ trong tổng. */
  private async loadContributors(
    db: Db,
    clanId: string,
    accountIds: string[],
  ): Promise<Map<string, Contributor>> {
    const uniqueIds = [...new Set(accountIds)];
    if (uniqueIds.length === 0) return new Map();
    const links = await db.accountProfileLink.findMany({
      where: { clanId, accountId: { in: uniqueIds } },
      select: { accountId: true, profile: { select: CONTRIBUTOR_PROFILE } },
    });
    const result = new Map<string, Contributor>();
    for (const link of links) {
      result.set(link.accountId, toContributor(link.profile));
    }
    // Dữ liệu cũ chỉ liên kết qua `MemberProfile.accountId` (ADR-0002)
    const missingAccountIds = uniqueIds.filter((id) => !result.has(id));
    if (missingAccountIds.length > 0) {
      const ownProfiles = await db.memberProfile.findMany({
        where: { clanId, accountId: { in: missingAccountIds } },
        select: { accountId: true, ...CONTRIBUTOR_PROFILE },
      });
      for (const own of ownProfiles) {
        if (own.accountId) {
          result.set(own.accountId, toContributor(own));
        }
      }
    }
    return result;
  }

  /** Điều kiện lấy các dòng sau con trỏ, theo `transferredAt desc, id desc`. */
  private async afterCursor(
    where: Prisma.ContributionRequestWhereInput,
    cursor: string | undefined,
  ): Promise<Prisma.ContributionRequestWhereInput> {
    if (!cursor) return {};
    const row = await this.prisma.contributionRequest.findFirst({
      where: { AND: [where, { id: cursor.trim() }] },
      select: { id: true, transferredAt: true },
    });
    if (!row) {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ hoặc ngoài phạm vi được xem');
    }
    return {
      OR: [
        { transferredAt: { lt: row.transferredAt } },
        { transferredAt: row.transferredAt, id: { lt: row.id } },
      ],
    };
  }
}
