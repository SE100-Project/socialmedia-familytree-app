import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { MediaService } from '../media/media.service';
import { NotificationService } from '../notifications/notification.service';
import { PostVisibilityTarget } from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import { CommentService } from './comment.service';
import type * as FeedDto from './dto';
import { FeedContextService } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedModerationService } from './feed-moderation.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { PostService } from './post.service';
import { ProfileWallService } from './profile-wall.service';
import { ReactionService } from './reaction.service';

export {
  AlbumMediaItemDto,
  CommentReactionResultDto,
  CommentViewDto,
  DeleteCommentResultDto,
  DeletePostResultDto,
  MentionCandidateDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PostAuthorDto,
  PostMediaItemDto,
  PostViewDto,
  ReactionResultDto,
  ResolvedMentionDto,
} from './dto';

/**
 * Thin facade cho module Bảng tin dòng họ / chi (UC-19..UC-24).
 * Ủy quyền toàn bộ nghiệp vụ tới các service chuyên biệt (`PostService`, `FeedModerationService`,
 * `FeedShareService`, `FeedMentionService`, `CommentService`, `ReactionService`) nhằm giữ ổn định
 * `FeedController`, `CommentsController` và tương thích ngược 100% với khởi tạo trực tiếp trong unit test.
 */
@Injectable()
export class FeedService {
  private readonly feedMention: FeedMentionService;
  private readonly feedShare: FeedShareService;
  private readonly reactionService: ReactionService;
  private readonly commentService: CommentService;
  private readonly feedModeration: FeedModerationService;
  private readonly postTagService: PostTagService;
  private readonly postService: PostService;
  private readonly profileWallService: ProfileWallService;

  constructor(
    prisma: PrismaService,
    policy: PolicyService,
    audit: AuditService,
    @Optional() media?: MediaService,
    @Optional() notifications?: NotificationService,
    @Optional() feedContext?: FeedContextService,
    @Optional() feedMedia?: FeedMediaService,
    @Optional() feedEmbed?: FeedEmbedService,
    @Optional() feedMention?: FeedMentionService,
    @Optional() feedShare?: FeedShareService,
    @Optional() reactionService?: ReactionService,
    @Optional() commentService?: CommentService,
    @Optional() feedModeration?: FeedModerationService,
    @Optional() postService?: PostService,
    @Optional() postTagService?: PostTagService,
    @Optional() profileWallService?: ProfileWallService,
  ) {
    const ctx = feedContext ?? new FeedContextService(prisma, policy, media);
    const fMedia = feedMedia ?? new FeedMediaService(prisma, ctx, media);
    const fEmbed = feedEmbed ?? new FeedEmbedService(prisma, ctx);
    const mention = feedMention ?? new FeedMentionService(prisma, ctx, notifications);
    const share =
      feedShare ??
      new FeedShareService(prisma, policy, audit, ctx, fMedia, fEmbed, mention, notifications);
    const react = reactionService ?? new ReactionService(prisma, audit, ctx, notifications);
    const comment =
      commentService ??
      new CommentService(prisma, policy, audit, ctx, mention, react, notifications);
    const tags = postTagService ?? new PostTagService(prisma, audit, ctx, mention, notifications);
    const mod =
      feedModeration ??
      new FeedModerationService(
        prisma,
        policy,
        audit,
        ctx,
        fMedia,
        fEmbed,
        mention,
        share,
        react,
        tags,
      );
    this.feedMention = mention;
    this.feedShare = share;
    this.reactionService = react;
    this.commentService = comment;
    this.feedModeration = mod;
    this.postTagService = tags;
    this.postService =
      postService ??
      new PostService(prisma, policy, audit, ctx, fMedia, fEmbed, mention, share, react, mod, tags);
    this.profileWallService =
      profileWallService ??
      new ProfileWallService(prisma, policy, ctx, fMedia, fEmbed, mention, share, react, tags, media);
  }

  createPost(user: AuthUser, dto: FeedDto.CreatePostDto): Promise<FeedDto.PostViewDto> {
    return this.postService.createPost(user, dto);
  }

  shareContent(user: AuthUser, dto: FeedDto.ShareTargetDto): Promise<FeedDto.PostViewDto> {
    return this.feedShare.shareContent(user, dto);
  }

  listPosts(
    user: AuthUser,
    query: FeedDto.ListPostsQueryDto,
  ): Promise<PaginatedResult<FeedDto.PostViewDto>> {
    return this.postService.listPosts(user, query);
  }

  listHomeFeed(
    user: AuthUser,
    query: FeedDto.ListHomeFeedQueryDto = {},
  ): Promise<PaginatedResult<FeedDto.PostViewDto>> {
    return this.postService.listHomeFeed(user, query);
  }

  listMentionCandidates(
    user: AuthUser,
    query: FeedDto.MentionCandidatesQueryDto = {},
  ): Promise<FeedDto.MentionCandidateDto[]> {
    return this.feedMention.listMentionCandidates(user, query);
  }

  pinPost(user: AuthUser, postId: string, dto: FeedDto.PinPostDto): Promise<FeedDto.PostViewDto> {
    return this.feedModeration.pinPost(user, postId, dto);
  }

  updatePost(
    user: AuthUser,
    postId: string,
    dto: FeedDto.UpdatePostDto,
  ): Promise<FeedDto.PostViewDto> {
    return this.postService.updatePost(user, postId, dto);
  }

  deletePost(
    user: AuthUser,
    postId: string,
    dto?: FeedDto.ModerateContentDto,
    queryReason?: string,
  ): Promise<FeedDto.DeletePostResultDto> {
    return this.feedModeration.deletePost(user, postId, dto, queryReason);
  }

  listPostMedia(user: AuthUser, postId: string): Promise<FeedDto.PostMediaItemDto[]> {
    return this.postService.listPostMedia(user, postId);
  }

  listAlbum(
    user: AuthUser,
    query: FeedDto.ListAlbumQueryDto,
  ): Promise<FeedDto.PaginatedAlbumResponseDto> {
    return this.postService.listAlbum(user, query);
  }

  listComments(
    user: AuthUser,
    postId: string,
    query: FeedDto.ListCommentsQueryDto = {},
  ): Promise<FeedDto.PaginatedCommentsResponseDto> {
    return this.commentService.listComments(user, postId, query);
  }

  listCommentReplies(
    user: AuthUser,
    postId: string,
    commentId: string,
    query: FeedDto.ListCommentRepliesQueryDto = {},
  ): Promise<FeedDto.PaginatedCommentsResponseDto> {
    return this.commentService.listCommentReplies(user, postId, commentId, query);
  }

  createComment(
    user: AuthUser,
    postId: string,
    dto: FeedDto.CreateCommentDto,
  ): Promise<FeedDto.CommentViewDto> {
    return this.commentService.createComment(user, postId, dto);
  }

  updateComment(
    user: AuthUser,
    commentId: string,
    dto: FeedDto.UpdateCommentDto,
  ): Promise<FeedDto.CommentViewDto> {
    return this.commentService.updateComment(user, commentId, dto);
  }

  deleteCommentById(
    user: AuthUser,
    commentId: string,
    dto?: FeedDto.ModerateContentDto,
    queryReason?: string,
  ): Promise<FeedDto.DeleteCommentResultDto> {
    return this.commentService.deleteCommentById(user, commentId, dto, queryReason);
  }

  softDeleteComment(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto?: FeedDto.ModerateContentDto,
    queryReason?: string,
  ): Promise<FeedDto.DeleteCommentResultDto> {
    return this.commentService.softDeleteComment(user, postId, commentId, dto, queryReason);
  }

  putCommentReaction(
    user: AuthUser,
    postId: string,
    commentId: string,
    dto: FeedDto.PutReactionDto,
  ): Promise<FeedDto.CommentReactionResultDto> {
    return this.reactionService.putCommentReaction(user, postId, commentId, dto);
  }

  putReaction(
    user: AuthUser,
    postId: string,
    dto: FeedDto.PutReactionDto,
  ): Promise<FeedDto.ReactionResultDto> {
    return this.reactionService.putReaction(user, postId, dto);
  }

  createPostTags(
    user: AuthUser,
    postId: string,
    dto: FeedDto.CreatePostTagsDto,
  ): Promise<FeedDto.PostTagViewDto[]> {
    return this.postTagService.createTags(user, postId, dto);
  }

  listPostTags(user: AuthUser, postId: string): Promise<FeedDto.PostTagViewDto[]> {
    return this.postTagService.listPostTags(user, postId);
  }

  listPendingTags(
    user: AuthUser,
    query: FeedDto.ListPendingTagsQueryDto = {},
  ): Promise<FeedDto.PaginatedPendingTagsResponseDto> {
    return this.postTagService.listPendingTagsForUser(user, query);
  }

  respondToPostTag(
    user: AuthUser,
    postId: string,
    tagId: string,
    dto: FeedDto.RespondPostTagDto,
  ): Promise<FeedDto.PostTagViewDto> {
    return this.postTagService.respondToTag(user, postId, tagId, dto);
  }

  removePostTag(
    user: AuthUser,
    postId: string,
    tagId: string,
  ): Promise<FeedDto.RemovePostTagResultDto> {
    return this.postTagService.removeTag(user, postId, tagId);
  }

  listProfilePosts(
    user: AuthUser,
    profileId: string,
    query: FeedDto.ListHomeFeedQueryDto = {},
  ): Promise<PaginatedResult<FeedDto.PostViewDto>> {
    return this.postService.listProfilePosts(user, profileId, query);
  }

  getProfileWall(
    user: AuthUser,
    profileId: string,
    query: FeedDto.ListProfileWallQueryDto = {},
  ): Promise<FeedDto.ProfileWallResponseDto> {
    return this.profileWallService.getProfileWall(user, profileId, query);
  }

  getMemorialWall(
    user: AuthUser,
    profileId: string,
    query: FeedDto.ListMemorialWallQueryDto = {},
  ): Promise<FeedDto.ProfileWallResponseDto> {
    return this.profileWallService.getMemorialWall(user, profileId, query);
  }

  private notifyCommentCreatedInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      post: PostVisibilityTarget & { id: string; authorId?: string };
      parentComment: { id: string; authorId?: string } | null;
    },
  ): Promise<void> {
    return this.commentService.notifyCommentCreatedInTx(tx, params);
  }
}
