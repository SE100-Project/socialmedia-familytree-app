import { ContentStatus, RoleType } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { PrismaService } from '../prisma/prisma.service';
import { FeedContextService } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedModerationService } from './feed-moderation.service';
import { FeedService } from './feed.service';
import { FeedShareService } from './feed-share.service';
import { PostService } from './post.service';
import { ReactionService } from './reaction.service';

describe('PostService & FeedModerationService delegation (PR 3C-6)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchId = '22222222-2222-4222-8222-222222222222';
  const postId = 'aaaa0000-0000-4000-8000-000000000001';

  const memberUser: AuthUser = {
    id: 'acc-member',
    profileId: 'prof-member',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member' }],
    roles: [],
  };

  const clanHeadUser: AuthUser = {
    id: 'acc-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const branchHeadUser: AuthUser = {
    id: 'acc-branch-head',
    profileId: 'prof-branch-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-branch-head' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId }],
  };

  const techSupportUser: AuthUser = {
    id: 'acc-tech',
    profileId: 'prof-tech',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-tech' }],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  describe('FeedModerationService helpers', () => {
    const prisma = {} as PrismaService;
    const policy = new PolicyService();
    const audit = { log: jest.fn() } as unknown as AuditService;
    const context = new FeedContextService(prisma, policy);
    const media = new FeedMediaService(prisma, context);
    const embed = new FeedEmbedService(prisma, context);
    const mention = new FeedMentionService(prisma, context);
    const share = new FeedShareService(prisma, policy, audit, context, media, embed, mention);
    const reactions = new ReactionService(prisma, audit, context);
    const moderation = new FeedModerationService(
      prisma,
      policy,
      audit,
      context,
      media,
      embed,
      mention,
      share,
      reactions,
    );

    it('chuẩn hóa lý do kiểm duyệt (trim và fallback sang queryReason khi primary không truyền)', () => {
      expect(moderation.normalizeModerationReason('  Vi phạm quy định  ', 'fallback')).toBe(
        'Vi phạm quy định',
      );
      expect(moderation.normalizeModerationReason(undefined, '  Lý do query  ')).toBe(
        'Lý do query',
      );
      expect(moderation.normalizeModerationReason('   ', '  Lý do query  ')).toBeNull();
      expect(moderation.normalizeModerationReason(undefined, '   ')).toBeNull();
    });

    it('kiểm tra đúng quyền quản lý phạm vi và quyền kiểm duyệt bài viết theo PolicyService', () => {
      expect(moderation.canManageScope(clanHeadUser, clanId, null)).toBe(true);
      expect(moderation.canManageScope(branchHeadUser, clanId, null)).toBe(false);
      expect(moderation.canManageScope(branchHeadUser, clanId, branchId)).toBe(true);
      expect(moderation.canManageScope(techSupportUser, clanId, branchId)).toBe(false);

      expect(moderation.canModeratePost(memberUser, clanId, null, memberUser.id)).toBe(true);
      expect(moderation.canModeratePost(memberUser, clanId, null, 'other-author')).toBe(false);
      expect(moderation.canModeratePost(clanHeadUser, clanId, null, 'other-author')).toBe(true);
      expect(moderation.canModeratePost(branchHeadUser, clanId, branchId, 'other-author')).toBe(
        true,
      );
      expect(moderation.canModeratePost(techSupportUser, clanId, null, 'other-author')).toBe(false);
    });
  });

  describe('FeedService delegation to PostService & FeedModerationService', () => {
    it('ủy quyền đầy đủ các method bài viết, album và kiểm duyệt sang service được inject', async () => {
      const fakeModeration = {
        pinPost: jest.fn(async () => ({ id: postId, pinned: true })),
        deletePost: jest.fn(async () => ({ id: postId, status: ContentStatus.DELETED })),
      } as unknown as FeedModerationService;

      const fakePost = {
        createPost: jest.fn(async () => ({ id: postId })),
        updatePost: jest.fn(async () => ({ id: postId })),
        listPosts: jest.fn(async () => ({ items: [], nextCursor: null })),
        listHomeFeed: jest.fn(async () => ({ items: [], nextCursor: null })),
        listPostMedia: jest.fn(async () => []),
        listAlbum: jest.fn(async () => ({ items: [], nextCursor: null })),
      } as unknown as PostService;

      const feedService = new FeedService(
        {} as PrismaService,
        new PolicyService(),
        {} as AuditService,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        fakeModeration,
        fakePost,
      );

      await feedService.createPost(memberUser, { content: 'Xin chào họ tộc' });
      await feedService.updatePost(memberUser, postId, { content: 'Nội dung đã sửa' });
      await feedService.listPosts(memberUser, { limit: 10 });
      await feedService.listHomeFeed(memberUser, { limit: 15 });
      await feedService.listPostMedia(memberUser, postId);
      await feedService.listAlbum(memberUser, { limit: 20 });
      await feedService.pinPost(clanHeadUser, postId, {
        pinned: true,
        reason: 'Thông báo quan trọng',
      });
      await feedService.deletePost(
        clanHeadUser,
        postId,
        { reason: 'Không phù hợp' },
        'query-fallback',
      );

      expect(fakePost.createPost).toHaveBeenCalledWith(memberUser, { content: 'Xin chào họ tộc' });
      expect(fakePost.updatePost).toHaveBeenCalledWith(memberUser, postId, {
        content: 'Nội dung đã sửa',
      });
      expect(fakePost.listPosts).toHaveBeenCalledWith(memberUser, { limit: 10 });
      expect(fakePost.listHomeFeed).toHaveBeenCalledWith(memberUser, { limit: 15 });
      expect(fakePost.listPostMedia).toHaveBeenCalledWith(memberUser, postId);
      expect(fakePost.listAlbum).toHaveBeenCalledWith(memberUser, { limit: 20 });
      expect(fakeModeration.pinPost).toHaveBeenCalledWith(clanHeadUser, postId, {
        pinned: true,
        reason: 'Thông báo quan trọng',
      });
      expect(fakeModeration.deletePost).toHaveBeenCalledWith(
        clanHeadUser,
        postId,
        { reason: 'Không phù hợp' },
        'query-fallback',
      );
    });
  });
});
