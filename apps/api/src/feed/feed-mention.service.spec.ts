import { BadRequestException } from '@nestjs/common';
import { AccountStatus, MemberStatus, RoleType } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import type { PrismaService } from '../prisma/prisma.service';
import { MAX_MENTIONS_PER_CONTENT } from './dto';
import { FeedContextService } from './feed-context.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedService } from './feed.service';

describe('FeedMentionService (PR 3C-3)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const profA = 'aaaa0000-0000-4000-8000-000000000001';
  const profB = 'aaaa0000-0000-4000-8000-000000000002';
  const profHead = 'aaaa0000-0000-4000-8000-000000000003';
  const postId = 'bbbb0000-0000-4000-8000-000000000001';

  function createService(overrides?: {
    prisma?: Partial<PrismaService>;
    notifications?: unknown;
  }) {
    const prisma = (overrides?.prisma ?? {}) as PrismaService;
    const context = new FeedContextService(prisma, new PolicyService());
    const service = new FeedMentionService(
      prisma,
      context,
      overrides?.notifications as NotificationService | undefined,
    );
    return { service, context, prisma };
  }

  describe('extractMentionProfileIds', () => {
    it('trích xuất, chuẩn hóa chữ thường và khử trùng lặp giữa explicitProfileIds và token trong content', () => {
      const { service } = createService();
      const upperA = profA.toUpperCase();
      const ids = service.extractMentionProfileIds(
        `Chào @[Nguyễn Văn A](${profA}) và @[Trần Văn B](${profB})`,
        [upperA],
      );
      expect(ids).toEqual([profA, profB]);
    });

    it('chặn vượt quá MAX_MENTIONS_PER_CONTENT và UUID không hợp lệ', () => {
      const { service } = createService();
      const tooMany = Array.from(
        { length: MAX_MENTIONS_PER_CONTENT + 1 },
        (_, i) => `aaaa0000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      );
      expect(() => service.extractMentionProfileIds('hello', tooMany)).toThrow(BadRequestException);
      expect(() => service.extractMentionProfileIds('hello', ['not-a-uuid'])).toThrow(
        BadRequestException,
      );
    });
  });

  describe('canProfileAccountViewPostScope', () => {
    it('áp đúng quy tắc phạm vi TOAN_HO / TRONG_CHI cho thành viên, Trưởng chi và Trưởng họ', () => {
      const { service } = createService();
      // Toàn họ -> ai cũng xem được
      expect(service.canProfileAccountViewPostScope(branchB, clanId, null, [])).toBe(true);
      // Cùng chi -> xem được
      expect(service.canProfileAccountViewPostScope(branchA, clanId, branchA, [])).toBe(true);
      // Khác chi, không có vai trò -> không xem được
      expect(service.canProfileAccountViewPostScope(branchB, clanId, branchA, [])).toBe(false);
      // Trưởng họ -> xem được mọi chi
      expect(
        service.canProfileAccountViewPostScope(branchB, clanId, branchA, [
          { type: RoleType.CLAN_HEAD, clanId, branchId: null },
        ]),
      ).toBe(true);
      // Trưởng chi đúng chi -> xem được
      expect(
        service.canProfileAccountViewPostScope(branchB, clanId, branchA, [
          { type: RoleType.BRANCH_HEAD, clanId, branchId: branchA },
        ]),
      ).toBe(true);
      // Trưởng chi khác chi -> không xem được
      expect(
        service.canProfileAccountViewPostScope(branchB, clanId, branchA, [
          { type: RoleType.BRANCH_HEAD, clanId, branchId: branchB },
        ]),
      ).toBe(false);
    });
  });

  describe('resolveAllowedMentions & dispatchMentionNotifications', () => {
    it('lọc đúng thành viên ACTIVE trong phạm vi chi và loại trừ tự nhắc mình khi đẩy POST_MENTIONED', async () => {
      const notifyGroupedInTx = jest.fn(async () => undefined);
      const tx = {
        $queryRaw: jest.fn(async () => []),
      };
      const prisma = {
        memberProfile: {
          findMany: jest.fn(async () => [
            {
              id: profA,
              fullName: 'Nguyễn Văn A',
              status: MemberStatus.ALIVE,
              branchId: branchA,
              generation: 3,
              accountId: 'acc-a',
              account: { id: 'acc-a', status: AccountStatus.ACTIVE, roles: [] },
              accountProfileLink: null,
            },
            {
              id: profB,
              fullName: 'Nguyễn Văn B',
              status: MemberStatus.ALIVE,
              branchId: branchB,
              generation: 3,
              accountId: 'acc-b',
              account: { id: 'acc-b', status: AccountStatus.ACTIVE, roles: [] },
              accountProfileLink: null,
            },
            {
              id: profHead,
              fullName: 'Trưởng Họ',
              status: MemberStatus.ALIVE,
              branchId: branchB,
              generation: 2,
              accountId: 'acc-head',
              account: {
                id: 'acc-head',
                status: AccountStatus.ACTIVE,
                roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
              },
              accountProfileLink: null,
            },
          ]),
        },
        $transaction: jest.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx)),
      };

      const { service } = createService({
        prisma: prisma as unknown as Partial<PrismaService>,
        notifications: { notifyGroupedInTx },
      });

      const resolved = await service.resolveAllowedMentions(clanId, branchA, [
        profA,
        profB,
        profHead,
      ]);
      // profB khác chi bị loại; profA cùng chi và profHead (CLAN_HEAD) được giữ lại
      expect(resolved.map((m) => m.profileId)).toEqual([profA, profHead]);

      // acc-a là actor nên không tự nhận thông báo; chỉ acc-head nhận POST_MENTIONED
      await service.dispatchMentionNotifications('acc-a', resolved, {
        postId,
        groupKey: postId,
      });

      expect(notifyGroupedInTx).toHaveBeenCalledTimes(1);
      expect(notifyGroupedInTx).toHaveBeenCalledWith(tx, {
        type: NOTIFICATION_TYPES.POST_MENTIONED,
        recipientId: 'acc-head',
        groupKey: postId,
        refType: NOTIFICATION_REF_TYPES.POST,
        refId: postId,
        content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_MENTIONED, 1),
      });
      // Đảm bảo dedupeKey của POST_MENTIONED không thay đổi
      expect(
        buildGroupedNotificationDedupeKey(NOTIFICATION_TYPES.POST_MENTIONED, postId, 'acc-head'),
      ).toBe(`${NOTIFICATION_TYPES.POST_MENTIONED}:${postId}:acc-head:IN_APP`);
    });

    it('FeedService.listMentionCandidates ủy quyền thẳng sang FeedMentionService được inject', async () => {
      const fakeMention = {
        listMentionCandidates: jest.fn(async () => [
          {
            profileId: profA,
            accountId: 'acc-a',
            fullName: 'Nguyễn Văn A',
            generation: 3,
            branchId: branchA,
            branchName: 'Chi A',
            avatarUrl: null,
          },
        ]),
      } as unknown as FeedMentionService;

      const feedService = new FeedService(
        {} as PrismaService,
        new PolicyService(),
        {} as AuditService,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        fakeMention,
      );
      const user: AuthUser = {
        id: 'acc-viewer',
        profileId: profHead,
        clanId,
        profileLinks: [{ clanId, profileId: profHead }],
        roles: [],
      };
      const result = await feedService.listMentionCandidates(user, { q: 'An', limit: 5 });
      expect(fakeMention.listMentionCandidates).toHaveBeenCalledWith(user, { q: 'An', limit: 5 });
      expect(result).toHaveLength(1);
    });
  });
});
