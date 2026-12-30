import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ContentStatus, Prisma, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { normalizePostCategoryInput, resolveCategoryLabel } from '../feed/dto/feed-constants';
import { getTodayVietnamDateKey, resolveMemberClanId } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import {
  EngagementCategorySummaryDto,
  EngagementMonthPointDto,
  EngagementReportDto,
  EngagementReportQueryDto,
  EngagementScopeDto,
  MAX_ENGAGEMENT_YEAR,
  MIN_ENGAGEMENT_YEAR,
} from './engagement-report.dto';

const MAX_ENGAGEMENT_MONTHS = 24;
const DEFAULT_TRAILING_MONTHS = 6;

const COUNTING_RULE =
  'Chỉ tính bài viết đang xuất bản (PUBLISHED), bình luận đang hiển thị (PUBLISHED) và cảm xúc trên các bài viết đó; bài viết/bình luận đã chỉnh sửa vẫn được tính 1 lần; loại trừ bài viết/bình luận đã ẩn (HIDDEN) hoặc đã xóa (DELETED). Mốc tháng tính theo thời điểm tạo bài viết giờ Việt Nam (UTC+7), khớp v_tuong_tac_bai_viet.';

const BR11_NOTE =
  'Số liệu mô tả trung lập để hiển thị bảng/biểu đồ; hệ thống không tự động chấm điểm hay xếp loại mức độ gắn kết dòng họ (BR-11).';

interface EngagementViewerScope {
  clanId: string;
  isClanHead: boolean;
  managedBranchIds: string[];
}

interface RawEngagementRow {
  month: string;
  category: string;
  postCount: number;
  commentCount: number;
  reactionCount: number;
}

/**
 * B3-10 (UC-38): Dịch vụ thống kê tương tác bảng tin theo tháng và phạm vi (khớp `v_tuong_tac_bai_viet`).
 * - Chỉ tính bài viết `PUBLISHED`, bình luận `PUBLISHED` thuộc các bài đó và lượt `Reaction` trên các bài đó;
 *   loại trừ bài/bình luận đã ẩn (`HIDDEN`) hoặc đã xóa (`DELETED`).
 * - Tổng hợp trực tiếp bằng SQL CTE + `GROUP BY` có tham số hóa (không kéo bản ghi vào RAM, không tích Descartes giữa Comment và Reaction).
 * - Chuẩn hóa mốc thời gian theo UTC (`ADR-0013`) rồi quy đổi sang giờ Việt Nam (`Asia/Ho_Chi_Minh`) độc lập với session TimeZone của Postgres.
 * - Mọi tháng trống trong khoảng truy vấn được điền đủ với giá trị `0` để vẽ biểu đồ liên tục.
 * - Tuân thủ BR-11: chỉ xuất số liệu mô tả thực tế, không tự chấm điểm hay xếp hạng gắn kết.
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
    const viewer = this.resolveViewer(user);
    const { fromMonth, toMonth, monthKeys } = this.resolveMonthRange(query);

    const requestedScope: EngagementScopeDto = query.scope ?? 'ALL';
    if (requestedScope === 'TOAN_HO') {
      if (!viewer.isClanHead) {
        throw new ForbiddenException(
          'Chỉ Trưởng họ mới có quyền xem thống kê tương tác phạm vi Toàn họ (TOAN_HO)',
        );
      }
      if (query.branchId !== undefined) {
        throw new BadRequestException(
          'Không được truyền branchId khi thống kê ở phạm vi Toàn họ (TOAN_HO)',
        );
      }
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
      if (!viewer.isClanHead && !viewer.managedBranchIds.includes(branch.id)) {
        throw new ForbiddenException('Bạn không có quyền xem thống kê tương tác của chi khác');
      }
      resolvedBranchId = branch.id;
      resolvedBranchName = branch.name;
      effectiveScope = 'TRONG_CHI';
    } else if (!viewer.isClanHead) {
      effectiveScope = 'TRONG_CHI';
    }

    const scopeSql = this.buildScopeSql(viewer, effectiveScope, resolvedBranchId);
    const rawRows = await this.queryEngagementRows(viewer.clanId, fromMonth, toMonth, scopeSql);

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

      const normalizedCategory = normalizePostCategoryInput(row.category);
      const categoryKey =
        typeof normalizedCategory === 'string' ? normalizedCategory : row.category;
      const c = categoryMap.get(categoryKey) ?? {
        postCount: 0,
        commentCount: 0,
        reactionCount: 0,
      };
      c.postCount += posts;
      c.commentCount += comments;
      c.reactionCount += reactions;
      categoryMap.set(categoryKey, c);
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
        categoryLabel: resolveCategoryLabel(category),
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

  private resolveViewer(user: AuthUser): EngagementViewerScope {
    const clanId = resolveMemberClanId(this.policy, user);
    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter(
            (r) =>
              r.clanId === clanId &&
              r.type === RoleType.BRANCH_HEAD &&
              typeof r.branchId === 'string' &&
              r.branchId.length > 0,
          )
          .map((r) => r.branchId as string),
      ),
    );
    if (!isClanHead && managedBranchIds.length === 0) {
      throw new ForbiddenException('Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem thống kê tương tác');
    }
    return { clanId, isClanHead, managedBranchIds };
  }

  private buildScopeSql(
    viewer: EngagementViewerScope,
    scope: EngagementScopeDto,
    branchId: string | null,
  ): Prisma.Sql {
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
      return Prisma.sql`b."branchId" = ANY(${[...viewer.managedBranchIds]}::text[])`;
    }
    // scope === 'ALL'
    if (viewer.isClanHead) {
      return Prisma.sql`TRUE`;
    }
    return Prisma.sql`b."branchId" = ANY(${[...viewer.managedBranchIds]}::text[])`;
  }

  private async queryEngagementRows(
    clanId: string,
    fromMonth: string,
    toMonth: string,
    scopeSql: Prisma.Sql,
  ): Promise<RawEngagementRow[]> {
    const periodStart = new Date(`${fromMonth}-01T00:00:00.000+07:00`);
    const periodEndExclusive = new Date(`${this.shiftYearMonth(toMonth, 1)}-01T00:00:00.000+07:00`);
    const startUtcSql = Prisma.sql`(${periodStart.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
    const endUtcSql = Prisma.sql`(${periodEndExclusive.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

    return this.prisma.$queryRaw<RawEngagementRow[]>(Prisma.sql`
      WITH filtered_posts AS (
        SELECT
          b."id",
          b."category",
          TO_CHAR((b."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS "month"
        FROM "Post" b
        WHERE b."clanId" = ${clanId}
          AND b."status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
          AND b."createdAt" >= ${startUtcSql}
          AND b."createdAt" < ${endUtcSql}
          AND ${scopeSql}
      ),
      comment_counts AS (
        SELECT
          c."postId",
          COUNT(*)::int AS "commentCount"
        FROM "Comment" c
        INNER JOIN filtered_posts fp ON fp."id" = c."postId"
        WHERE c."status" = ${ContentStatus.PUBLISHED}::"ContentStatus"
        GROUP BY c."postId"
      ),
      reaction_counts AS (
        SELECT
          r."postId",
          COUNT(*)::int AS "reactionCount"
        FROM "Reaction" r
        INNER JOIN filtered_posts fp ON fp."id" = r."postId"
        GROUP BY r."postId"
      )
      SELECT
        fp."month",
        fp."category",
        COUNT(*)::int AS "postCount",
        COALESCE(SUM(cc."commentCount"), 0)::int AS "commentCount",
        COALESCE(SUM(rc."reactionCount"), 0)::int AS "reactionCount"
      FROM filtered_posts fp
      LEFT JOIN comment_counts cc ON cc."postId" = fp."id"
      LEFT JOIN reaction_counts rc ON rc."postId" = fp."id"
      GROUP BY fp."month", fp."category"
      ORDER BY fp."month" ASC, fp."category" ASC
    `);
  }

  private resolveMonthRange(query: EngagementReportQueryDto): {
    fromMonth: string;
    toMonth: string;
    monthKeys: string[];
  } {
    if (
      query.year !== undefined &&
      (query.fromMonth !== undefined || query.toMonth !== undefined)
    ) {
      throw new BadRequestException('Không truyền đồng thời year cùng fromMonth/toMonth');
    }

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
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
    if (!match) {
      throw new BadRequestException(`${label} phải có dạng YYYY-MM (tháng 01–12)`);
    }
    const yearNum = Number(match[1]);
    if (yearNum < MIN_ENGAGEMENT_YEAR || yearNum > MAX_ENGAGEMENT_YEAR) {
      throw new BadRequestException(
        `${label} chỉ hỗ trợ năm trong khoảng ${MIN_ENGAGEMENT_YEAR}–${MAX_ENGAGEMENT_YEAR}`,
      );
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
