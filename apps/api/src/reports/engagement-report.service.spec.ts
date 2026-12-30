import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ContentStatus, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { ContributionReportService } from './contribution-report.service';
import { DemographicReportService } from './demographic-report.service';
import { EngagementReportQueryDto } from './engagement-report.dto';
import { EngagementReportService } from './engagement-report.service';
import { FinancialReportService } from './financial-report.service';
import { ReportsController } from './reports.controller';

interface MockPost {
  id: string;
  clanId: string;
  branchId: string | null;
  category: string;
  status: ContentStatus;
  createdAt: Date;
  comments: Array<{ id: string; status: ContentStatus }>;
  reactions: Array<{ id: string }>;
}

describe('EngagementReportService — B3-10 (UC-38): Thống kê tương tác theo tháng & BR-11', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const branchC = '22222222-2222-4222-8222-222222222223';
  const otherClanBranch = '22222222-2222-4222-8222-222222222299';

  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const branchHeadB: AuthUser = {
    id: 'acc-bh-b',
    profileId: 'prof-bh-b',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-bh-b' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchB }],
  };

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
    roles: [],
  };

  const memberNoBranch: AuthUser = {
    id: 'acc-member-no-branch',
    profileId: 'prof-no-branch',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-no-branch' }],
    roles: [],
  };

  const techSupport: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function toVietnamYearMonth(d: Date): string {
    const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    const yyyy = vn.getUTCFullYear();
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
  }

  function makeHarness(seedPosts: MockPost[]) {
    const branches = [
      { id: branchA, clanId, name: 'Chi Trưởng' },
      { id: branchB, clanId, name: 'Chi Thứ' },
      { id: branchC, clanId, name: 'Chi Ba' },
      { id: otherClanBranch, clanId: otherClanId, name: 'Chi Họ Khác' },
    ];
    const profiles = [
      { id: 'prof-head', clanId, branchId: branchA },
      { id: 'prof-bh-b', clanId, branchId: branchA },
      { id: 'prof-member-a', clanId, branchId: branchA },
      { id: 'prof-no-branch', clanId, branchId: null },
    ];

    const prisma: any = {
      memberProfile: {
        findFirst: jest.fn(
          async ({ where }: any) =>
            profiles.find((p) => p.id === where.id && p.clanId === where.clanId) ?? null,
        ),
      },
      branch: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) =>
            branches.find((b) => b.id === where.id) ?? null,
        ),
      },
      post: { findMany: jest.fn() },
      comment: { findMany: jest.fn() },
      reaction: { findMany: jest.fn() },
      // Mô phỏng đúng SQL CTE (filtered_posts + comment_counts + reaction_counts)
      $queryRaw: jest.fn(
        async (sql: { strings?: readonly string[]; values?: readonly unknown[] }) => {
          const text = (sql?.strings ?? []).join('?');
          const values = sql?.values ?? [];
          const qClanId = values[0] as string;
          const postStatus = values[1] as ContentStatus;
          const periodStart = new Date(values[2] as string);
          const periodEndExclusive = new Date(values[3] as string);
          const commentStatus = values[values.length - 1] as ContentStatus;
          const hasScopeParam = values.length === 6;
          const scopeParam = hasScopeParam ? values[4] : undefined;

          const filtered = seedPosts.filter((p) => {
            if (p.clanId !== qClanId || p.status !== postStatus) return false;
            if (p.createdAt.getTime() < periodStart.getTime()) return false;
            if (p.createdAt.getTime() >= periodEndExclusive.getTime()) return false;

            if (text.includes('b."branchId" = ANY(')) {
              const allowed = scopeParam as string[];
              if (text.includes('b."branchId" IS NULL OR')) {
                return p.branchId === null || (p.branchId !== null && allowed.includes(p.branchId));
              }
              return p.branchId !== null && allowed.includes(p.branchId);
            }
            if (text.includes('b."branchId" IS NULL')) {
              return p.branchId === null;
            }
            if (text.includes('b."branchId" IS NOT NULL')) {
              return p.branchId !== null;
            }
            if (typeof scopeParam === 'string') {
              return p.branchId === scopeParam;
            }
            return true;
          });

          const buckets = new Map<
            string,
            {
              month: string;
              category: string;
              postCount: number;
              commentCount: number;
              reactionCount: number;
            }
          >();
          for (const p of filtered) {
            const month = toVietnamYearMonth(p.createdAt);
            const key = `${month}::${p.category}`;
            const cur = buckets.get(key) ?? {
              month,
              category: p.category,
              postCount: 0,
              commentCount: 0,
              reactionCount: 0,
            };
            cur.postCount += 1;
            cur.commentCount += p.comments.filter((c) => c.status === commentStatus).length;
            cur.reactionCount += p.reactions.length;
            buckets.set(key, cur);
          }

          return Array.from(buckets.values()).sort(
            (a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category),
          );
        },
      ),
    };

    const policy = new PolicyService();
    const service = new EngagementReportService(prisma as unknown as PrismaService, policy);
    const controller = new ReportsController(
      {} as FinancialReportService,
      {} as ContributionReportService,
      {} as DemographicReportService,
      service,
    );
    return { controller, service, prisma };
  }

  it('tổng hợp bài/bình luận/cảm xúc bằng SQL GROUP BY (không kéo RAM), loại bài & bình luận HIDDEN/DELETED, điền 0 cho tháng rỗng và tuân thủ BR-11', async () => {
    const posts: MockPost[] = [
      // Tháng 01/2026 — Toàn họ: 1 bài PUBLISHED (2 cmt PUBLISHED, 1 HIDDEN, 1 DELETED; 3 reaction)
      {
        id: 'p1',
        clanId,
        branchId: null,
        category: 'BAO_HY',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-12T10:00:00.000+07:00'),
        comments: [
          { id: 'c1', status: ContentStatus.PUBLISHED },
          { id: 'c2', status: ContentStatus.PUBLISHED },
          { id: 'c3', status: ContentStatus.HIDDEN },
          { id: 'c4', status: ContentStatus.DELETED },
        ],
        reactions: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }],
      },
      // Tháng 01/2026 — Chi A lúc 23:30 ngày 31/01 giờ VN (= 16:30 UTC): 1 bài PUBLISHED (1 cmt, 2 reaction)
      {
        id: 'p2',
        clanId,
        branchId: branchA,
        category: 'KY_NIEM_GIA_DINH',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-31T23:30:00.000+07:00'),
        comments: [{ id: 'c5', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'r4' }, { id: 'r5' }],
      },
      // Tháng 01/2026 — Bài HIDDEN (PHẢI BỊ LOẠI kể cả cmt/reaction bên trong)
      {
        id: 'p3-hidden',
        clanId,
        branchId: null,
        category: 'BAO_HY',
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-01-20T09:00:00.000+07:00'),
        comments: [{ id: 'c6', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'r6' }, { id: 'r7' }],
      },
      // Tháng 02/2026 — KHÔNG CÓ BÀI NÀO -> tháng 02/2026 phải trả về 0
      // Tháng 03/2026 — Chi B lúc 00:15 ngày 01/03 giờ VN (= 28/02 17:15 UTC): 1 bài PUBLISHED (4 cmt, 5 reaction)
      {
        id: 'p4-branch-b',
        clanId,
        branchId: branchB,
        category: 'KHUYEN_HOC_THANH_TICH',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-03-01T00:15:00.000+07:00'),
        comments: [
          { id: 'c7', status: ContentStatus.PUBLISHED },
          { id: 'c8', status: ContentStatus.PUBLISHED },
          { id: 'c9', status: ContentStatus.PUBLISHED },
          { id: 'c10', status: ContentStatus.PUBLISHED },
        ],
        reactions: [{ id: 'r8' }, { id: 'r9' }, { id: 'r10' }, { id: 'r11' }, { id: 'r12' }],
      },
      // Tháng 03/2026 — Bài DELETED (PHẢI BỊ LOẠI)
      {
        id: 'p5-deleted',
        clanId,
        branchId: null,
        category: 'TIN_BUON',
        status: ContentStatus.DELETED,
        createdAt: new Date('2026-03-10T09:00:00.000+07:00'),
        comments: [{ id: 'c11', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'r13' }],
      },
    ];

    const { controller, prisma } = makeHarness(posts);

    // 1) Trưởng họ xem toàn họ 2026-01..2026-03
    const headReport = await controller.getEngagementReport(clanHead, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
    });
    expect(headReport.fromMonth).toBe('2026-01');
    expect(headReport.toMonth).toBe('2026-03');
    expect(headReport.totals).toEqual({
      postCount: 3,
      commentCount: 7,
      reactionCount: 10,
      totalInteractions: 17,
    });
    expect(headReport.months).toEqual([
      {
        month: '2026-01',
        label: '01/2026',
        postCount: 2,
        commentCount: 3,
        reactionCount: 5,
        totalInteractions: 8,
      },
      // Tháng 02/2026 rỗng -> trả 0 đúng nghĩa!
      {
        month: '2026-02',
        label: '02/2026',
        postCount: 0,
        commentCount: 0,
        reactionCount: 0,
        totalInteractions: 0,
      },
      {
        month: '2026-03',
        label: '03/2026',
        postCount: 1,
        commentCount: 4,
        reactionCount: 5,
        totalInteractions: 9,
      },
    ]);
    expect(headReport.byCategory).toEqual([
      {
        category: 'KHUYEN_HOC_THANH_TICH',
        categoryLabel: 'Khuyến học–Thành tích',
        postCount: 1,
        commentCount: 4,
        reactionCount: 5,
        totalInteractions: 9,
      },
      {
        category: 'BAO_HY',
        categoryLabel: 'Báo hỷ',
        postCount: 1,
        commentCount: 2,
        reactionCount: 3,
        totalInteractions: 5,
      },
      {
        category: 'KY_NIEM_GIA_DINH',
        categoryLabel: 'Kỷ niệm gia đình',
        postCount: 1,
        commentCount: 1,
        reactionCount: 2,
        totalInteractions: 3,
      },
    ]);

    // Xác nhận dùng SQL CTE (không kéo findMany vào RAM) và chuẩn ADR-0013 UTC -> Asia/Ho_Chi_Minh
    expect(prisma.post.findMany).not.toHaveBeenCalled();
    expect(prisma.comment.findMany).not.toHaveBeenCalled();
    expect(prisma.reaction.findMany).not.toHaveBeenCalled();
    const rawSqlObj = prisma.$queryRaw.mock.calls[0][0] as { strings: readonly string[] };
    const sqlText = rawSqlObj.strings.join('?');
    expect(sqlText).toContain(`(b."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'`);
    expect(sqlText).toContain(`::timestamptz AT TIME ZONE 'UTC'`);
    expect(sqlText).toContain('WITH filtered_posts AS');
    expect(sqlText).toContain('comment_counts AS');
    expect(sqlText).toContain('reaction_counts AS');

    // BR-11: tuyệt đối KHÔNG có bất kỳ trường chấm điểm / xếp hạng gắn kết tự động nào
    const serializedKeys = Object.keys(headReport).join(' ').toLowerCase();
    for (const forbidden of ['score', 'rating', 'rank', 'tier', 'grade', 'health']) {
      expect(serializedKeys).not.toContain(forbidden);
      expect(Object.keys(headReport.totals).join(' ').toLowerCase()).not.toContain(forbidden);
      expect(Object.keys(headReport.months[0]).join(' ').toLowerCase()).not.toContain(forbidden);
      expect(Object.keys(headReport.byCategory[0]).join(' ').toLowerCase()).not.toContain(
        forbidden,
      );
    }
    expect(headReport.countingRule).toContain('đã chỉnh sửa');
    expect(headReport.note).toContain('BR-11');

    // 2) Trưởng chi B (hồ sơ ở Chi A, quản lý Chi B) mặc định chỉ thấy các chi mình quản lý (KHÔNG thấy TOAN_HO/Chi A)
    const branchHeadDefault = await controller.getEngagementReport(branchHeadB, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
    });
    expect(branchHeadDefault.scope).toBe('TRONG_CHI');
    expect(branchHeadDefault.totals).toEqual({
      postCount: 1,
      commentCount: 4,
      reactionCount: 5,
      totalInteractions: 9,
    });
    expect(branchHeadDefault.months[0]).toMatchObject({
      month: '2026-01',
      postCount: 0,
      commentCount: 0,
      reactionCount: 0,
      totalInteractions: 0,
    });
    expect(branchHeadDefault.months[1]).toMatchObject({
      month: '2026-02',
      postCount: 0,
      commentCount: 0,
      reactionCount: 0,
      totalInteractions: 0,
    });

    const branchHeadInBranch = await controller.getEngagementReport(branchHeadB, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
      scope: 'TRONG_CHI',
    });
    expect(branchHeadInBranch.scope).toBe('TRONG_CHI');
    expect(branchHeadInBranch.totals).toEqual({
      postCount: 1,
      commentCount: 4,
      reactionCount: 5,
      totalInteractions: 9,
    });

    // 3) Trưởng chi B lọc trực tiếp branchId = Chi B -> thành công
    const branchHeadReport = await controller.getEngagementReport(branchHeadB, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
      branchId: branchB,
    });
    expect(branchHeadReport.scope).toBe('TRONG_CHI');
    expect(branchHeadReport.branchId).toBe(branchB);
    expect(branchHeadReport.branchName).toBe('Chi Thứ');
    expect(branchHeadReport.totals).toEqual({
      postCount: 1,
      commentCount: 4,
      reactionCount: 5,
      totalInteractions: 9,
    });

    // 4) Lọc theo year = 2026 & scope = TOAN_HO -> luôn đủ 12 tháng 01/2026..12/2026
    const yearly = await controller.getEngagementReport(clanHead, {
      year: 2026,
      scope: 'TOAN_HO',
    });
    expect(yearly.months).toHaveLength(12);
    expect(yearly.totals).toEqual({
      postCount: 1,
      commentCount: 2,
      reactionCount: 3,
      totalInteractions: 5,
    });
  });

  it('gộp chuyên mục cũ lẫn mã chuẩn, giữ nhãn cho mã legacy và hỗ trợ truyền 1 đầu tháng', async () => {
    const posts: MockPost[] = [
      {
        id: 'cat-1',
        clanId,
        branchId: null,
        category: 'BAO_HY',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-05T09:00:00.000+07:00'),
        comments: [{ id: 'cc1', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'cr1' }],
      },
      {
        id: 'cat-2',
        clanId,
        branchId: null,
        category: 'Báo hỷ',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-10T09:00:00.000+07:00'),
        comments: [{ id: 'cc2', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'cr2' }, { id: 'cr3' }],
      },
      {
        id: 'cat-3',
        clanId,
        branchId: null,
        category: 'báo hỉ',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-15T09:00:00.000+07:00'),
        comments: [],
        reactions: [{ id: 'cr4' }],
      },
      {
        id: 'cat-4',
        clanId,
        branchId: null,
        category: 'THONG_BAO',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-03-08T09:00:00.000+07:00'),
        comments: [{ id: 'cc3', status: ContentStatus.PUBLISHED }],
        reactions: [],
      },
    ];

    const { controller } = makeHarness(posts);

    const combined = await controller.getEngagementReport(clanHead, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
    });
    expect(combined.byCategory).toEqual([
      {
        category: 'BAO_HY',
        categoryLabel: 'Báo hỷ',
        postCount: 3,
        commentCount: 2,
        reactionCount: 4,
        totalInteractions: 6,
      },
      {
        category: 'THONG_BAO',
        categoryLabel: 'Thông báo',
        postCount: 1,
        commentCount: 1,
        reactionCount: 0,
        totalInteractions: 1,
      },
    ]);

    const onlyFrom = await controller.getEngagementReport(clanHead, { fromMonth: '2026-01' });
    expect(onlyFrom.fromMonth).toBe('2026-01');
    expect(onlyFrom.toMonth).toBe('2026-01');
    expect(onlyFrom.months).toHaveLength(1);
    expect(onlyFrom.totals).toEqual({
      postCount: 3,
      commentCount: 2,
      reactionCount: 4,
      totalInteractions: 6,
    });

    const onlyTo = await controller.getEngagementReport(clanHead, { toMonth: '2026-03' });
    expect(onlyTo.fromMonth).toBe('2026-03');
    expect(onlyTo.toMonth).toBe('2026-03');
    expect(onlyTo.months).toHaveLength(1);
    expect(onlyTo.totals).toEqual({
      postCount: 1,
      commentCount: 1,
      reactionCount: 0,
      totalInteractions: 1,
    });
  });

  it('kiểm soát quyền phạm vi chi/dòng họ (khớp Actor UC-38), chặn KTV/thành viên thường và validate miền thời gian', async () => {
    const { controller } = makeHarness([]);

    // KTV không có hồ sơ -> 403
    await expect(controller.getEngagementReport(techSupport, {})).rejects.toThrow(
      ForbiddenException,
    );

    // Thành viên thường (dù có hồ sơ chi hay không) -> 403
    await expect(controller.getEngagementReport(memberA, {})).rejects.toThrow(ForbiddenException);
    await expect(controller.getEngagementReport(memberNoBranch, {})).rejects.toThrow(
      ForbiddenException,
    );
    await expect(controller.getEngagementReport(memberA, { branchId: branchB })).rejects.toThrow(
      ForbiddenException,
    );

    // Trưởng chi B yêu cầu TOAN_HO hoặc chi khác (Chi A / Chi C) -> 403
    await expect(
      controller.getEngagementReport(branchHeadB, { scope: 'TOAN_HO' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.getEngagementReport(branchHeadB, { branchId: branchA }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.getEngagementReport(branchHeadB, { branchId: branchC }),
    ).rejects.toThrow(ForbiddenException);

    // Chi không tồn tại hoặc chi thuộc dòng họ khác -> 404
    await expect(
      controller.getEngagementReport(clanHead, {
        branchId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      controller.getEngagementReport(clanHead, { branchId: otherClanBranch }),
    ).rejects.toThrow(NotFoundException);

    // Truyền branchId cùng scope = TOAN_HO -> 400
    await expect(
      controller.getEngagementReport(clanHead, { scope: 'TOAN_HO', branchId: branchA }),
    ).rejects.toThrow(BadRequestException);

    // Truyền đồng thời year và fromMonth/toMonth -> 400
    await expect(
      controller.getEngagementReport(clanHead, { year: 2026, fromMonth: '2026-01' }),
    ).rejects.toThrow(BadRequestException);

    // fromMonth > toMonth -> 400; vượt quá 24 tháng -> 400
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '2026-06', toMonth: '2026-01' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '2024-01', toMonth: '2026-12' }),
    ).rejects.toThrow(BadRequestException);

    // Miền năm ngoài 1900..2200 -> 400 (không 500 Postgres và không báo sai vượt 24 tháng)
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '0000-01', toMonth: '0000-01' }),
    ).rejects.toThrow(/1900–2200/);
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '9999-12', toMonth: '9999-12' }),
    ).rejects.toThrow(/1900–2200/);

    // ValidationPipe
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    await expect(
      pipe.transform(
        { fromMonth: '2026-13' },
        { type: 'query', metatype: EngagementReportQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform(
        { fromMonth: '0000-01', toMonth: '0000-01' },
        { type: 'query', metatype: EngagementReportQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform(
        { fromMonth: '9999-12', toMonth: '9999-12' },
        { type: 'query', metatype: EngagementReportQueryDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
