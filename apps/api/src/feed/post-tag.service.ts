import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PostTagStatus,
  Prisma,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { isProfileOwner } from '../genealogy/profile-privacy.mapper';
import {
  acquireNotificationGroupLocksInTx,
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { buildVisiblePostsBranchFilter } from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePostTagsDto,
  ListPendingTagsQueryDto,
  MAX_TAGS_PER_POST,
  PaginatedPendingTagsResponseDto,
  PendingPostTagItemDto,
  PostTagViewDto,
  RemovePostTagResultDto,
  RespondPostTagDto,
} from './dto';
import {
  AvatarViewerContext,
  DbClient,
  FeedContextService,
  FeedViewerContext,
  SAFE_MEDIA_SELECT,
} from './feed-context.service';
import { FeedMentionService } from './feed-mention.service';

const MENTION_PREVIEW_DISPLAY_REGEX =
  /@\[([^\]]{1,120})\]\([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)/gi;
const PENDING_TAG_PREVIEW_MAX_CODE_POINTS = 140;

interface TagProfileSource {
  id: string;
  clanId: string;
  fullName: string;
  status: MemberStatus;
  branchId: string | null;
  generation: number | null;
  accountId: string | null;
  branch: { name: string } | null;
  portraitMedia: { storageKey: string; thumbnailKey: string | null; status: any } | null;
  privacy: { avatarScope: VisibilityScope } | null;
  account: {
    id: string;
    status: AccountStatus;
    displayName: string | null;
    avatarMedia: { storageKey: string; thumbnailKey: string | null; status: any } | null;
  } | null;
  accountProfileLink: {
    accountId: string;
    account: {
      id: string;
      status: AccountStatus;
      displayName: string | null;
      avatarMedia: { storageKey: string; thumbnailKey: string | null; status: any } | null;
    };
  } | null;
}

interface PostTagRowSource {
  id: string;
  postId: string;
  postMediaId: string | null;
  taggedProfileId: string;
  taggedById: string;
  status: PostTagStatus;
  respondedAt: Date | null;
  removedAt: Date | null;
  createdAt: Date;
  taggedProfile: TagProfileSource;
}

const TAG_PROFILE_SELECT = {
  id: true,
  clanId: true,
  fullName: true,
  status: true,
  branchId: true,
  generation: true,
  accountId: true,
  branch: { select: { name: true } },
  portraitMedia: { select: SAFE_MEDIA_SELECT },
  privacy: { select: { avatarScope: true } },
  account: {
    select: {
      id: true,
      status: true,
      displayName: true,
      avatarMedia: { select: SAFE_MEDIA_SELECT },
    },
  },
  accountProfileLink: {
    select: {
      accountId: true,
      account: {
        select: {
          id: true,
          status: true,
          displayName: true,
          avatarMedia: { select: SAFE_MEDIA_SELECT },
        },
      },
    },
  },
} as const;

/**
 * B3-18: Dịch vụ gắn thẻ thành viên trong bài viết / ảnh đính kèm (`PostTag`).
 * - Chỉ tác giả bài viết đang `PUBLISHED` được gắn thẻ các thành viên có quyền xem bài viết đó.
 * - Không cho gắn thẻ hồ sơ `REMOVED` (BR-13) hay người ngoài phạm vi `TOAN_HO` / `TRONG_CHI`.
 * - Thẻ gắn cho người khác bắt đầu ở trạng thái `PENDING` kèm thông báo `POST_TAGGED` qua `NotificationService`;
 *   tự gắn thẻ cho chính mình tự động `APPROVED`.
 * - Người được gắn thẻ có thể xác nhận (`APPROVE`), từ chối (`REJECT`) hoặc gỡ thẻ; tác giả cũng có thể gỡ thẻ.
 * - Gỡ thẻ chuyển `status = REMOVED` (hiệu lực ngay trên mọi API đọc bài, đọc thẻ và tường cá nhân).
 */
@Injectable()
export class PostTagService {
  private readonly logger = new Logger(PostTagService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    private readonly mention: FeedMentionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  async createTags(
    user: AuthUser,
    postId: string,
    dto: CreatePostTagsDto,
  ): Promise<PostTagViewDto[]> {
    const viewer = await this.context.resolveViewerContext(user);
    const post = await this.context.assertPostInteractable(postId, viewer);

    if (post.authorId !== user.id) {
      throw new ForbiddenException('Chỉ tác giả bài viết mới có quyền gắn thẻ thành viên');
    }

    const postMediaId = dto.postMediaId ? dto.postMediaId.trim().toLowerCase() : null;
    if (postMediaId) {
      const attachment = await this.prisma.attachment.findFirst({
        where: { id: postMediaId, postId },
        select: {
          id: true,
          mimeType: true,
          mediaAsset: { select: { status: true, kind: true } },
        },
      });
      if (!attachment) {
        throw new NotFoundException('Không tìm thấy ảnh đính kèm thuộc bài viết này');
      }
      if (attachment.mediaAsset) {
        if (attachment.mediaAsset.status !== MediaStatus.READY) {
          throw new BadRequestException('Ảnh đính kèm chưa sẵn sàng để gắn thẻ');
        }
        if (attachment.mediaAsset.kind !== MediaKind.IMAGE) {
          throw new BadRequestException('Chỉ hỗ trợ gắn thẻ trực tiếp trên tệp ảnh');
        }
      } else if (
        typeof attachment.mimeType === 'string' &&
        attachment.mimeType.length > 0 &&
        !attachment.mimeType.toLowerCase().startsWith('image/')
      ) {
        throw new BadRequestException('Chỉ hỗ trợ gắn thẻ trực tiếp trên tệp ảnh');
      }
    }

    const uniqueProfileIds = Array.from(
      new Set(dto.taggedProfileIds.map((id) => id.trim().toLowerCase())),
    );
    if (uniqueProfileIds.length === 0) {
      throw new BadRequestException('Vui lòng chọn ít nhất 1 thành viên để gắn thẻ');
    }

    const now = new Date();
    const targetProfiles = await this.prisma.memberProfile.findMany({
      where: {
        id: { in: uniqueProfileIds },
        clanId: viewer.clanId,
      },
      select: {
        ...TAG_PROFILE_SELECT,
        account: {
          select: {
            id: true,
            status: true,
            displayName: true,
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
                status: true,
                displayName: true,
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
    });

    const profileMap = new Map(targetProfiles.map((p) => [p.id.toLowerCase(), p]));
    const validatedTargets: Array<{
      profile: (typeof targetProfiles)[number];
      accountId: string;
      autoApprove: boolean;
    }> = [];

    for (const profileId of uniqueProfileIds) {
      const profile = profileMap.get(profileId);
      if (!profile) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ');
      }
      if (profile.status === MemberStatus.REMOVED) {
        throw new BadRequestException('Không thể gắn thẻ hồ sơ đã xóa mềm (Khuyết danh)');
      }
      if (profile.status !== MemberStatus.ALIVE) {
        throw new BadRequestException('Chỉ có thể gắn thẻ thành viên còn sống');
      }

      const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
      if (!linkedAccount || linkedAccount.status !== AccountStatus.ACTIVE) {
        throw new BadRequestException(
          'Chỉ có thể gắn thẻ thành viên có tài khoản đang hoạt động để xác nhận thẻ',
        );
      }

      const activeRoles = linkedAccount.roles ?? [];
      if (
        !this.mention.canProfileAccountViewPostScope(
          profile.branchId ?? null,
          viewer.clanId,
          post.branchId,
          activeRoles,
        )
      ) {
        throw new ForbiddenException(
          'Không thể gắn thẻ thành viên không có quyền xem bài viết này',
        );
      }

      validatedTargets.push({
        profile,
        accountId: linkedAccount.id,
        autoApprove: linkedAccount.id === user.id,
      });
    }

    const { savedRows, recipientAccountIdsToNotify } = await this.prisma.$transaction(
      async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT "id" FROM "Post" WHERE "id" = ${postId} FOR UPDATE`;
        }

        const activeTags = await tx.postTag.findMany({
          where: {
            postId,
            status: { in: [PostTagStatus.PENDING, PostTagStatus.APPROVED] },
          },
          include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
        });

        const activeByKey = new Map<string, PostTagRowSource>();
        for (const tag of activeTags) {
          activeByKey.set(`${tag.postMediaId ?? ''}:${tag.taggedProfileId}`, tag);
        }

        const toCreate = validatedTargets.filter(
          (t) => !activeByKey.has(`${postMediaId ?? ''}:${t.profile.id}`),
        );

        const nonSelfNewTargetProfileIds = toCreate
          .filter((t) => !t.autoApprove)
          .map((t) => t.profile.id);
        if (nonSelfNewTargetProfileIds.length > 0) {
          const priorRemovedTags = await tx.postTag.findMany({
            where: {
              postId,
              taggedProfileId: { in: nonSelfNewTargetProfileIds },
              status: PostTagStatus.REMOVED,
            },
            select: { taggedProfileId: true, removedById: true },
          });
          const optOutProfileIds = new Set<string>();
          for (const target of toCreate) {
            if (target.autoApprove) continue;
            if (
              priorRemovedTags.some(
                (row) =>
                  row.taggedProfileId === target.profile.id &&
                  row.removedById === target.accountId,
              )
            ) {
              optOutProfileIds.add(target.profile.id);
            }
          }
          if (optOutProfileIds.size > 0) {
            throw new ForbiddenException(
              'Thành viên này đã từ chối hoặc gỡ thẻ khỏi bài viết này, không thể gắn thẻ lại',
            );
          }
        }

        if (activeTags.length + toCreate.length > MAX_TAGS_PER_POST) {
          throw new BadRequestException(
            `Mỗi bài viết chỉ được gắn tối đa ${MAX_TAGS_PER_POST} thẻ đang hiệu lực`,
          );
        }

        const results: PostTagRowSource[] = [];
        const notifyRecipients: string[] = [];
        for (const target of validatedTargets) {
          const key = `${postMediaId ?? ''}:${target.profile.id}`;
          const existing = activeByKey.get(key);
          if (existing) {
            results.push(existing);
            continue;
          }

          let created: PostTagRowSource;
          try {
            created = await tx.postTag.create({
              data: {
                postId,
                postMediaId,
                taggedProfileId: target.profile.id,
                taggedById: user.id,
                status: target.autoApprove ? PostTagStatus.APPROVED : PostTagStatus.PENDING,
                respondedAt: target.autoApprove ? now : null,
              },
              include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
            });
          } catch (err) {
            if (this.context.isPrismaUniqueError(err)) {
              throw new ConflictException(
                'Thành viên này đã được gắn thẻ trong bài viết hoặc ảnh này',
              );
            }
            throw err;
          }

          await this.audit.log({
            actorId: user.id,
            action: 'POST_TAG_CREATED',
            entityType: 'POST_TAG',
            entityId: created.id,
            after: {
              clanId: viewer.clanId,
              branchId: post.branchId,
              postId,
              postMediaId,
              taggedProfileId: target.profile.id,
              status: created.status,
            },
            tx,
          });

          if (!target.autoApprove) {
            notifyRecipients.push(target.accountId);
          }
          results.push(created);
        }

        return { savedRows: results, recipientAccountIdsToNotify: notifyRecipients };
      },
    );

    if (recipientAccountIdsToNotify.length > 0) {
      await this.dispatchTagNotifications(user.id, recipientAccountIdsToNotify, {
        postId,
        groupKey: postId,
      });
    }

    return this.mapTagViews(savedRows, user, viewer);
  }

  async listPostTags(user: AuthUser, postId: string): Promise<PostTagViewDto[]> {
    const viewer = await this.context.resolveViewerContext(user);
    const post = await this.context.assertPostInteractable(postId, viewer);

    const rows = await this.prisma.postTag.findMany({
      where: {
        postId,
        status: { in: [PostTagStatus.PENDING, PostTagStatus.APPROVED] },
        taggedProfile: { status: { not: MemberStatus.REMOVED } },
      },
      include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const isAuthor = post.authorId === user.id;
    const visibleRows = rows.filter((row) => {
      if (row.status === PostTagStatus.APPROVED) return true;
      return isAuthor || this.isTaggedMember(row.taggedProfile, user);
    });

    return this.mapTagViews(visibleRows, user, viewer);
  }

  async listPendingTagsForUser(
    user: AuthUser,
    query: ListPendingTagsQueryDto = {},
  ): Promise<PaginatedPendingTagsResponseDto> {
    const viewer = await this.context.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const myProfileIds = this.resolveUserProfileIdsInClan(user, viewer);
    if (myProfileIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    const postBranchFilter = buildVisiblePostsBranchFilter(viewer);
    const baseWhere: Prisma.PostTagWhereInput = {
      taggedProfileId: { in: myProfileIds },
      status: PostTagStatus.PENDING,
      taggedProfile: { status: { not: MemberStatus.REMOVED } },
      post: {
        clanId: viewer.clanId,
        status: ContentStatus.PUBLISHED,
        ...postBranchFilter,
      },
    };

    let cursorClause: Prisma.PostTagWhereInput | undefined;
    if (query.cursor) {
      const cursorRow = await this.prisma.postTag.findFirst({
        where: { AND: [baseWhere, { id: query.cursor }] },
        select: { id: true, createdAt: true },
      });
      if (!cursorRow) {
        throw new BadRequestException('Con trỏ phân trang danh sách thẻ chờ duyệt không hợp lệ');
      }
      cursorClause = {
        OR: [
          { createdAt: { lt: cursorRow.createdAt } },
          { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
        ],
      };
    }

    const rows = await this.prisma.postTag.findMany({
      where: cursorClause ? { AND: [baseWhere, cursorClause] } : baseWhere,
      include: {
        taggedProfile: { select: TAG_PROFILE_SELECT },
        post: { select: { id: true, branchId: true, content: true, createdAt: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const uniquePostsForMasking = Array.from(
      new Map(
        page.map((row) => [
          row.post.id ?? row.postId,
          {
            id: row.post.id ?? row.postId,
            branchId: row.post.branchId ?? null,
            content: row.post.content ?? '',
          },
        ]),
      ).values(),
    );
    const [views, mentionHydration] = await Promise.all([
      this.mapTagViews(page, user, viewer),
      this.mention.hydrateMentionsAndMaskContent(uniquePostsForMasking, viewer.clanId),
    ]);

    const items: PendingPostTagItemDto[] = views.map((view, idx) => {
      const rowPost = page[idx].post;
      const postKey = rowPost.id ?? page[idx].postId;
      const rawContent = mentionHydration.get(postKey)?.content ?? rowPost.content ?? '';
      return {
        ...view,
        postContentPreview: this.buildPostContentPreview(rawContent),
        postCreatedAt: rowPost.createdAt.toISOString(),
      };
    });

    return {
      items,
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async respondToTag(
    user: AuthUser,
    postId: string,
    tagId: string,
    dto: RespondPostTagDto,
  ): Promise<PostTagViewDto> {
    const viewer = await this.context.resolveViewerContext(user);
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, status: true, authorId: true },
    });
    if (!post || post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }

    const approve = dto.action === 'APPROVE';

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.postTag.findFirst({
        where: { id: tagId, postId },
        include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
      });
      if (!existing) {
        // Giữ hành vi không rò rỉ trạng thái bài ngoài chi với người không phải người được gắn thẻ
        this.context.assertCanViewPostScope(post, viewer);
        throw new NotFoundException('Không tìm thấy thẻ gắn thành viên trong bài viết');
      }

      const isTagged = this.isTaggedMember(existing.taggedProfile, user);
      if (!isTagged) {
        this.context.assertCanViewPostScope(post, viewer);
        throw new ForbiddenException(
          'Chỉ người được gắn thẻ mới có quyền xác nhận hoặc từ chối thẻ này',
        );
      }

      if (approve) {
        this.context.assertCanViewPostScope(post, viewer);
        if (post.status !== ContentStatus.PUBLISHED) {
          throw new BadRequestException('Bài viết đã bị ẩn hoặc đã xóa, không thể xác nhận thẻ');
        }
        if (existing.taggedProfile.status === MemberStatus.REMOVED) {
          throw new BadRequestException('Hồ sơ gắn thẻ đã bị xóa mềm, không thể xác nhận');
        }
      }

      if (existing.status !== PostTagStatus.PENDING) {
        throw new BadRequestException('Thẻ này đã được xử lý trước đó');
      }

      const now = new Date();
      const nextStatus = approve ? PostTagStatus.APPROVED : PostTagStatus.REMOVED;
      const updateResult = await tx.postTag.updateMany({
        where: { id: tagId, postId, status: PostTagStatus.PENDING },
        data: {
          status: nextStatus,
          respondedAt: now,
          ...(approve ? {} : { removedAt: now, removedById: user.id }),
        },
      });
      if (updateResult.count === 0) {
        throw new BadRequestException('Thẻ này đã được xử lý hoặc đã bị gỡ trước đó');
      }

      const saved: PostTagRowSource = {
        ...existing,
        status: nextStatus,
        respondedAt: now,
        removedAt: approve ? existing.removedAt : now,
      };

      await this.audit.log({
        actorId: user.id,
        action: approve ? 'POST_TAG_APPROVED' : 'POST_TAG_REJECTED',
        entityType: 'POST_TAG',
        entityId: tagId,
        before: { status: existing.status, postId, taggedProfileId: existing.taggedProfileId },
        after: {
          clanId: viewer.clanId,
          branchId: post.branchId,
          status: saved.status,
          postId,
          taggedProfileId: existing.taggedProfileId,
        },
        tx,
      });

      await this.cleanupPendingTagNotificationInTx(tx, postId, existing.taggedProfile);

      return saved;
    });

    const [view] = await this.mapTagViews([updated], user, viewer);
    return view;
  }

  async removeTag(user: AuthUser, postId: string, tagId: string): Promise<RemovePostTagResultDto> {
    const viewer = await this.context.resolveViewerContext(user);
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, authorId: true, status: true },
    });
    if (!post || post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.postTag.findFirst({
        where: { id: tagId, postId },
        include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
      });
      if (!existing) {
        this.context.assertCanViewPostScope(post, viewer);
        throw new NotFoundException('Không tìm thấy thẻ gắn thành viên trong bài viết');
      }

      const isAuthor = post.authorId === user.id;
      const isTagged = this.isTaggedMember(existing.taggedProfile, user);
      if (!isTagged) {
        this.context.assertCanViewPostScope(post, viewer);
      }
      if (!isAuthor && !isTagged) {
        throw new ForbiddenException(
          'Chỉ tác giả bài viết hoặc người được gắn thẻ mới có quyền gỡ thẻ này',
        );
      }

      if (existing.status === PostTagStatus.REMOVED) {
        throw new BadRequestException('Thẻ này đã được gỡ trước đó');
      }

      const now = new Date();
      const updateResult = await tx.postTag.updateMany({
        where: { id: tagId, postId, status: { not: PostTagStatus.REMOVED } },
        data: {
          status: PostTagStatus.REMOVED,
          removedAt: now,
          removedById: user.id,
        },
      });
      if (updateResult.count === 0) {
        throw new BadRequestException('Thẻ này đã được gỡ trước đó');
      }

      await this.audit.log({
        actorId: user.id,
        action: 'POST_TAG_REMOVED',
        entityType: 'POST_TAG',
        entityId: tagId,
        before: {
          status: existing.status,
          postId,
          postMediaId: existing.postMediaId,
          taggedProfileId: existing.taggedProfileId,
        },
        after: {
          clanId: viewer.clanId,
          branchId: post.branchId,
          status: PostTagStatus.REMOVED,
          postId,
          postMediaId: existing.postMediaId,
          taggedProfileId: existing.taggedProfileId,
          removedByRole: isAuthor ? 'AUTHOR' : 'TAGGED_MEMBER',
        },
        tx,
      });

      if (existing.status === PostTagStatus.PENDING) {
        await this.cleanupPendingTagNotificationInTx(tx, postId, existing.taggedProfile);
      }

      return {
        id: tagId,
        postId,
        status: PostTagStatus.REMOVED,
        removedAt: now.toISOString(),
      };
    });
  }

  /**
   * Nạp theo lô các thẻ đã xác nhận (`APPROVED`, hồ sơ chưa `REMOVED`) cho danh sách bài viết khi đọc bảng tin / tường cá nhân.
   * Gỡ thẻ (`status = REMOVED`) có hiệu lực ngay lập tức vì chỉ lấy `status = APPROVED`.
   */
  async hydrateApprovedTagsForPosts(
    postIds: readonly string[],
    user: AuthUser,
    viewer: FeedViewerContext,
    avatarCache: Map<string, Promise<string | null>> = new Map(),
  ): Promise<Map<string, PostTagViewDto[]> | undefined> {
    if (
      postIds.length === 0 ||
      !this.prisma.postTag ||
      typeof this.prisma.postTag.findMany !== 'function'
    ) {
      return undefined;
    }

    const rows = await this.prisma.postTag.findMany({
      where: {
        postId: { in: [...postIds] },
        status: PostTagStatus.APPROVED,
        taggedProfile: { status: { not: MemberStatus.REMOVED } },
      },
      include: { taggedProfile: { select: TAG_PROFILE_SELECT } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const views = await this.mapTagViews(rows, user, viewer, avatarCache);
    const map = new Map<string, PostTagViewDto[]>();
    for (const postId of postIds) {
      map.set(postId, []);
    }
    for (const view of views) {
      const bucket = map.get(view.postId);
      if (bucket) {
        bucket.push(view);
      }
    }
    return map;
  }

  private async mapTagViews(
    rows: readonly PostTagRowSource[],
    user: AuthUser,
    viewer: FeedViewerContext,
    avatarCache: Map<string, Promise<string | null>> = new Map(),
  ): Promise<PostTagViewDto[]> {
    const avatarViewer: AvatarViewerContext = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };

    return Promise.all(
      rows.map(async (row) => {
        const profile = row.taggedProfile;
        const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
        const avatarUrl = await this.context.resolveAuthorAvatarUrl(
          {
            id: linkedAccount?.id,
            displayName: linkedAccount?.displayName ?? profile.fullName,
            avatarMedia: linkedAccount?.avatarMedia ?? null,
            profile: {
              id: profile.id,
              accountId: linkedAccount?.id ?? profile.accountId,
              fullName: profile.fullName,
              status: profile.status,
              branchId: profile.branchId,
              generation: profile.generation,
              portraitMedia: profile.portraitMedia,
              privacy: profile.privacy,
            },
          },
          avatarViewer,
          avatarCache,
        );

        return {
          id: row.id,
          postId: row.postId,
          postMediaId: row.postMediaId,
          taggedProfileId: row.taggedProfileId,
          taggedProfileName: profile.fullName,
          generation: profile.generation ?? null,
          branchId: profile.branchId ?? null,
          branchName: profile.branch?.name ?? null,
          avatarUrl,
          taggedById: row.taggedById,
          status: row.status,
          respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
          removedAt: row.removedAt ? row.removedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        };
      }),
    );
  }

  private buildPostContentPreview(maskedContent: string): string {
    const readable = maskedContent.replace(
      new RegExp(MENTION_PREVIEW_DISPLAY_REGEX.source, 'gi'),
      (_match, fullName: string) => `@${fullName}`,
    );
    const codePoints = Array.from(readable);
    if (codePoints.length <= PENDING_TAG_PREVIEW_MAX_CODE_POINTS) {
      return readable;
    }
    return `${codePoints.slice(0, PENDING_TAG_PREVIEW_MAX_CODE_POINTS).join('').trimEnd()}…`;
  }

  private async cleanupPendingTagNotificationInTx(
    tx: DbClient,
    postId: string,
    taggedProfile: TagProfileSource,
  ): Promise<void> {
    const recipientAccountId =
      taggedProfile.account?.id ??
      taggedProfile.accountProfileLink?.accountId ??
      taggedProfile.accountId;
    if (
      !recipientAccountId ||
      !tx.notification ||
      typeof tx.notification.deleteMany !== 'function'
    ) {
      return;
    }

    const remainingPending =
      typeof tx.postTag?.count === 'function'
        ? await tx.postTag.count({
            where: {
              postId,
              taggedProfileId: taggedProfile.id,
              status: PostTagStatus.PENDING,
            },
          })
        : (
            await tx.postTag.findMany({
              where: {
                postId,
                taggedProfileId: taggedProfile.id,
                status: PostTagStatus.PENDING,
              },
              select: { id: true },
            })
          ).length;

    if (remainingPending > 0) {
      return;
    }

    const dedupeKey = buildGroupedNotificationDedupeKey(
      NOTIFICATION_TYPES.POST_TAGGED,
      postId,
      recipientAccountId,
    );
    await tx.notification.deleteMany({ where: { dedupeKey } });
  }

  private isTaggedMember(profile: TagProfileSource, user: AuthUser): boolean {
    const linkedAccountId =
      profile.account?.id ?? profile.accountProfileLink?.accountId ?? profile.accountId;
    if (linkedAccountId && linkedAccountId === user.id) {
      return true;
    }
    return isProfileOwner({ id: profile.id, accountId: profile.accountId }, user);
  }

  private resolveUserProfileIdsInClan(user: AuthUser, viewer: FeedViewerContext): string[] {
    const ids = new Set<string>();
    if (viewer.profile?.id) ids.add(viewer.profile.id);
    for (const link of user.profileLinks ?? []) {
      if (link.clanId === viewer.clanId && link.profileId) {
        ids.add(link.profileId);
      }
    }
    if (user.clanId === viewer.clanId && user.profileId) {
      ids.add(user.profileId);
    }
    return Array.from(ids);
  }

  private async dispatchTagNotifications(
    actorAccountId: string,
    recipientAccountIds: readonly string[],
    params: { postId: string; groupKey: string },
  ): Promise<void> {
    if (!this.notifications || recipientAccountIds.length === 0) {
      return;
    }

    const recipients = Array.from(
      new Set(recipientAccountIds.filter((id) => id && id !== actorAccountId)),
    );
    if (recipients.length === 0) {
      return;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const dedupeKeys = recipients.map((recipientId) =>
          buildGroupedNotificationDedupeKey(
            NOTIFICATION_TYPES.POST_TAGGED,
            params.groupKey,
            recipientId,
          ),
        );
        if (typeof tx.$queryRaw === 'function') {
          await acquireNotificationGroupLocksInTx(tx, dedupeKeys);
        }
        for (const recipientId of recipients) {
          await this.notifications!.notifyGroupedInTx(tx, {
            type: NOTIFICATION_TYPES.POST_TAGGED,
            recipientId,
            groupKey: params.groupKey,
            refType: NOTIFICATION_REF_TYPES.POST,
            refId: params.postId,
            content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_TAGGED, 1),
          });
        }
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể tạo thông báo gắn thẻ (${NOTIFICATION_TYPES.POST_TAGGED}, postId=${params.postId}): ${message}`,
      );
    }
  }
}
