import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ContentStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { DeletePostResultDto, ModerateContentDto, PinPostDto, PostViewDto } from './dto';
import { FeedContextService, isSystemGeneratedEmbed } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { ReactionService } from './reaction.service';

/**
 * Provider chuyên trách kiểm duyệt & điều hành bảng tin (UC-22, UC-23, UC-24 / B3-08):
 * - Ghim / bỏ ghim & đánh dấu thông báo chính thức (`pinPost`).
 * - Xóa mềm bài viết (`deletePost`) với `reason` bắt buộc khi quản lý kiểm duyệt (ADR-0004).
 * - Tập trung các helper chuẩn hóa lý do kiểm duyệt và kiểm tra quyền qua `PolicyService`.
 */
@Injectable()
export class FeedModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly context: FeedContextService,
    private readonly media: FeedMediaService,
    private readonly embed: FeedEmbedService,
    private readonly mention: FeedMentionService,
    private readonly share: FeedShareService,
    private readonly reactions: ReactionService,
    @Optional() private readonly postTags?: PostTagService,
  ) {}

  normalizeModerationReason(primary?: string | null, fallback?: string | null): string | null {
    return this.context.normalizeModerationReason(primary, fallback);
  }

  canManageScope(user: AuthUser, clanId: string, branchId: string | null): boolean {
    return this.policy.canManageBranch(user, clanId, branchId);
  }

  canModeratePost(
    user: AuthUser,
    clanId: string,
    branchId: string | null,
    authorId: string,
  ): boolean {
    return this.policy.canModeratePost(user, clanId, branchId, authorId);
  }

  /**
   * UC-22 (B3-08): Ghim / bỏ ghim hoặc đánh dấu thông báo chính thức cho bài viết.
   * - Bài Toàn họ (`branchId = null`): chỉ Trưởng họ (`CLAN_HEAD`) được phép.
   * - Bài Trong chi (`branchId != null`): Trưởng họ hoặc Trưởng chi quản lý đúng chi đó.
   * - Chặn KTV (`TECH_SUPPORT`), thành viên thường và bài đã ẩn/xóa; ghi `AuditLog` trong cùng transaction.
   */
  async pinPost(user: AuthUser, postId: string, dto: PinPostDto): Promise<PostViewDto> {
    if (dto.pinned === undefined && dto.official === undefined) {
      throw new BadRequestException(
        'Vui lòng cung cấp trạng thái pinned hoặc official cần cập nhật',
      );
    }

    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        include: this.context.buildPostInclude(),
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.context.assertCanViewPostScope(existing, viewer);

      if (!this.canManageScope(user, existing.clanId, existing.branchId)) {
        throw new ForbiddenException(
          'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền ghim hoặc đánh dấu thông báo chính thức',
        );
      }

      if (existing.status !== ContentStatus.PUBLISHED) {
        throw new BadRequestException(
          'Không thể ghim hoặc thay đổi trạng thái thông báo của bài viết đã bị ẩn hoặc đã xóa',
        );
      }

      const nextPinned = dto.pinned ?? existing.pinned;
      const nextOfficial = dto.official ?? existing.official;
      const pinnedChanged = nextPinned !== existing.pinned;
      const officialChanged = nextOfficial !== existing.official;

      if (!pinnedChanged && !officialChanged) {
        return existing;
      }

      const saved = await tx.post.update({
        where: { id: postId },
        data: {
          pinned: nextPinned,
          official: nextOfficial,
        },
        include: this.context.buildPostInclude(),
      });

      const action = pinnedChanged
        ? nextPinned
          ? 'POST_PINNED'
          : 'POST_UNPINNED'
        : 'POST_OFFICIAL_UPDATED';

      await this.audit.log({
        actorId: user.id,
        action,
        entityType: 'POST',
        entityId: postId,
        reason,
        before: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          pinned: existing.pinned,
          official: existing.official,
        },
        after: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          pinned: nextPinned,
          official: nextOfficial,
        },
        tx,
      });

      return saved;
    });

    return this.context.hydrateSinglePostView(
      user,
      viewer,
      updated,
      {
        mapMediaList: (attachments, mediaUrlCache) =>
          this.media.mapPostMediaList(attachments, mediaUrlCache),
        hydrateEmbedPayloads: (posts, scope, avatarCache, avatarViewer) =>
          this.embed.hydrateEmbedPayloads(
            posts,
            scope,
            this.mention.hydrateMentionsAndMaskContent.bind(this.mention),
            avatarCache,
            avatarViewer,
          ),
        aggregateReactionsForPosts: (postIds, viewerId) =>
          this.reactions.aggregateReactionsForPosts(postIds, viewerId),
        aggregateShareCountsForPosts: (postIds, scope) =>
          this.share.aggregateShareCountsForPosts(postIds, scope),
        hydrateMentionsAndMaskContent: this.mention.hydrateMentionsAndMaskContent.bind(
          this.mention,
        ),
        hydrateApprovedTagsForPosts: this.postTags
          ? (postIds, viewerUser, viewerScope, avatarCache) =>
              this.postTags!.hydrateApprovedTagsForPosts(
                postIds,
                viewerUser,
                viewerScope,
                avatarCache,
              )
          : undefined,
      },
      true,
    );
  }

  /**
   * UC-23 & UC-24 (B3-08): Xóa mềm bài viết (`status = DELETED`, bỏ ghim `pinned = false`).
   * - Tác giả được tự xóa bài của chính mình (không bắt buộc lý do).
   * - Trưởng họ (toàn họ) / Trưởng chi (đúng chi quản lý) được xóa bài thuộc phạm vi kèm `reason` bắt buộc (ADR-0004).
   * - Chặn KTV (`TECH_SUPPORT`) và người ngoài phạm vi (`403`).
   */
  async deletePost(
    user: AuthUser,
    postId: string,
    dto?: ModerateContentDto,
    queryReason?: string,
  ): Promise<DeletePostResultDto> {
    const viewer = await this.context.resolveViewerContext(user);
    const reason = this.normalizeModerationReason(dto?.reason, queryReason);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.post.findUnique({
        where: { id: postId },
        select: {
          id: true,
          clanId: true,
          branchId: true,
          authorId: true,
          status: true,
          pinned: true,
          embedPayload: true,
        },
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy bài viết');
      }
      this.context.assertCanViewPostScope(existing, viewer);

      const isAuthor = existing.authorId === user.id;
      const isSystemPost = isSystemGeneratedEmbed(existing.embedPayload);
      const isScopeManager = this.canManageScope(user, existing.clanId, existing.branchId);
      if (isSystemPost) {
        if (!isScopeManager) {
          throw new ForbiddenException(
            'Chỉ Trưởng họ (phạm vi toàn họ) hoặc Trưởng chi (phạm vi chi quản lý) mới có quyền xóa bài viết tự động từ hệ thống',
          );
        }
      } else if (!this.canModeratePost(user, existing.clanId, existing.branchId, existing.authorId)) {
        throw new ForbiddenException('Bạn không có quyền xóa bài viết này');
      }

      if (existing.status === ContentStatus.DELETED) {
        throw new BadRequestException('Bài viết này đã bị xóa trước đó');
      }

      if (existing.status === ContentStatus.HIDDEN && !isScopeManager) {
        throw new BadRequestException(
          'Bài viết đang bị quản lý ẩn để kiểm duyệt, tác giả không thể tự xóa',
        );
      }

      if ((isSystemPost || !isAuthor) && !reason) {
        throw new BadRequestException('Kiểm duyệt xóa bài viết bắt buộc phải nhập lý do');
      }

      await tx.post.update({
        where: { id: postId },
        data: {
          status: ContentStatus.DELETED,
          pinned: false,
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'POST_DELETED',
        entityType: 'POST',
        entityId: postId,
        reason,
        before: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: existing.status,
          pinned: existing.pinned,
        },
        after: {
          clanId: existing.clanId,
          branchId: existing.branchId,
          authorId: existing.authorId,
          status: ContentStatus.DELETED,
          pinned: false,
          moderatedByManager: isSystemPost || !isAuthor,
        },
        tx,
      });

      return {
        id: postId,
        status: ContentStatus.DELETED,
      };
    });
  }
}
