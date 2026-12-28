import { ContentStatus, Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { NotificationService } from '../notifications/notification.service';
import type { PrismaService } from '../prisma/prisma.service';
import { FeedContextService } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedService } from './feed.service';
import { FeedShareService } from './feed-share.service';

describe('FeedShareService (PR 3C-4)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const targetPostId = 'aaaa0000-0000-4000-8000-000000000001';
  const targetProfileId = 'aaaa0000-0000-4000-8000-000000000002';
  const targetEventId = 'aaaa0000-0000-4000-8000-000000000003';
  const targetCampaignId = 'aaaa0000-0000-4000-8000-000000000004';

  function createService(overrides?: { prisma?: Partial<PrismaService>; notifications?: unknown }) {
    const prisma = (overrides?.prisma ?? {}) as PrismaService;
    const policy = new PolicyService();
    const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
    const context = new FeedContextService(prisma, policy);
    const media = new FeedMediaService(prisma, context);
    const embed = new FeedEmbedService(prisma, context);
    const mention = new FeedMentionService(
      prisma,
      context,
      overrides?.notifications as NotificationService | undefined,
    );
    const service = new FeedShareService(
      prisma,
      policy,
      audit,
      context,
      media,
      embed,
      mention,
      overrides?.notifications as NotificationService | undefined,
    );
    return { service, prisma };
  }

  describe('resolveStoredShareTargetType', () => {
    it('nhận diện chính xác targetType tường minh và fallback theo trường UUID cũ', () => {
      const { service } = createService();
      expect(service.resolveStoredShareTargetType({ targetType: 'EVENT' })).toBe('EVENT');
      expect(service.resolveStoredShareTargetType({ targetProfileId })).toBe('PROFILE');
      expect(service.resolveStoredShareTargetType({ targetEventId })).toBe('EVENT');
      expect(service.resolveStoredShareTargetType({ targetCampaignId })).toBe('FUNDRAISING');
      expect(service.resolveStoredShareTargetType({ targetPostId })).toBe('POST');
      expect(service.resolveStoredShareTargetType(null)).toBe('POST');
    });
  });

  describe('aggregateShareCountsForPosts', () => {
    it('bảo toàn truy vấn partial expression index (literal PUBLISHED + SHARE) và nhóm theo targetPostId', async () => {
      const queryRaw = jest.fn(async (_sql: Prisma.Sql) => [{ targetPostId, count: 3 }]);
      const { service } = createService({
        prisma: { $queryRaw: queryRaw } as unknown as Partial<PrismaService>,
      });

      const counts = await service.aggregateShareCountsForPosts([targetPostId, 'other-post'], {
        clanId,
        isClanHead: false,
        allowedBranchIds: [branchA],
      });

      expect(counts.get(targetPostId)).toBe(3);
      expect(counts.get('other-post')).toBe(0);
      expect(queryRaw).toHaveBeenCalledTimes(1);

      const sql = queryRaw.mock.calls[0][0] as Prisma.Sql;
      expect(sql.sql).toContain(`"status" = 'PUBLISHED'::"ContentStatus"`);
      expect(sql.sql).toContain(`"embedType" = 'SHARE'::"PostEmbedType"`);
      expect(sql.sql).toContain(`("embedPayload"->>'targetPostId')`);
      expect(sql.values).toEqual([clanId, [targetPostId, 'other-post'], [branchA]]);
    });

    it('trả Map rỗng và không gọi DB khi postIds rỗng', async () => {
      const queryRaw = jest.fn();
      const { service } = createService({
        prisma: { $queryRaw: queryRaw } as unknown as Partial<PrismaService>,
      });

      const counts = await service.aggregateShareCountsForPosts([], {
        clanId,
        isClanHead: true,
        allowedBranchIds: [],
      });

      expect(counts.size).toBe(0);
      expect(queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('dispatchPostSharedNotification', () => {
    it('không tự gửi thông báo khi tác giả tự chia sẻ bài viết của chính mình', async () => {
      const txSpy = jest.fn();
      const { service } = createService({
        prisma: { $transaction: txSpy } as unknown as Partial<PrismaService>,
        notifications: { notifyGroupedInTx: jest.fn() },
      });

      await service.dispatchPostSharedNotification({
        actorId: 'acc-author',
        sharedPost: {
          id: targetPostId,
          clanId,
          branchId: null,
          status: ContentStatus.PUBLISHED,
          authorId: 'acc-author',
        },
      });

      expect(txSpy).not.toHaveBeenCalled();
    });
  });

  describe('FeedService.shareContent delegation', () => {
    it('ủy quyền thẳng sang FeedShareService được inject', async () => {
      const expectedView = { id: 'shared-post-1' };
      const fakeShare = {
        shareContent: jest.fn(async () => expectedView),
      } as unknown as FeedShareService;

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
        fakeShare,
      );

      const user: AuthUser = {
        id: 'acc-1',
        profileId: targetProfileId,
        clanId,
        profileLinks: [{ clanId, profileId: targetProfileId }],
        roles: [],
      };
      const dto = { targetType: 'POST' as const, targetId: targetPostId, message: 'Chia sẻ' };
      const result = await feedService.shareContent(user, dto);

      expect(fakeShare.shareContent).toHaveBeenCalledWith(user, dto);
      expect(result).toBe(expectedView);
    });
  });
});
