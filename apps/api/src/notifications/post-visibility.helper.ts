import { AccountStatus, ContentStatus, Prisma, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface PostVisibilityTarget {
  clanId: string;
  branchId: string | null;
  status: ContentStatus;
}

export interface PostVisibilityScope {
  clanId: string;
  isClanHead: boolean;
  allowedBranchIds: readonly string[];
}

export interface PostRoleGrant {
  type: RoleType;
  clanId: string;
  branchId: string | null;
}

/**
 * Dựng phạm vi xem bài viết dùng chung giữa bảng tin (`FeedService`) và thông báo (`NotificationService`):
 * - `isClanHead`: vai trò `CLAN_HEAD` còn hiệu lực trong `clanId`.
 * - `allowedBranchIds`: hợp giữa chi của hồ sơ thành viên trong `clanId` và các chi được phân công `BRANCH_HEAD`.
 */
export function buildPostVisibilityScope(params: {
  clanId: string;
  profileBranchId: string | null;
  roles: ReadonlyArray<PostRoleGrant>;
}): PostVisibilityScope {
  const isClanHead = params.roles.some(
    (role) => role.type === RoleType.CLAN_HEAD && role.clanId === params.clanId,
  );
  const managedBranchIds = params.roles
    .filter(
      (role) =>
        role.type === RoleType.BRANCH_HEAD &&
        role.clanId === params.clanId &&
        Boolean(role.branchId),
    )
    .map((role) => role.branchId!);

  const allowedBranchIds = Array.from(
    new Set([
      ...(params.profileBranchId ? [params.profileBranchId] : []),
      ...managedBranchIds,
    ]),
  );

  return {
    clanId: params.clanId,
    isClanHead,
    allowedBranchIds,
  };
}

/**
 * Kiểm tra phạm vi chi/dòng họ của một bài viết đối với người xem.
 * Trả `false` nếu khác dòng họ hoặc là bài trong chi ngoài phạm vi được xem.
 */
export function canScopeViewPost(
  post: Pick<PostVisibilityTarget, 'clanId' | 'branchId'>,
  viewer: PostVisibilityScope,
): boolean {
  if (post.clanId !== viewer.clanId) {
    return false;
  }
  if (post.branchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(post.branchId)) {
    return false;
  }
  return true;
}

/**
 * Kiểm tra đầy đủ điều kiện xem/tương tác bài viết: bài đang `PUBLISHED` và thuộc phạm vi của người xem.
 */
export function canViewerAccessPost(
  post: PostVisibilityTarget,
  viewer: PostVisibilityScope | null,
): boolean {
  if (!viewer) {
    return false;
  }
  return post.status === ContentStatus.PUBLISHED && canScopeViewPost(post, viewer);
}

/**
 * Tạo điều kiện lọc chi nhánh cho `listPosts` / `listAlbum` khi không lọc riêng một phạm vi cụ thể.
 */
export function buildVisiblePostsBranchFilter(
  viewer: Pick<PostVisibilityScope, 'isClanHead' | 'allowedBranchIds'>,
): Prisma.PostWhereInput {
  if (viewer.isClanHead) {
    return {};
  }
  return {
    OR: [
      { branchId: null },
      ...(viewer.allowedBranchIds.length > 0
        ? [{ branchId: { in: [...viewer.allowedBranchIds] } }]
        : []),
    ],
  };
}

/**
 * Lọc danh sách tài khoản ứng viên nhận thông báo bài viết trong cùng transaction:
 * - Tài khoản phải đang `ACTIVE`.
 * - Đã liên kết hồ sơ thành viên thuộc đúng `post.clanId` (qua `AccountProfileLink` hoặc `MemberProfile.accountId`).
 * - Còn quyền xem bài theo đúng quy tắc `canViewerAccessPost` (`PUBLISHED` + phạm vi dòng họ/chi).
 * Dùng chung cho bình luận, trả lời, cảm xúc, nhắc tên (B3-16) và chia sẻ (B3-15).
 */
export async function filterActivePostViewersInTx(
  tx: Prisma.TransactionClient,
  post: PostVisibilityTarget,
  candidateAccountIds: readonly string[],
  now = new Date(),
): Promise<Set<string>> {
  const eligible = new Set<string>();
  if (post.status !== ContentStatus.PUBLISHED) {
    return eligible;
  }

  const uniqueIds = Array.from(
    new Set(
      candidateAccountIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      ),
    ),
  );
  if (uniqueIds.length === 0) {
    return eligible;
  }

  const accounts = await tx.account.findMany({
    where: {
      id: { in: uniqueIds },
      status: AccountStatus.ACTIVE,
    },
    select: {
      id: true,
      profile: {
        select: {
          id: true,
          clanId: true,
          branchId: true,
        },
      },
      accountProfileLinks: {
        where: { clanId: post.clanId },
        select: {
          clanId: true,
          profile: {
            select: {
              id: true,
              clanId: true,
              branchId: true,
            },
          },
        },
      },
      roles: {
        where: {
          clanId: post.clanId,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: {
          type: true,
          clanId: true,
          branchId: true,
        },
      },
    },
  });

  for (const account of accounts) {
    const linkedProfile =
      account.accountProfileLinks[0]?.profile ??
      (account.profile?.clanId === post.clanId ? account.profile : null);
    if (!linkedProfile) {
      continue;
    }

    const scope = buildPostVisibilityScope({
      clanId: post.clanId,
      profileBranchId: linkedProfile.branchId ?? null,
      roles: account.roles,
    });
    if (canViewerAccessPost(post, scope)) {
      eligible.add(account.id);
    }
  }

  return eligible;
}

interface PostAccessQueryRow {
  id: string;
  clanId: string;
  branchId: string | null;
  status: ContentStatus;
  viewerProfileId: string | null;
  viewerBranchId: string | null;
  isClanHead: boolean;
  managedBranchIds: string[] | null;
}

/**
 * Kiểm tra quyền xem tập `postIds` cho một tài khoản trong ĐÚNG MỘT câu truy vấn SQL (không N+1),
 * dùng cho `NotificationService.listNotifications` và `markAsRead`.
 * Trả tập `postId` mà người dùng hiện vẫn còn quyền xem (`PUBLISHED` + đúng phạm vi).
 */
export async function resolveAccessiblePostIdsForUser(
  prisma: PrismaService,
  userId: string,
  postIds: readonly string[],
  now = new Date(),
): Promise<Set<string>> {
  const uniquePostIds = Array.from(
    new Set(
      postIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
    ),
  );
  const accessible = new Set<string>();
  if (uniquePostIds.length === 0) {
    return accessible;
  }

  const nowUtcSql = Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

  const rows = await prisma.$queryRaw<PostAccessQueryRow[]>(Prisma.sql`
    SELECT
      p."id",
      p."clanId",
      p."branchId",
      p."status",
      vp."id" AS "viewerProfileId",
      vp."branchId" AS "viewerBranchId",
      EXISTS (
        SELECT 1
        FROM "RoleAssignment" ra
        WHERE ra."accountId" = ${userId}
          AND ra."clanId" = p."clanId"
          AND ra."type" = 'CLAN_HEAD'::"RoleType"
          AND (ra."validTo" IS NULL OR ra."validTo" > ${nowUtcSql})
      ) AS "isClanHead",
      COALESCE(
        (
          SELECT ARRAY_AGG(DISTINCT ra."branchId")
          FROM "RoleAssignment" ra
          WHERE ra."accountId" = ${userId}
            AND ra."clanId" = p."clanId"
            AND ra."type" = 'BRANCH_HEAD'::"RoleType"
            AND ra."branchId" IS NOT NULL
            AND (ra."validTo" IS NULL OR ra."validTo" > ${nowUtcSql})
        ),
        ARRAY[]::text[]
      ) AS "managedBranchIds"
    FROM "Post" p
    LEFT JOIN LATERAL (
      SELECT mp."id", mp."branchId"
      FROM "MemberProfile" mp
      LEFT JOIN "AccountProfileLink" apl
        ON apl."profileId" = mp."id"
        AND apl."accountId" = ${userId}
        AND apl."clanId" = p."clanId"
      WHERE mp."clanId" = p."clanId"
        AND (apl."profileId" IS NOT NULL OR mp."accountId" = ${userId})
      ORDER BY (apl."profileId" IS NOT NULL) DESC
      LIMIT 1
    ) vp ON TRUE
    WHERE p."id" = ANY(${uniquePostIds}::text[])
  `);

  for (const row of rows) {
    if (!row.viewerProfileId) {
      continue;
    }

    const allowedBranchIds = Array.from(
      new Set([
        ...(row.viewerBranchId ? [row.viewerBranchId] : []),
        ...(row.managedBranchIds ?? []).filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        ),
      ]),
    );

    const scope: PostVisibilityScope = {
      clanId: row.clanId,
      isClanHead: Boolean(row.isClanHead),
      allowedBranchIds,
    };

    if (
      canViewerAccessPost(
        { clanId: row.clanId, branchId: row.branchId, status: row.status },
        scope,
      )
    ) {
      accessible.add(row.id);
    }
  }

  return accessible;
}
