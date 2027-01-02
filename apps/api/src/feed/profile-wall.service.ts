import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MediaStatus,
  MemberStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { resolveEffectiveEventOccurrence } from '../events/event-display.helper';
import { getTodayVietnamDateKey } from '../genealogy/genealogy.helpers';
import {
  ANONYMOUS_PROFILE_NAME,
  buildPersonalFields,
  buildProfileEvents,
  isProfileOwner,
  ProfileViewerContext,
} from '../genealogy/profile-privacy.mapper';
import { MediaAssetUrls, MediaService } from '../media/media.service';
import {
  buildPostVisibilityScope,
  canScopeViewPost,
} from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  ListMemorialWallQueryDto,
  ListProfileWallQueryDto,
  PROFILE_WALL_MODES,
  ProfileWallHeaderDto,
  ProfileWallMemorialEventDto,
  ProfileWallMemorialInfoDto,
  ProfileWallModeDto,
  ProfileWallResponseDto,
} from './dto';
import {
  FeedContextService,
  MediaRef,
  SAFE_MEDIA_SELECT,
  UUID_REGEX,
} from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { ReactionService } from './reaction.service';

interface WallProfileRoleRow {
  type: RoleType;
  clanId: string;
  branchId: string | null;
}

interface WallProfileRow {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  hometown: string | null;
  portraitMediaId: string | null;
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  branch: { name: string } | null;
  privacy: {
    phoneScope: VisibilityScope;
    emailScope?: VisibilityScope;
    addressScope: VisibilityScope;
    hometownScope?: VisibilityScope;
    birthDateScope?: VisibilityScope;
    bioScope?: VisibilityScope;
    avatarScope?: VisibilityScope;
    updatedAt?: Date | null;
  } | null;
  portraitMedia: MediaRef | null;
  account: {
    id: string;
    avatarMedia: MediaRef | null;
    roles: WallProfileRoleRow[];
  } | null;
  accountProfileLink: {
    accountId: string;
    account: {
      id: string;
      avatarMedia: MediaRef | null;
      roles: WallProfileRoleRow[];
    };
  } | null;
}

interface WallPostKeysetRow {
  id: string;
  pinned: boolean;
  createdAt: Date;
}

/**
 * B3-18 (Phần 2): Dịch vụ tường theo hồ sơ và tường tưởng niệm (`DECEASED`).
 * - Kết hợp bài CỦA người đó (`authorId`, loại bỏ bài hệ thống tự sinh `systemGenerated = true`)
 *   và bài VỀ người đó: gắn thẻ đã xác nhận (`PostTagStatus.APPROVED`), nhắc tên `@[Tên](profileId)`
 *   đúng phạm vi, bài tưởng niệm (`PostEmbedType.MEMORIAL`) và bài chia sẻ hồ sơ (`PostEmbedType.SHARE`).
 * - Mọi bài trả về luôn lọc chặt theo `PUBLISHED` và phạm vi xem của người gọi (`TOAN_HO` / `TRONG_CHI`).
 * - Gỡ thẻ (`PostTagStatus.REMOVED`) có hiệu lực ngay lập tức.
 * - Tuân thủ B3-06 (lọc trường riêng tư trên header, không trả SĐT/email/địa chỉ) và BR-13 (hồ sơ `REMOVED`).
 * - Thẻ `MEMORIAL` hệ thống đã hủy (`cancelled = true`): chủ đích giữ lại trên tường tưởng niệm (nhất quán với bảng tin
 *   từ B3-17a) để bảo toàn bình luận/lịch sử trong khi `FeedEmbedService` hydrate cờ `cancelled: true`; riêng sự kiện
 *   ngày giỗ ở header (`memorial.anniversaryEvent`) luôn lọc `cancelled: false`.
 * - Lưu ý hiệu năng: mệnh đề `OR` kết hợp regex `p."content" ~*` sẽ quét các bài trong `clanId` khi bảng `Post` lớn;
 *   hướng tối ưu dài hạn là tách bảng `PostMention(postId, profileId)` (index `(profileId, postId)`) hoặc thêm GIN `pg_trgm`.
 * - Lộ trình FE: dùng `GET /profiles/:profileId/wall` và `GET /profiles/:profileId/memorial-wall` làm endpoint chuẩn;
 *   route cũ `GET /posts/profile/:profileId` (B3-18a) chỉ giữ tương thích ngược cho tới khi FE chuyển hẳn.
 */
@Injectable()
export class ProfileWallService {
  private readonly logger = new Logger(ProfileWallService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly context: FeedContextService,
    private readonly media: FeedMediaService,
    private readonly embed: FeedEmbedService,
    private readonly mention: FeedMentionService,
    private readonly share: FeedShareService,
    private readonly reactions: ReactionService,
    private readonly postTags: PostTagService,
    @Optional() private readonly mediaService?: MediaService,
  ) {}

  async getMemorialWall(
    user: AuthUser,
    profileId: string,
    query: ListMemorialWallQueryDto = {},
  ): Promise<ProfileWallResponseDto> {
    return this.getProfileWall(user, profileId, { ...query, mode: 'MEMORIAL' });
  }

  async getProfileWall(
    user: AuthUser,
    profileId: string,
    query: ListProfileWallQueryDto = {},
  ): Promise<ProfileWallResponseDto> {
    const normalizedProfileId = typeof profileId === 'string' ? profileId.trim().toLowerCase() : '';
    if (!UUID_REGEX.test(normalizedProfileId)) {
      throw new BadRequestException('profileId phải là UUID hợp lệ');
    }

    const viewer = await this.context.resolveViewerContext(user);
    const mode = this.resolveMode(query.mode);
    const normalizedCategory = query.category?.trim()
      ? this.context.resolveValidatedCategory(query.category)
      : undefined;
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const onlyMemorialPosts = Boolean(query.onlyMemorialPosts);

    if (onlyMemorialPosts && mode === 'AUTHORED') {
      throw new BadRequestException(
        'Không thể kết hợp mode=AUTHORED với onlyMemorialPosts=true (hãy dùng mode=MEMORIAL, mode=ABOUT hoặc mode=ALL)',
      );
    }

    const now = new Date();
    const targetProfile = (await this.prisma.memberProfile.findFirst({
      where: { id: normalizedProfileId, clanId: viewer.clanId },
      select: {
        id: true,
        clanId: true,
        branchId: true,
        accountId: true,
        fullName: true,
        gender: true,
        hometown: true,
        portraitMediaId: true,
        bio: true,
        birthDate: true,
        deathDate: true,
        deathCalendar: true,
        status: true,
        generation: true,
        branch: { select: { name: true } },
        privacy: true,
        portraitMedia: { select: SAFE_MEDIA_SELECT },
        account: {
          select: {
            id: true,
            avatarMedia: { select: SAFE_MEDIA_SELECT },
            roles: {
              where: {
                clanId: viewer.clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                avatarMedia: { select: SAFE_MEDIA_SELECT },
                roles: {
                  where: {
                    clanId: viewer.clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    })) as WallProfileRow | null;

    if (!targetProfile) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ');
    }

    if (targetProfile.status === MemberStatus.REMOVED) {
      if (mode === 'MEMORIAL' || onlyMemorialPosts) {
        throw new BadRequestException('Hồ sơ đã ẩn danh (REMOVED), không thể xem tường tưởng niệm');
      }
      return {
        profile: {
          id: targetProfile.id,
          displayName: ANONYMOUS_PROFILE_NAME,
          status: MemberStatus.REMOVED,
          isAnonymous: true,
          isOwner: false,
          gender: null,
          generation: targetProfile.generation ?? null,
          branchId: null,
          branchName: null,
          birthDate: null,
          deathDate: null,
          deathCalendar: null,
          bio: null,
          hometown: null,
          avatarUrl: null,
        },
        wallType: 'PERSONAL',
        isMemorialWall: false,
        memorial: null,
        items: [],
        nextCursor: null,
      };
    }

    if ((mode === 'MEMORIAL' || onlyMemorialPosts) && targetProfile.status !== MemberStatus.DECEASED) {
      throw new BadRequestException('Tường tưởng niệm chỉ áp dụng cho hồ sơ đã qua đời');
    }

    const isMemorialWall = targetProfile.status === MemberStatus.DECEASED;
    const wallType = isMemorialWall ? 'MEMORIAL' : 'PERSONAL';

    const profileHeader = await this.buildProfileHeader(targetProfile, user, viewer);
    const memorialInfo = isMemorialWall
      ? await this.buildMemorialInfo(targetProfile, viewer)
      : null;

    const cursorTuple = query.cursor?.trim()
      ? await this.context.resolvePostCursorTuple(query.cursor, viewer)
      : null;

    const targetAccount = targetProfile.accountProfileLink?.account ?? targetProfile.account ?? null;
    const targetAccountId =
      targetProfile.accountProfileLink?.accountId ?? targetProfile.accountId ?? null;
    const targetActiveRoles = targetAccount?.roles ?? [];

    const targetScope = buildPostVisibilityScope({
      clanId: viewer.clanId,
      profileBranchId: targetProfile.branchId ?? null,
      roles: targetActiveRoles,
    });

    const wallMatchClauses: Prisma.Sql[] = [];
    const profileIdLower = targetProfile.id.toLowerCase();

    if (onlyMemorialPosts) {
      wallMatchClauses.push(
        Prisma.sql`(p."embedType" = 'MEMORIAL'::"PostEmbedType" AND LOWER(COALESCE(p."embedPayload"->>'profileId', '')) = ${profileIdLower})`,
      );
    } else {
      const includeAuthored = mode === 'ALL' || mode === 'AUTHORED' || mode === 'MEMORIAL';
      const includeAbout = mode === 'ALL' || mode === 'ABOUT' || mode === 'MEMORIAL';

      if (includeAuthored && targetAccountId) {
        wallMatchClauses.push(
          Prisma.sql`(p."authorId" = ${targetAccountId} AND COALESCE(p."embedPayload"->>'systemGenerated', 'false') <> 'true')`,
        );
      }

      if (includeAbout) {
        const mentionPattern = `@\\[[^\\]]{1,120}\\]\\(${profileIdLower}\\)`;
        const targetMentionScopeSql = targetScope.isClanHead
          ? Prisma.sql`TRUE`
          : targetScope.allowedBranchIds.length > 0
            ? Prisma.sql`(p."branchId" IS NULL OR p."branchId" = ANY(${[...targetScope.allowedBranchIds]}::text[]))`
            : Prisma.sql`p."branchId" IS NULL`;

        wallMatchClauses.push(
          Prisma.sql`EXISTS (
            SELECT 1 FROM "PostTag" pt
            WHERE pt."postId" = p."id"
              AND pt."taggedProfileId" = ${targetProfile.id}
              AND pt."status" = 'APPROVED'::"PostTagStatus"
          )`,
          Prisma.sql`(p."content" ~* ${mentionPattern} AND ${targetMentionScopeSql})`,
          Prisma.sql`(p."embedType" = 'MEMORIAL'::"PostEmbedType" AND LOWER(COALESCE(p."embedPayload"->>'profileId', '')) = ${profileIdLower})`,
          Prisma.sql`(p."embedType" = 'SHARE'::"PostEmbedType" AND COALESCE(p."embedPayload"->>'targetType', 'PROFILE') = 'PROFILE' AND LOWER(COALESCE(p."embedPayload"->>'targetProfileId', '')) = ${profileIdLower})`,
        );
      }
    }

    if (wallMatchClauses.length === 0) {
      return {
        profile: profileHeader,
        wallType,
        isMemorialWall,
        memorial: memorialInfo,
        items: [],
        nextCursor: null,
      };
    }

    const viewerBranchSql = viewer.isClanHead
      ? Prisma.sql`TRUE`
      : viewer.allowedBranchIds.length > 0
        ? Prisma.sql`(p."branchId" IS NULL OR p."branchId" = ANY(${[...viewer.allowedBranchIds]}::text[]))`
        : Prisma.sql`p."branchId" IS NULL`;

    const whereClauses: Prisma.Sql[] = [
      Prisma.sql`p."clanId" = ${viewer.clanId}`,
      Prisma.sql`p."status" = 'PUBLISHED'::"ContentStatus"`,
      viewerBranchSql,
      Prisma.sql`(${Prisma.join(wallMatchClauses, ' OR ')})`,
    ];

    if (normalizedCategory) {
      whereClauses.push(Prisma.sql`p."category" = ${normalizedCategory}`);
    }

    if (cursorTuple) {
      const cursorTsSql = Prisma.sql`(${cursorTuple.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
      if (cursorTuple.pinned) {
        whereClauses.push(
          Prisma.sql`(
            (p."pinned" = TRUE AND (p."createdAt" < ${cursorTsSql} OR (p."createdAt" = ${cursorTsSql} AND p."id" < ${cursorTuple.id})))
            OR (p."pinned" = FALSE AND p."id" <> ${cursorTuple.id})
          )`,
        );
      } else {
        whereClauses.push(
          Prisma.sql`(
            p."pinned" = FALSE AND (p."createdAt" < ${cursorTsSql} OR (p."createdAt" = ${cursorTsSql} AND p."id" < ${cursorTuple.id}))
          )`,
        );
      }
    }

    const rawRows = await this.prisma.$queryRaw<WallPostKeysetRow[]>(
      Prisma.sql`
        SELECT p."id", p."pinned", p."createdAt"
        FROM "Post" p
        WHERE ${Prisma.join(whereClauses, ' AND ')}
        ORDER BY p."pinned" DESC, p."createdAt" DESC, p."id" DESC
        LIMIT ${limit + 1}
      `,
    );

    const hasMore = rawRows.length > limit;
    const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow ? this.context.encodePostCursor(lastRow) : null;

    if (pageRows.length === 0) {
      return {
        profile: profileHeader,
        wallType,
        isMemorialWall,
        memorial: memorialInfo,
        items: [],
        nextCursor: null,
      };
    }

    const pageIds = pageRows.map((row) => row.id);
    const fullPosts = await this.prisma.post.findMany({
      where: { id: { in: pageIds } },
      include: this.context.buildPostInclude(),
    });
    const postById = new Map(fullPosts.map((post) => [post.id, post]));
    const sliced = pageIds
      .map((id) => postById.get(id))
      .filter((post): post is NonNullable<typeof post> => Boolean(post));

    const [reactionSummaries, shareCounts] = await Promise.all([
      this.reactions.aggregateReactionsForPosts(
        sliced.map((row) => row.id),
        user.id,
      ),
      this.share.aggregateShareCountsForPosts(
        sliced.map((row) => row.id),
        viewer,
      ),
    ]);

    const avatarCache = new Map<string, Promise<string | null>>();
    const mediaUrlCache = new Map<string, Promise<MediaAssetUrls | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };

    const [hydratedEmbeds, mentionHydration, approvedTags] = await Promise.all([
      this.embed.hydrateEmbedPayloads(
        sliced,
        viewer,
        this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
        avatarCache,
        avatarViewer,
      ),
      this.mention.hydrateMentionsAndMaskContent(sliced, viewer.clanId),
      this.postTags.hydrateApprovedTagsForPosts(
        sliced.map((row) => row.id),
        user,
        viewer,
        avatarCache,
      ),
    ]);

    const items = await Promise.all(
      sliced.map(async (row) => {
        const [avatarUrl, media] = await Promise.all([
          this.context.resolveAuthorAvatarUrl(row.author, avatarViewer, avatarCache),
          this.media.mapPostMediaList(row.attachments, mediaUrlCache),
        ]);
        const mentionData = mentionHydration.get(row.id);
        return this.context.mapPostView(
          mentionData ? { ...row, content: mentionData.content } : row,
          reactionSummaries.get(row.id),
          avatarUrl,
          media,
          hydratedEmbeds.get(row.id) ?? null,
          shareCounts.get(row.id) ?? 0,
          mentionData?.mentions,
          approvedTags?.get(row.id),
        );
      }),
    );

    return {
      profile: profileHeader,
      wallType,
      isMemorialWall,
      memorial: memorialInfo,
      items,
      nextCursor,
    };
  }

  private resolveMode(raw?: string): ProfileWallModeDto {
    if (!raw || !raw.trim()) {
      return 'ALL';
    }
    const normalized = raw.trim().toUpperCase();
    if (!(PROFILE_WALL_MODES as readonly string[]).includes(normalized)) {
      throw new BadRequestException('mode chỉ chấp nhận ALL, AUTHORED, ABOUT hoặc MEMORIAL');
    }
    return normalized as ProfileWallModeDto;
  }

  private async buildProfileHeader(
    targetProfile: WallProfileRow,
    user: AuthUser,
    viewer: { clanId: string; profile: { id: string; branchId: string | null } | null },
  ): Promise<ProfileWallHeaderDto> {
    const profileViewer: ProfileViewerContext = {
      user,
      clanId: viewer.clanId,
      viewerBranchId: viewer.profile?.branchId ?? null,
      policy: this.policy,
    };
    const isOwner = isProfileOwner(targetProfile, user);
    const personalFields = buildPersonalFields(targetProfile, isOwner, profileViewer);
    const canViewAvatar = !personalFields.portraitMediaId.isPrivate;

    let avatarUrl: string | null = null;
    if (canViewAvatar && this.mediaService) {
      const linkedAccount = targetProfile.accountProfileLink?.account ?? targetProfile.account ?? null;
      const chosen =
        targetProfile.portraitMedia?.status === MediaStatus.READY
          ? targetProfile.portraitMedia
          : linkedAccount?.avatarMedia?.status === MediaStatus.READY
            ? linkedAccount.avatarMedia
            : null;
      if (chosen) {
        try {
          const urls = await this.mediaService.resolveSignedUrls(chosen);
          avatarUrl = urls?.thumbnailUrl ?? urls?.url ?? null;
        } catch (err) {
          this.logger.warn(
            `Không thể ký URL ảnh đại diện cho tường hồ sơ ${targetProfile.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
          avatarUrl = null;
        }
      }
    }

    const isDeceased = targetProfile.status === MemberStatus.DECEASED;
    return {
      id: targetProfile.id,
      displayName: targetProfile.fullName,
      status: targetProfile.status,
      isAnonymous: false,
      isOwner,
      gender: targetProfile.gender,
      generation: targetProfile.generation ?? null,
      branchId: targetProfile.branchId ?? null,
      branchName: targetProfile.branch?.name ?? null,
      birthDate: personalFields.birthDate.isPrivate ? null : personalFields.birthDate.value,
      deathDate:
        isDeceased && targetProfile.deathDate
          ? targetProfile.deathDate.toISOString().slice(0, 10)
          : null,
      deathCalendar: isDeceased ? (targetProfile.deathCalendar ?? null) : null,
      bio: personalFields.bio.value,
      hometown: personalFields.hometown.value,
      avatarUrl,
    };
  }

  private async buildMemorialInfo(
    targetProfile: WallProfileRow,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: readonly string[] },
  ): Promise<ProfileWallMemorialInfoDto> {
    const anniversaryLabel = buildProfileEvents(targetProfile)[0]?.dateLabel ?? null;

    let anniversaryEvent: ProfileWallMemorialEventDto | null = null;
    if (this.prisma.event && typeof this.prisma.event.findFirst === 'function') {
      const event = await this.prisma.event.findFirst({
        where: {
          clanId: viewer.clanId,
          sourceProfileId: targetProfile.id,
          cancelled: false,
        },
        select: {
          id: true,
          clanId: true,
          branchId: true,
          title: true,
          calendar: true,
          originalDate: true,
          solarDate: true,
          recurringYearly: true,
          cancelled: true,
          location: true,
        },
      });

      if (event && canScopeViewPost({ clanId: event.clanId, branchId: event.branchId }, viewer)) {
        const occurrence = resolveEffectiveEventOccurrence(event, getTodayVietnamDateKey());
        anniversaryEvent = {
          id: event.id,
          title: event.title,
          calendar: event.calendar,
          originalDate: event.originalDate,
          solarDate: occurrence?.solarDate ?? null,
          location: event.location ?? null,
          scope: event.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          branchId: event.branchId ?? null,
        };
      }
    }

    return {
      deathDate: targetProfile.deathDate ? targetProfile.deathDate.toISOString().slice(0, 10) : null,
      deathCalendar: targetProfile.deathCalendar ?? null,
      anniversaryLabel,
      anniversaryEvent,
    };
  }
}
