import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ContentStatus, Prisma, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCommentDto,
  CreatePostDto,
  ListPostsQueryDto,
  PostScopeDto,
  PutReactionDto,
  ReactionKindDto,
} from './dto';

export interface CommentViewDto {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface PostViewDto {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: PostScopeDto;
  category: string;
  authorId: string;
  authorName: string;
  content: string;
  pinned: boolean;
  official: boolean;
  createdAt: string;
  reactionCount: number;
  reactionCounts: Record<string, number>;
  myReaction: ReactionKindDto | null;
  commentCount: number;
}

export interface ReactionResultDto {
  postId: string;
  myReaction: ReactionKindDto | null;
  reactionCount: number;
  reactionCounts: Record<string, number>;
}

@Injectable()
export class FeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
  ) {}

  private async resolveViewerContext(user: AuthUser) {
    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    this.policy.assertMember(user, clanId);

    const profileId =
      user.profileId ?? user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? null;
    const profile = profileId
      ? await this.prisma.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, branchId: true, fullName: true },
        })
      : null;

    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId!);

    const allowedBranchIds = Array.from(
      new Set([...(profile?.branchId ? [profile.branchId] : []), ...managedBranchIds]),
    );

    return { clanId, isClanHead, profile, allowedBranchIds };
  }

  private assertCanViewPostScope(
    post: { clanId: string; branchId: string | null },
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    if (post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    if (post.branchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(post.branchId)) {
      throw new ForbiddenException('Bạn không có quyền xem hoặc tương tác với bài viết của chi khác');
    }
  }

  private async assertPostInteractable(
    postId: string,
    viewer: { clanId: string; isClanHead: boolean; allowedBranchIds: string[] },
  ) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, clanId: true, branchId: true, status: true },
    });
    if (!post || post.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy bài viết');
    }
    if (post.status !== ContentStatus.PUBLISHED) {
      throw new BadRequestException('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác');
    }
    this.assertCanViewPostScope(post, viewer);
    return post;
  }

  private buildReactionSummary(
    reactions: { accountId: string; kind: string }[],
    viewerId: string,
  ): {
    reactionCount: number;
    reactionCounts: Record<string, number>;
    myReaction: ReactionKindDto | null;
  } {
    const reactionCounts: Record<string, number> = {};
    let myReaction: ReactionKindDto | null = null;
    for (const r of reactions) {
      reactionCounts[r.kind] = (reactionCounts[r.kind] ?? 0) + 1;
      if (r.accountId === viewerId) {
        myReaction = r.kind as ReactionKindDto;
      }
    }
    return {
      reactionCount: reactions.length,
      reactionCounts,
      myReaction,
    };
  }

  private mapPostView(
    post: {
      id: string;
      clanId: string;
      branchId: string | null;
      category: string;
      authorId: string;
      content: string;
      pinned: boolean;
      official: boolean;
      createdAt: Date;
      branch?: { name: string } | null;
      author?: {
        phone?: string | null;
        accountCode?: string | null;
        profile?: { fullName: string } | null;
      } | null;
      reactions?: { accountId: string; kind: string }[];
      _count?: { comments: number };
    },
    viewerId: string,
  ): PostViewDto {
    const authorName =
      post.author?.profile?.fullName ??
      post.author?.phone ??
      post.author?.accountCode ??
      'Thành viên gia tộc';
    const summary = this.buildReactionSummary(post.reactions ?? [], viewerId);
    return {
      id: post.id,
      clanId: post.clanId,
      branchId: post.branchId,
      branchName: post.branch?.name ?? null,
      scope: post.branchId ? 'TRONG_CHI' : 'TOAN_HO',
      category: post.category,
      authorId: post.authorId,
      authorName,
      content: post.content,
      pinned: post.pinned,
      official: post.official,
      createdAt: post.createdAt.toISOString(),
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
      myReaction: summary.myReaction,
      commentCount: post._count?.comments ?? 0,
    };
  }

  /**
   * UC-19 (B3-04): Đăng bài mới. Bài xuất bản ngay (BR-07), kiểm tra quyền và phạm vi TOAN_HO / TRONG_CHI.
   */
  async createPost(user: AuthUser, dto: CreatePostDto): Promise<PostViewDto> {
    const viewer = await this.resolveViewerContext(user);
    const content = dto.content.trim();
    if (!content) {
      throw new BadRequestException('Nội dung bài viết không được để trống');
    }

    const scope: PostScopeDto = dto.scope ?? 'TOAN_HO';
    let targetBranchId: string | null = null;

    if (scope === 'TRONG_CHI') {
      targetBranchId = dto.branchId ?? viewer.profile?.branchId ?? viewer.allowedBranchIds[0] ?? null;
      if (!targetBranchId) {
        throw new BadRequestException('Bạn chưa thuộc chi phái nào để đăng bài phạm vi Trong chi');
      }
      const branch = await this.prisma.branch.findUnique({
        where: { id: targetBranchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(targetBranchId)) {
        throw new ForbiddenException('Bạn không có quyền đăng bài vào chi phái khác');
      }
    }

    const category = dto.category?.trim() || 'CHUNG';
    const created = await this.prisma.post.create({
      data: {
        clanId: viewer.clanId,
        branchId: targetBranchId,
        authorId: user.id,
        category,
        content,
        status: ContentStatus.PUBLISHED,
      },
      include: {
        branch: { select: { name: true } },
        author: {
          select: {
            phone: true,
            accountCode: true,
            profile: { select: { fullName: true } },
          },
        },
        reactions: { select: { accountId: true, kind: true } },
        _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'POST_CREATED',
      entityType: 'Post',
      entityId: created.id,
      after: { clanId: viewer.clanId, branchId: targetBranchId, category },
    });

    return this.mapPostView(created, user.id);
  }

  /**
   * UC-20 (B3-04): Xem bảng tin phân trang con trỏ, ẩn bài HIDDEN/DELETED, lọc chặt theo phạm vi chi.
   */
  async listPosts(user: AuthUser, query: ListPostsQueryDto): Promise<PaginatedResult<PostViewDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = query.limit ?? 20;

    const where: Prisma.PostWhereInput = {
      clanId: viewer.clanId,
      status: ContentStatus.PUBLISHED,
      ...(query.category?.trim() ? { category: query.category.trim() } : {}),
    };

    if (query.scope === 'TOAN_HO') {
      where.branchId = null;
    } else if (query.scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        where.branchId = { not: null };
      } else if (viewer.allowedBranchIds.length > 0) {
        where.branchId = { in: viewer.allowedBranchIds };
      } else {
        return { items: [], nextCursor: null };
      }
    } else if (!viewer.isClanHead) {
      where.OR = [
        { branchId: null },
        ...(viewer.allowedBranchIds.length > 0
          ? [{ branchId: { in: viewer.allowedBranchIds } }]
          : []),
      ];
    }

    const rows = await this.prisma.post.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: {
        branch: { select: { name: true } },
        author: {
          select: {
            phone: true,
            accountCode: true,
            profile: { select: { fullName: true } },
          },
        },
        reactions: { select: { accountId: true, kind: true } },
        _count: { select: { comments: { where: { status: ContentStatus.PUBLISHED } } } },
      },
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;

    return {
      items: sliced.map((row) => this.mapPostView(row, user.id)),
      nextCursor,
    };
  }

  /**
   * UC-21 (B3-05): Lấy danh sách bình luận công khai của một bài viết.
   */
  async listComments(user: AuthUser, postId: string): Promise<CommentViewDto[]> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const rows = await this.prisma.comment.findMany({
      where: { postId, status: ContentStatus.PUBLISHED },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        author: {
          select: {
            phone: true,
            accountCode: true,
            profile: { select: { fullName: true } },
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      postId: row.postId,
      authorId: row.authorId,
      authorName:
        row.author?.profile?.fullName ??
        row.author?.phone ??
        row.author?.accountCode ??
        'Thành viên gia tộc',
      content: row.content,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * UC-21 (B3-05): Thêm bình luận vào bài viết (kiểm lại trạng thái PUBLISHED và quyền phạm vi trước khi lưu).
   */
  async createComment(
    user: AuthUser,
    postId: string,
    dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const content = dto.content.trim();
    if (!content) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    const created = await this.prisma.comment.create({
      data: {
        postId,
        authorId: user.id,
        content,
        status: ContentStatus.PUBLISHED,
      },
      include: {
        author: {
          select: {
            phone: true,
            accountCode: true,
            profile: { select: { fullName: true } },
          },
        },
      },
    });

    return {
      id: created.id,
      postId: created.postId,
      authorId: created.authorId,
      authorName:
        created.author?.profile?.fullName ??
        created.author?.phone ??
        created.author?.accountCode ??
        'Thành viên gia tộc',
      content: created.content,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * UC-21 (B3-05): Thả / đổi / gỡ cảm xúc (mỗi tài khoản tối đa 1 cảm xúc cho mỗi bài).
   */
  async putReaction(
    user: AuthUser,
    postId: string,
    dto: PutReactionDto,
  ): Promise<ReactionResultDto> {
    const viewer = await this.resolveViewerContext(user);
    await this.assertPostInteractable(postId, viewer);

    const existing = await this.prisma.reaction.findUnique({
      where: { postId_accountId: { postId, accountId: user.id } },
    });

    const desiredKind = dto.kind ?? null;

    if (!desiredKind || (existing && existing.kind === desiredKind)) {
      if (existing) {
        await this.prisma.reaction
          .delete({ where: { postId_accountId: { postId, accountId: user.id } } })
          .catch((err: { code?: string }) => {
            if (err?.code !== 'P2025') throw err;
          });
      }
    } else {
      await this.prisma.reaction.upsert({
        where: { postId_accountId: { postId, accountId: user.id } },
        create: { postId, accountId: user.id, kind: desiredKind },
        update: { kind: desiredKind },
      });
    }

    const allReactions = await this.prisma.reaction.findMany({
      where: { postId },
      select: { accountId: true, kind: true },
    });

    const summary = this.buildReactionSummary(allReactions, user.id);
    return {
      postId,
      ...summary,
    };
  }
}
