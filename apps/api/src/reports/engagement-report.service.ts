import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ContentStatus, Prisma, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { getTodayVietnamDateKey, resolveMemberClanId } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import {
  EngagementCategorySummaryDto,
  EngagementMonthPointDto,
  EngagementReportDto,
  EngagementReportQueryDto,
  EngagementScopeDto,
} from './engagement-report.dto';

const MAX_ENGAGEMENT_MONTHS = 24;
const DEFAULT_TRAILING_MONTHS = 6;

const COUNTING_RULE =
  'Chỉ tính bài viết đang xuất bản (PUBLISHED), bình luận đang hiển thị (PUBLISHED) và cảm xúc trên các bài viết đó; loại trừ bài viết/bình luận đã ẩn (HIDDEN) hoặc đã xóa (DELETED). Mốc tháng tính theo thời điểm tạo bài viết giờ Việt Nam (UTC+7), khớp v_tuong_tac_bai_viet.';

const BR11_NOTE =
  'Số liệu mô tả trung lập để hiển thị bảng/biểu đồ; hệ thống không tự động chấm điểm hay xếp loại mức độ gắn kết dòng họ (BR-11).';

interface RawEngagementRow {
  month: string;
  category: string;
  postCount: number;
  commentCount: number;
  reactionCount: number;
}

interface EngagementViewer {
  clanId: string;
  isClanHead: boolean;
  allowedBranchIds: string[];
}

/**
 * B3-10 (UC-38): Dịch vụ thống kê tương tác bảng tin theo tháng và phạm vi (khớp `v_tuong_tac_bai_viet`).
 * - Chỉ tính bài viết `PUBLISHED`, bình luận `PUBLISHED` thuộc các bài đó và lượt `Reaction` trên các bài đó.
 * - Mọi tháng trống trong khoảng truy vấn được điền đủ với giá trị `0` đúng nghĩa để vẽ biểu đồ liên tục.
 * - Tuân thủ BR-11: chỉ xuất số liệu thực tế, không tự chấm điểm gắn kết.
 */
@Injectable()
export class EngagementReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
  ) {}

  async getEngagementReport(
    user: AuthUser,
    query: EngagementReportQueryDto = {},
  ): Promise<EngagementReportDto> {
    const viewer = await this.resolveViewer(user);
    const { fromMonth, toMonth, monthKeys } = this.resolveMonthRange(query);

    const requestedScope: EngagementScopeDto = query.scope ?? 'ALL';
    if (requestedScope === 'TOAN_HO' && query.branchId !== undefined) {
      throw new BadRequestException(
        'Không được truyền branchId khi thống kê ở phạm vi Toàn họ (TOAN_HO)',
      );
    }

    let resolvedBranchId: string | null = null;
    let resolvedBranchName: string | null = null;
    let effectiveScope: EngagementScopeDto = requestedScope;

    if (query.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: query.branchId },
        select: { id: true, clanId: true, name: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(branch.id)) {
        throw new ForbiddenException('Bạn không có quyền xem thống kê tương tác của chi khác');
      }
      resolvedBranchId = branch.id;
      resolvedBranchName = branch.name;
      effectiveScope = 'TRONG_CHI';
    }

    const scopeSql = this.buildScopeSql(viewer, effectiveScope, resolvedBranchId);
    const rawRows =
      scopeSql === null
        ? []
        : await this.queryEngagementRows(viewer.clanId, fromMonth, toMonth, scopeSql);

    const monthMap = new Map<
      string,
      { postCount: number; commentCount: number; reactionCount: number }
    >();
    const categoryMap = new Map<
      string,
      { postCount: number; commentCount: number; reactionCount: number }
    >();

    for (const row of rawRows) {
      const posts = Number(row.postCount ?? 0);
      const comments = Number(row.commentCount ?? 0);
      const reactions = Number(row.reactionCount ?? 0);

      const m = monthMap.get(row.month) ?? { postCount: 0, commentCount: 0, reactionCount: 0 };
      m.postCount += posts;
      m.commentCount += comments;
      m.reactionCount += reactions;
      monthMap.set(row.month, m);

      const c = categoryMap.get(row.category) ?? {
        postCount: 0,
        commentCount: 0,
        reactionCount: 0,
      };
      c.postCount += posts;
      c.commentCount += comments;
      c.reactionCount += reactions;
      categoryMap.set(row.category, c);
    }

    let totalPosts = 0;
    let totalComments = 0;
    let totalReactions = 0;

    const months: EngagementMonthPointDto[] = monthKeys.map((month) => {
      const entry = monthMap.get(month) ?? { postCount: 0, commentCount: 0, reactionCount: 0 };
      totalPosts += entry.postCount;
      totalComments += entry.commentCount;
      totalReactions += entry.reactionCount;
      const [yyyy, mm] = month.split('-');
      return {
        month,
        label: `${mm}/${yyyy}`,
        postCount: entry.postCount,
        commentCount: entry.commentCount,
        reactionCount: entry.reactionCount,
        totalInteractions: entry.commentCount + entry.reactionCount,
      };
    });

    const byCategory: EngagementCategorySummaryDto[] = Array.from(categoryMap.entries())
      .map(([category, entry]) => ({
        category,
        postCount: entry.postCount,
        commentCount: entry.commentCount,
        reactionCount: entry.reactionCount,
        totalInteractions: entry.commentCount + entry.reactionCount,
      }))
      .sort(
        (a, b) =>
          b.totalInteractions - a.totalInteractions ||
          b.postCount - a.postCount ||
          a.category.localeCompare(b.category),
      );

    return {
      clanId: viewer.clanId,
      scope: effectiveScope,
      branchId: resolvedBranchId,
      branchName: resolvedBranchName,
      fromMonth,
      toMonth,
      totals: {
        postCount: totalPosts,
        commentCount: totalComments,
        reactionCount: totalReactions,
        totalInteractions: totalComments + totalReactions,
      },
      months,
      byCategory,
      countingRule: COUNTING_RULE,
      note: BR11_NOTE,
      generatedAt: new Date().toISOString(),
    };
  }

  private async resolveViewer(user: AuthUser): Promise<EngagementViewer> {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId =
      user.profileLinks.find((link) => link.clanId === clanId)?.profileId ?? user.profileId;
    const profile = profileId
      ? await this.prisma.memberProfile.findFirst({
          where: { id: profileId, clanId },
          select: { branchId: true },
        })
      : null;
    const managedBranchIds = user.roles
      .filter((role) => role.type === RoleType.BRANCH_HEAD && role.clanId === clanId)
      .map((role) => role.branchId);
    return {
      clanId,
      isClanHead: this.policy.isClanHead(user, clanId),
      allowedBranchIds: Array.from(new Set([profile?.branchId, ...managedBranchIds])).filter(
        (id): id is string => Boolean(id),
      ),
    };
  }

  private buildScopeSql(
    viewer: EngagementViewer,
    scope: EngagementScopeDto,
    branchId: string | null,
  ): Prisma.Sql | null {
    if (branchId) {
      return Prisma.sql`b."branchId" = ${branchId}`;
    }
    if (scope === 'TOAN_HO') {
      return Prisma.sql`b."branchId" IS NULL`;
    }
    if (scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        return Prisma.sql`b."branchId" IS NOT NULL`;
      }
      if (viewer.allowedBranchIds.length === 0) {
        return null;
      }
      return Prisma.sql`b."branchId" = ANY(${viewer.allowedBranchIds}::text[])`;
    }
    // scope === 'ALL'
    if (viewer.isClanHead) {
      return Prisma.sql`TRUE`;
    }
    if (viewer.allowedBranchIds.length === 0) {
      return Prisma.sql`b."branchId" IS NULL`;
    }
    return Prisma.sql`(b."branchId" IS NULL OR b."branchId" = ANY(${viewer.allowedBranchIds}::text[]))`;
  }

  private async queryEngagementRows(
    clanId: string,
    fromMonth: string,
    toMonth: string,
    scopeSql: Prisma.Sql,
  ): Promise<RawEngagementRow[]> {
    const periodStart = new Date(`${fromMonth}-01T00:00:00.000+07:00`);
    const periodEndExclusive = new Date(`${this.shiftYearMonth(toMonth, 1)}-01T00:00:00.000+07:00`);

    return this.prisma.$queryRaw<RawEngagementRow[]>(Prisma.sql`
      WITH post_engagement AS (
        SELECT
          b."id" AS "postId",
          b."category" AS "category",
          TO_CHAR(b."createdAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS "month",
          COUNT(DISTINCT c."id") FILTER (
            WHERE c."status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
          )::int AS "commentCount",
          COUNT(DISTINCT r."id")::int AS "reactionCount"
        FROM "Post" b
        LEFT JOIN "Comment" c ON c."postId" = b."id"
        LEFT JOIN "Reaction" r ON r."postId" = b."id"
        WHERE b."clanId" = ${clanId}
          AND b."status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
          AND b."createdAt" >= ${periodStart}
          AND b."createdAt" < ${periodEndExclusive}
          AND ${scopeSql}
        GROUP BY b."id", b."category", b."createdAt"
      )
      SELECT
        "month",
        "category",
        COUNT(*)::int AS "postCount",
        COALESCE(SUM("commentCount"), 0)::int AS "commentCount",
        COALESCE(SUM("reactionCount"), 0)::int AS "reactionCount"
      FROM post_engagement
      GROUP BY "month", "category"
      ORDER BY "month" ASC, "category" ASC
    `);
  }

  private resolveMonthRange(query: EngagementReportQueryDto): {
    fromMonth: string;
    toMonth: string;
    monthKeys: string[];
  } {
    const currentMonth = getTodayVietnamDateKey().slice(0, 7);

    let fromMonth: string;
    let toMonth: string;

    if (query.fromMonth || query.toMonth) {
      fromMonth = query.fromMonth ?? query.toMonth!;
      toMonth = query.toMonth ?? query.fromMonth!;
    } else if (query.year !== undefined) {
      fromMonth = `${query.year}-01`;
      toMonth = `${query.year}-12`;
    } else {
      toMonth = currentMonth;
      fromMonth = this.shiftYearMonth(currentMonth, -(DEFAULT_TRAILING_MONTHS - 1));
    }

    this.assertValidYearMonth(fromMonth, 'fromMonth');
    this.assertValidYearMonth(toMonth, 'toMonth');

    if (fromMonth > toMonth) {
      throw new BadRequestException(
        'Tháng bắt đầu (fromMonth) không được sau tháng kết thúc (toMonth)',
      );
    }

    const monthKeys = this.enumerateYearMonths(fromMonth, toMonth);
    if (monthKeys.length > MAX_ENGAGEMENT_MONTHS) {
      throw new BadRequestException(
        `Khoảng thống kê tương tác tối đa ${MAX_ENGAGEMENT_MONTHS} tháng`,
      );
    }

    return { fromMonth, toMonth, monthKeys };
  }

  private assertValidYearMonth(value: string, label: string): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      throw new BadRequestException(`${label} phải có dạng YYYY-MM (tháng 01–12)`);
    }
  }

  private shiftYearMonth(ym: string, deltaMonths: number): string {
    const [yearStr, monthStr] = ym.split('-');
    const total = Number(yearStr) * 12 + (Number(monthStr) - 1) + deltaMonths;
    const nextYear = Math.floor(total / 12);
    const nextMonth = (total % 12) + 1;
    return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
  }

  private enumerateYearMonths(fromMonth: string, toMonth: string): string[] {
    const keys: string[] = [];
    let cursor = fromMonth;
    while (cursor <= toMonth) {
      keys.push(cursor);
      if (keys.length > MAX_ENGAGEMENT_MONTHS + 1) break;
      cursor = this.shiftYearMonth(cursor, 1);
    }
    return keys;
  }
}
