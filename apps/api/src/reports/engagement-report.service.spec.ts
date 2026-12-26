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
import { EngagementReportQueryDto } from './engagement-report.dto';
import { EngagementReportService } from './engagement-report.service';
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
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';

  const clanHead: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const memberA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-member-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member-a' }],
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
    ];
    const profiles = [
      { id: 'prof-head', clanId, branchId: branchA },
      { id: 'prof-member-a', clanId, branchId: branchA },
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
      // Mô phỏng đúng SQL CTE v_tuong_tac_bai_viet
      $queryRaw: jest.fn(
        async (sql: { strings?: readonly string[]; values?: readonly unknown[] }) => {
          const text = (sql?.strings ?? []).join('?');
          const values = sql?.values ?? [];
          const [commentStatus, qClanId, postStatus, periodStart, periodEndExclusive, scopeParam] =
            values as [ContentStatus, string, ContentStatus, Date, Date, unknown];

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

    const service = new EngagementReportService(
      prisma as unknown as PrismaService,
      new PolicyService(),
    );
    const controller = new ReportsController(service);
    return { controller, service, prisma };
  }

  it('tổng hợp khớp v_tuong_tac_bai_viet (loại bài/bình luận ẩn-xóa), tháng rỗng trả 0 đúng nghĩa và KHÔNG chấm điểm gắn kết (BR-11)', async () => {
    const posts: MockPost[] = [
      // Tháng 01/2026 — Bài Toàn họ PUBLISHED: 2 bình luận PUBLISHED, 1 HIDDEN, 1 DELETED, 3 cảm xúc
      {
        id: 'p1',
        clanId,
        branchId: null,
        category: 'BAO_HY',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-10T10:00:00.000+07:00'),
        comments: [
          { id: 'c1', status: ContentStatus.PUBLISHED },
          { id: 'c2', status: ContentStatus.PUBLISHED },
          { id: 'c3', status: ContentStatus.HIDDEN },
          { id: 'c4', status: ContentStatus.DELETED },
        ],
        reactions: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }],
      },
      // Tháng 01/2026 — Bài Chi A PUBLISHED: 1 bình luận PUBLISHED, 2 cảm xúc
      {
        id: 'p2',
        clanId,
        branchId: branchA,
        category: 'KY_NIEM_GIA_DINH',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-20T12:00:00.000+07:00'),
        comments: [{ id: 'c5', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'r4' }, { id: 'r5' }],
      },
      // Tháng 01/2026 — Bài HIDDEN (PHẢI BỊ LOẠI kể cả bình luận & cảm xúc của nó!)
      {
        id: 'p3-hidden',
        clanId,
        branchId: null,
        category: 'BAO_HY',
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-01-25T08:00:00.000+07:00'),
        comments: [{ id: 'c6', status: ContentStatus.PUBLISHED }],
        reactions: [{ id: 'r6' }, { id: 'r7' }],
      },
      // Tháng 02/2026 — KHÔNG CÓ BÀI VIẾT NÀO (tháng rỗng!)
      // Tháng 03/2026 — Bài Chi B PUBLISHED: 4 bình luận, 5 cảm xúc (chỉ Trưởng họ / Chi B thấy)
      {
        id: 'p4-branch-b',
        clanId,
        branchId: branchB,
        category: 'GOC_HOAI_NIEM',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-03-05T09:00:00.000+07:00'),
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

    const { controller } = makeHarness(posts);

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

    // BR-11: tuyệt đối KHÔNG có bất kỳ trường chấm điểm / xếp hạng gắn kết tự động nào
    const serializedKeys = Object.keys(headReport).join(' ').toLowerCase();
    for (const forbidden of ['score', 'rating', 'rank', 'tier', 'grade', 'health']) {
      expect(serializedKeys).not.toContain(forbidden);
      expect(Object.keys(headReport.totals).join(' ').toLowerCase()).not.toContain(forbidden);
      expect(Object.keys(headReport.months[0]).join(' ').toLowerCase()).not.toContain(forbidden);
    }
    expect(headReport.note).toContain('BR-11');

    // 2) Thành viên Chi A xem 2026-01..2026-03 -> KHÔNG tính bài Chi B (tháng 03 trả 0!)
    const memberAReport = await controller.getEngagementReport(memberA, {
      fromMonth: '2026-01',
      toMonth: '2026-03',
    });
    expect(memberAReport.totals).toEqual({
      postCount: 2,
      commentCount: 3,
      reactionCount: 5,
      totalInteractions: 8,
    });
    expect(memberAReport.months[2]).toEqual({
      month: '2026-03',
      label: '03/2026',
      postCount: 0,
      commentCount: 0,
      reactionCount: 0,
      totalInteractions: 0,
    });

    // 3) Lọc theo year = 2026 -> luôn đủ 12 tháng 01/2026..12/2026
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

  it('kiểm soát quyền phạm vi chi, chặn KTV và validate tham số thời gian', async () => {
    const { controller } = makeHarness([]);

    // KTV không có hồ sơ -> 403
    await expect(controller.getEngagementReport(techSupport, {})).rejects.toThrow(
      ForbiddenException,
    );

    // Thành viên Chi A lọc branchId = Chi B -> 403
    await expect(controller.getEngagementReport(memberA, { branchId: branchB })).rejects.toThrow(
      ForbiddenException,
    );

    // Không tìm thấy chi -> 404
    await expect(
      controller.getEngagementReport(clanHead, {
        branchId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow(NotFoundException);

    // Truyền branchId cùng scope = TOAN_HO -> 400
    await expect(
      controller.getEngagementReport(clanHead, { scope: 'TOAN_HO', branchId: branchA }),
    ).rejects.toThrow(BadRequestException);

    // fromMonth > toMonth -> 400; vượt quá 24 tháng -> 400
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '2026-06', toMonth: '2026-01' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getEngagementReport(clanHead, { fromMonth: '2024-01', toMonth: '2026-12' }),
    ).rejects.toThrow(BadRequestException);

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
  });
});
