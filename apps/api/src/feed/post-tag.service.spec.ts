import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  AccountStatus,
  ContentStatus,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PostEmbedType,
  PostTagStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import {
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePostTagsDto, RespondPostTagDto } from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface MockProfile {
  id: string;
  clanId: string;
  branchId: string | null;
  fullName: string;
  status: MemberStatus;
  generation: number | null;
  accountId: string | null;
  branch: { name: string } | null;
  portraitMedia: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
  privacy: { avatarScope: VisibilityScope } | null;
  account: {
    id: string;
    status: AccountStatus;
    displayName: string | null;
    avatarMedia: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
    roles: Array<{ type: RoleType; clanId: string; branchId: string | null }>;
  } | null;
  accountProfileLink: null;
}

interface MockPost {
  id: string;
  clanId: string;
  branchId: string | null;
  authorId: string;
  category: string;
  content: string;
  embedType: PostEmbedType;
  embedPayload: null;
  pinned: boolean;
  official: boolean;
  status: ContentStatus;
  createdAt: Date;
}

interface MockTag {
  id: string;
  postId: string;
  postMediaId: string | null;
  taggedProfileId: string;
  taggedById: string;
  removedById: string | null;
  status: PostTagStatus;
  respondedAt: Date | null;
  removedAt: Date | null;
  createdAt: Date;
}

describe('PostTagService — B3-18: Gắn thẻ thành viên trong bài viết & ảnh (xác nhận / gỡ thẻ hiệu lực ngay)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const postPublicId = '33333333-3333-4333-8333-333333333301';
  const postBranchAId = '33333333-3333-4333-8333-333333333302';
  const media1Id = '44444444-4444-4444-8444-444444444401';
  const media2Id = '44444444-4444-4444-8444-444444444402';
  const mediaPendingId = '44444444-4444-4444-8444-444444444403';
  const mediaVideoId = '44444444-4444-4444-8444-444444444404';

  const profAuthorAId = '55555555-5555-4555-8555-555555555501';
  const profPeerAId = '55555555-5555-4555-8555-555555555502';
  const profMemberBId = '55555555-5555-4555-8555-555555555503';
  const profHeadId = '55555555-5555-4555-8555-555555555504';
  const profRemovedId = '55555555-5555-4555-8555-555555555505';
  const profNoAccountId = '55555555-5555-4555-8555-555555555506';
  const profDeceasedId = '55555555-5555-4555-8555-555555555507';

  const authorA: AuthUser = {
    id: 'acc-author-a',
    profileId: profAuthorAId,
    clanId,
    profileLinks: [{ clanId, profileId: profAuthorAId }],
    roles: [],
  };

  const peerA: AuthUser = {
    id: 'acc-peer-a',
    profileId: profPeerAId,
    clanId,
    profileLinks: [{ clanId, profileId: profPeerAId }],
    roles: [],
  };

  const memberB: AuthUser = {
    id: 'acc-member-b',
    profileId: profMemberBId,
    clanId,
    profileLinks: [{ clanId, profileId: profMemberBId }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: profHeadId,
    clanId,
    profileLinks: [{ clanId, profileId: profHeadId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeHarness() {
    const profiles: MockProfile[] = [
      {
        id: profAuthorAId,
        clanId,
        branchId: branchA,
        fullName: 'Nguyễn Tác Giả A',
        status: MemberStatus.ALIVE,
        generation: 5,
        accountId: authorA.id,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: { avatarScope: VisibilityScope.CLAN },
        account: {
          id: authorA.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Nguyễn Tác Giả A',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: profPeerAId,
        clanId,
        branchId: branchA,
        fullName: 'Trần Đồng Chi A',
        status: MemberStatus.ALIVE,
        generation: 5,
        accountId: peerA.id,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: {
          storageKey: 'clans/avatar-peer-a.jpg',
          thumbnailKey: null,
          status: MediaStatus.READY,
        },
        // Cài đặt riêng tư B3-06: avatar chỉ chủ hồ sơ/Trưởng họ thấy (PRIVATE)
        privacy: { avatarScope: VisibilityScope.PRIVATE },
        account: {
          id: peerA.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Trần Đồng Chi A',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: profMemberBId,
        clanId,
        branchId: branchB,
        fullName: 'Lê Khác Chi B',
        status: MemberStatus.ALIVE,
        generation: 6,
        accountId: memberB.id,
        branch: { name: 'Chi Thứ' },
        portraitMedia: null,
        privacy: { avatarScope: VisibilityScope.CLAN },
        account: {
          id: memberB.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Lê Khác Chi B',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: profHeadId,
        clanId,
        branchId: branchB,
        fullName: 'Phạm Trưởng Họ',
        status: MemberStatus.ALIVE,
        generation: 4,
        accountId: clanHead.id,
        branch: { name: 'Chi Thứ' },
        portraitMedia: null,
        privacy: { avatarScope: VisibilityScope.CLAN },
        account: {
          id: clanHead.id,
          status: AccountStatus.ACTIVE,
          displayName: 'Phạm Trưởng Họ',
          avatarMedia: null,
          roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
        },
        accountProfileLink: null,
      },
      {
        id: profRemovedId,
        clanId,
        branchId: branchA,
        fullName: 'Hồ Sơ Đã Xóa',
        status: MemberStatus.REMOVED,
        generation: 5,
        accountId: 'acc-removed',
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        account: {
          id: 'acc-removed',
          status: AccountStatus.ACTIVE,
          displayName: 'Hồ Sơ Đã Xóa',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
      {
        id: profNoAccountId,
        clanId,
        branchId: branchA,
        fullName: 'Cụ Không Có Tài Khoản',
        status: MemberStatus.ALIVE,
        generation: 3,
        accountId: null,
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        account: null,
        accountProfileLink: null,
      },
      {
        id: profDeceasedId,
        clanId,
        branchId: branchA,
        fullName: 'Cụ Đã Mất',
        status: MemberStatus.DECEASED,
        generation: 3,
        accountId: 'acc-deceased',
        branch: { name: 'Chi Trưởng' },
        portraitMedia: null,
        privacy: null,
        account: {
          id: 'acc-deceased',
          status: AccountStatus.ACTIVE,
          displayName: 'Cụ Đã Mất',
          avatarMedia: null,
          roles: [],
        },
        accountProfileLink: null,
      },
    ];

    const posts: MockPost[] = [
      {
        id: postPublicId,
        clanId,
        branchId: null,
        authorId: authorA.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Ảnh họp mặt đại gia đình toàn họ 2026',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
      },
      {
        id: postBranchAId,
        clanId,
        branchId: branchA,
        authorId: authorA.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Ảnh sinh hoạt nội bộ Chi Trưởng',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-21T10:00:00.000Z'),
      },
    ];

    const attachments = [
      {
        id: media1Id,
        postId: postPublicId,
        mimeType: 'image/jpeg',
        mediaAsset: { status: MediaStatus.READY, kind: MediaKind.IMAGE },
      },
      {
        id: media2Id,
        postId: postPublicId,
        mimeType: 'image/png',
        mediaAsset: { status: MediaStatus.READY, kind: MediaKind.IMAGE },
      },
      {
        id: mediaPendingId,
        postId: postPublicId,
        mimeType: 'image/jpeg',
        mediaAsset: { status: MediaStatus.PENDING, kind: MediaKind.IMAGE },
      },
      {
        id: mediaVideoId,
        postId: postPublicId,
        mimeType: 'video/mp4',
        mediaAsset: { status: MediaStatus.READY, kind: MediaKind.VIDEO },
      },
    ];
    const tags: MockTag[] = [];
    const deletedNotificationKeys: string[] = [];
    let tagSeq = 1;

    const matchesTagWhere = (row: MockTag, where?: Record<string, any>): boolean => {
      if (!where) return true;
      if (where.id && row.id !== where.id) return false;
      if (where.postId) {
        if (typeof where.postId === 'string' && row.postId !== where.postId) return false;
        if (Array.isArray(where.postId.in) && !where.postId.in.includes(row.postId)) return false;
      }
      if (where.taggedProfileId) {
        if (
          typeof where.taggedProfileId === 'string' &&
          row.taggedProfileId !== where.taggedProfileId
        )
          return false;
        if (
          Array.isArray(where.taggedProfileId.in) &&
          !where.taggedProfileId.in.includes(row.taggedProfileId)
        ) {
          return false;
        }
      }
      if (where.status) {
        if (typeof where.status === 'string' && row.status !== where.status) return false;
        if (Array.isArray(where.status.in) && !where.status.in.includes(row.status)) return false;
        if (where.status.not !== undefined && row.status === where.status.not) return false;
      }
      if (where.taggedProfile?.status?.not) {
        const prof = profiles.find((p) => p.id === row.taggedProfileId);
        if (!prof || prof.status === where.taggedProfile.status.not) return false;
      }
      if (where.post) {
        const post = posts.find((p) => p.id === row.postId);
        if (!post) return false;
        if (where.post.clanId && post.clanId !== where.post.clanId) return false;
        if (where.post.status && post.status !== where.post.status) return false;
      }
      if (Array.isArray(where.AND) && !where.AND.every((sub: any) => matchesTagWhere(row, sub))) {
        return false;
      }
      if (Array.isArray(where.OR) && !where.OR.some((sub: any) => matchesTagWhere(row, sub))) {
        return false;
      }
      return true;
    };

    const matchesPostWhere = (row: MockPost, where?: Record<string, any>): boolean => {
      if (!where) return true;
      if (where.id && row.id !== where.id) return false;
      if (where.clanId && row.clanId !== where.clanId) return false;
      if (where.status && row.status !== where.status) return false;
      if (where.authorId && row.authorId !== where.authorId) return false;
      if ('branchId' in where) {
        if (where.branchId === null && row.branchId !== null) return false;
        if (typeof where.branchId === 'string' && row.branchId !== where.branchId) return false;
        if (Array.isArray(where.branchId?.in)) {
          if (!row.branchId || !where.branchId.in.includes(row.branchId)) return false;
        }
      }
      if (where.tags?.some) {
        const cond = where.tags.some;
        const ok = tags.some((t) => t.postId === row.id && matchesTagWhere(t, cond));
        if (!ok) return false;
      }
      if (Array.isArray(where.AND) && !where.AND.every((sub: any) => matchesPostWhere(row, sub))) {
        return false;
      }
      if (Array.isArray(where.OR) && !where.OR.some((sub: any) => matchesPostWhere(row, sub))) {
        return false;
      }
      return true;
    };

    const attachTagRelations = (row: MockTag) => ({
      ...row,
      taggedProfile: profiles.find((p) => p.id === row.taggedProfileId)!,
      post: posts.find((p) => p.id === row.postId)!,
    });

    const prisma: any = {
      $queryRaw: jest.fn(async () => []),
      memberProfile: {
        findUnique: jest.fn(
          async ({ where }: any) => profiles.find((p) => p.id === where.id) ?? null,
        ),
        findFirst: jest.fn(
          async ({ where }: any) =>
            profiles.find(
              (p) => p.id === where.id && (!where.clanId || p.clanId === where.clanId),
            ) ?? null,
        ),
        findMany: jest.fn(async ({ where }: any) =>
          profiles.filter(
            (p) =>
              (!where?.clanId || p.clanId === where.clanId) &&
              (!where?.id?.in || where.id.in.includes(p.id)),
          ),
        ),
      },
      attachment: {
        findFirst: jest.fn(
          async ({ where }: any) =>
            attachments.find((a) => a.id === where.id && a.postId === where.postId) ?? null,
        ),
      },
      reaction: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
      },
      post: {
        findUnique: jest.fn(async ({ where }: any) => {
          const found = posts.find((p) => p.id === where.id);
          if (!found) return null;
          return {
            ...found,
            branch: found.branchId === branchA ? { name: 'Chi Trưởng' } : null,
            author: {
              id: found.authorId,
              displayName: 'Nguyễn Tác Giả A',
              avatarMedia: null,
              profile: profiles.find((pr) => pr.accountId === found.authorId) ?? null,
            },
            attachments: [],
            _count: { comments: 0 },
          };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const found = posts.find((p) => p.id === where.id);
          if (!found) throw new Error('Post not found');
          Object.assign(found, data);
          return {
            ...found,
            branch: found.branchId === branchA ? { name: 'Chi Trưởng' } : null,
            author: {
              id: found.authorId,
              displayName: 'Nguyễn Tác Giả A',
              avatarMedia: null,
              profile: profiles.find((pr) => pr.accountId === found.authorId) ?? null,
            },
            attachments: [],
            _count: { comments: 0 },
          };
        }),
        findMany: jest.fn(async ({ where }: any) =>
          posts
            .filter((p) => matchesPostWhere(p, where))
            .map((p) => ({
              ...p,
              branch: p.branchId === branchA ? { name: 'Chi Trưởng' } : null,
              author: {
                id: p.authorId,
                displayName: 'Nguyễn Tác Giả A',
                avatarMedia: null,
                profile: profiles.find((pr) => pr.accountId === p.authorId) ?? null,
              },
              attachments: [],
              _count: { comments: 0 },
            })),
        ),
      },
      notification: {
        deleteMany: jest.fn(async ({ where }: any) => {
          if (where?.dedupeKey) deletedNotificationKeys.push(where.dedupeKey);
          return { count: 1 };
        }),
      },
      postTag: {
        findFirst: jest.fn(async ({ where }: any) => {
          const found = tags.find((t) => matchesTagWhere(t, where));
          return found ? attachTagRelations(found) : null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          tags.filter((t) => matchesTagWhere(t, where)).map(attachTagRelations),
        ),
        count: jest.fn(async ({ where }: any) =>
          tags.filter((t) => matchesTagWhere(t, where)).length,
        ),
        create: jest.fn(async ({ data }: any) => {
          const created: MockTag = {
            id: `66666666-6666-4666-8666-66666666660${tagSeq++}`,
            postId: data.postId,
            postMediaId: data.postMediaId ?? null,
            taggedProfileId: data.taggedProfileId,
            taggedById: data.taggedById,
            removedById: data.removedById ?? null,
            status: data.status ?? PostTagStatus.PENDING,
            respondedAt: data.respondedAt ?? null,
            removedAt: data.removedAt ?? null,
            createdAt: new Date(Date.UTC(2026, 11, 22, 0, tagSeq)),
          };
          tags.push(created);
          return attachTagRelations(created);
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const target = tags.find((t) => t.id === where.id);
          if (!target) throw new Error('Not found');
          if ('status' in data) target.status = data.status;
          if ('respondedAt' in data) target.respondedAt = data.respondedAt;
          if ('removedAt' in data) target.removedAt = data.removedAt;
          if ('removedById' in data) target.removedById = data.removedById;
          return attachTagRelations(target);
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const matched = tags.filter((t) => matchesTagWhere(t, where));
          for (const target of matched) {
            if ('status' in data) target.status = data.status;
            if ('respondedAt' in data) target.respondedAt = data.respondedAt;
            if ('removedAt' in data) target.removedAt = data.removedAt;
            if ('removedById' in data) target.removedById = data.removedById;
          }
          return { count: matched.length };
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const auditLogs: Array<Record<string, unknown>> = [];
    const audit = {
      log: jest.fn(async (entry: Record<string, unknown>) => {
        auditLogs.push(entry);
      }),
    } as unknown as AuditService;

    const notifications = {
      notifyGroupedInTx: jest.fn(async () => ({ id: 'notif-1' })),
    } as unknown as NotificationService;

    const media = {
      resolveSignedUrls: jest.fn(async (ref: { storageKey: string }) => ({
        url: `https://signed.local/${ref.storageKey}`,
        thumbnailUrl: null,
      })),
    } as unknown as MediaService;

    const feedService = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      media,
      notifications,
    );
    const controller = new FeedController(feedService);

    return {
      controller,
      feedService,
      prisma,
      posts,
      tags,
      profiles,
      auditLogs,
      notifications,
      deletedNotificationKeys,
    };
  }

  it('gắn thẻ trên bài viết/ảnh, gửi thông báo POST_TAGGED, xác nhận -> hiện ngay trên bài viết & tường cá nhân, gỡ thẻ -> biến mất ngay lập tức', async () => {
    const { controller, notifications } = makeHarness();

    // 1) Tác giả gắn thẻ peerA trên ảnh media1Id và tự gắn thẻ mình trên bài viết
    const created = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profPeerAId, profAuthorAId],
      postMediaId: media1Id,
    });
    expect(created).toHaveLength(2);
    const peerTag = created.find((t) => t.taggedProfileId === profPeerAId)!;
    const selfTag = created.find((t) => t.taggedProfileId === profAuthorAId)!;

    expect(peerTag.status).toBe(PostTagStatus.PENDING);
    expect(peerTag.postMediaId).toBe(media1Id);
    expect(selfTag.status).toBe(PostTagStatus.APPROVED);

    // Kiểm tra thông báo POST_TAGGED chỉ gửi cho peerA (không tự gửi cho tác giả) và tuân thủ FR-48
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledTimes(1);
    expect(notifications.notifyGroupedInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.POST_TAGGED,
        recipientId: peerA.id,
        refType: NOTIFICATION_REF_TYPES.POST,
        refId: postPublicId,
      }),
    );

    // 2) Khi peerTag đang PENDING:
    // - memberB KHÔNG thấy peerTag trên GET /posts/:id/tags hay GET /posts (chỉ thấy selfTag đã APPROVED)
    // - peerA thấy trong GET /posts/tags/pending và KHÔNG thấy bài trên tường cá nhân trước khi duyệt
    const tagsForOther = await controller.listPostTags(memberB, postPublicId);
    expect(tagsForOther.map((t) => t.taggedProfileId)).toEqual([profAuthorAId]);

    const pendingForPeerA = await controller.listPendingTags(peerA, {});
    expect(pendingForPeerA.items).toHaveLength(1);
    expect(pendingForPeerA.items[0].id).toBe(peerTag.id);

    const wallBeforeApprove = await controller.listProfilePosts(memberB, profPeerAId, {});
    expect(wallBeforeApprove.items).toHaveLength(0);

    // 3) peerA xác nhận thẻ -> lập tức hiện trên bài viết, listPosts, listHomeFeed và tường cá nhân!
    // Đồng thời avatarScope = PRIVATE (B3-06): memberB bị ẩn avatarUrl (null), còn peerA / clanHead thấy!
    const approved = await controller.respondToPostTag(peerA, postPublicId, peerTag.id, {
      action: 'APPROVE',
    });
    expect(approved.status).toBe(PostTagStatus.APPROVED);
    expect(approved.avatarUrl).toBe('https://signed.local/clans/avatar-peer-a.jpg');

    const feedForB = await controller.listPosts(memberB, {});
    const publicPostForB = feedForB.items.find((p) => p.id === postPublicId)!;
    const peerTagForB = publicPostForB.tags!.find((t) => t.taggedProfileId === profPeerAId)!;
    expect(peerTagForB.status).toBe(PostTagStatus.APPROVED);
    expect(peerTagForB.avatarUrl).toBeNull(); // ẩn do PrivacySetting.avatarScope = PRIVATE

    const wallAfterApprove = await controller.listProfilePosts(memberB, profPeerAId, {});
    expect(wallAfterApprove.items.map((p) => p.id)).toEqual([postPublicId]);

    // 4) peerA gỡ thẻ -> HIỆU LỰC NGAY ở mọi API đọc bài, đọc thẻ và tường cá nhân!
    const removed = await controller.removePostTag(peerA, postPublicId, peerTag.id);
    expect(removed.status).toBe(PostTagStatus.REMOVED);

    const tagsAfterRemove = await controller.listPostTags(memberB, postPublicId);
    expect(tagsAfterRemove.map((t) => t.taggedProfileId)).toEqual([profAuthorAId]);

    const feedAfterRemove = await controller.listPosts(memberB, {});
    const postAfterRemove = feedAfterRemove.items.find((p) => p.id === postPublicId)!;
    expect(postAfterRemove.tags!.map((t) => t.taggedProfileId)).toEqual([profAuthorAId]);

    const homeAfterRemove = await controller.listHomeFeed(memberB, {});
    const homePostAfterRemove = homeAfterRemove.items.find((p) => p.id === postPublicId)!;
    expect(homePostAfterRemove.tags!.map((t) => t.taggedProfileId)).toEqual([profAuthorAId]);

    const wallAfterRemove = await controller.listProfilePosts(memberB, profPeerAId, {});
    expect(wallAfterRemove.items).toHaveLength(0);
  });

  it('kiểm soát quyền gắn/xác nhận/từ chối/gỡ thẻ, phạm vi chi (TOAN_HO / TRONG_CHI) và BR-13 (chặn hồ sơ REMOVED)', async () => {
    const { controller } = makeHarness();

    // 1) Không phải tác giả bài viết -> 403
    await expect(
      controller.createPostTags(peerA, postPublicId, { taggedProfileIds: [profMemberBId] }),
    ).rejects.toThrow(ForbiddenException);

    // 2) Ảnh không thuộc bài viết -> 404
    await expect(
      controller.createPostTags(authorA, postBranchAId, {
        taggedProfileIds: [profPeerAId],
        postMediaId: media1Id,
      }),
    ).rejects.toThrow(NotFoundException);

    // 3) BR-13: Chặn gắn thẻ hồ sơ REMOVED -> 400; hồ sơ không có tài khoản ACTIVE -> 400
    await expect(
      controller.createPostTags(authorA, postPublicId, { taggedProfileIds: [profRemovedId] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.createPostTags(authorA, postPublicId, { taggedProfileIds: [profNoAccountId] }),
    ).rejects.toThrow(BadRequestException);

    // Tường cá nhân của hồ sơ REMOVED trả rỗng (BR-13)
    const removedWall = await controller.listProfilePosts(clanHead, profRemovedId, {});
    expect(removedWall).toEqual({ items: [], nextCursor: null });

    // 4) Bài TRONG_CHI (Chi A): chặn gắn thẻ thành viên Chi B (403), nhưng CHO PHÉP gắn Trưởng họ!
    await expect(
      controller.createPostTags(authorA, postBranchAId, { taggedProfileIds: [profMemberBId] }),
    ).rejects.toThrow(ForbiddenException);

    const [headTag] = await controller.createPostTags(authorA, postBranchAId, {
      taggedProfileIds: [profHeadId],
    });
    expect(headTag.status).toBe(PostTagStatus.PENDING);

    // 5) Chỉ người được gắn thẻ mới được APPROVE/REJECT (tác giả & người thứ ba bị 403)
    await expect(
      controller.respondToPostTag(authorA, postBranchAId, headTag.id, { action: 'APPROVE' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      controller.respondToPostTag(peerA, postBranchAId, headTag.id, { action: 'REJECT' }),
    ).rejects.toThrow(ForbiddenException);

    // Người thứ ba không được gỡ thẻ (403); tác giả bài viết ĐƯỢC quyền gỡ thẻ
    await expect(controller.removePostTag(peerA, postBranchAId, headTag.id)).rejects.toThrow(
      ForbiddenException,
    );
    const authorRemoved = await controller.removePostTag(authorA, postBranchAId, headTag.id);
    expect(authorRemoved.status).toBe(PostTagStatus.REMOVED);

    // Từ chối (REJECT) thẻ mới gắn -> chuyển ngay sang REMOVED
    const [tag2] = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profMemberBId],
    });
    const rejected = await controller.respondToPostTag(memberB, postPublicId, tag2.id, {
      action: 'REJECT',
    });
    expect(rejected.status).toBe(PostTagStatus.REMOVED);
    expect((await controller.listPendingTags(memberB, {})).items).toHaveLength(0);
  });

  it('ValidationPipe xác thực DTO gắn thẻ và kiểm tra SQL migration PostTag đầy đủ FK index', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    await expect(
      pipe.transform({ taggedProfileIds: [] }, { type: 'body', metatype: CreatePostTagsDto }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform({ action: 'INVALID' }, { type: 'body', metatype: RespondPostTagDto }),
    ).rejects.toThrow(BadRequestException);

    const migrationSql = readFileSync(
      resolve(__dirname, '../../prisma/migrations/20261229200000_add_post_tags/migration.sql'),
      'utf8',
    );
    expect(migrationSql).toContain('CREATE TYPE "PostTagStatus"');
    expect(migrationSql).toContain('CREATE TABLE "PostTag"');
    expect(migrationSql).toContain('CREATE INDEX "PostTag_postId_status_idx"');
    expect(migrationSql).toContain('CREATE INDEX "PostTag_postMediaId_idx"');
    expect(migrationSql).toContain('CREATE INDEX "PostTag_taggedProfileId_status_createdAt_idx"');
    expect(migrationSql).toContain('CREATE INDEX "PostTag_taggedById_idx"');
    expect(migrationSql).toContain('CREATE INDEX "PostTag_removedById_idx"');
    expect(migrationSql).toContain('CREATE UNIQUE INDEX "PostTag_post_profile_active_key"');
    expect(migrationSql).toContain('CREATE UNIQUE INDEX "PostTag_media_profile_active_key"');

    // Chuẩn hóa UUID chữ thường trong CreatePostTagsDto trước khi kiểm tra @ArrayUnique
    await expect(
      pipe.transform(
        {
          taggedProfileIds: [profPeerAId.toUpperCase(), profPeerAId.toLowerCase()],
        },
        { type: 'body', metatype: CreatePostTagsDto },
      ),
    ).rejects.toThrow(BadRequestException);

    const normalizedDto = (await pipe.transform(
      {
        taggedProfileIds: [`  ${profPeerAId.toUpperCase()}  `],
        postMediaId: ` ${media1Id.toUpperCase()} `,
      },
      { type: 'body', metatype: CreatePostTagsDto },
    )) as CreatePostTagsDto;
    expect(normalizedDto.taggedProfileIds).toEqual([profPeerAId]);
    expect(normalizedDto.postMediaId).toBe(media1Id);

    // Thông báo POST_TAGGED luôn dùng dạng một tác giả
    expect(buildFeedNotificationContent(NOTIFICATION_TYPES.POST_TAGGED, 2)).toBe(
      'Bạn đã được gắn thẻ trong một bài viết, đang chờ xác nhận.',
    );
  });

  it('[P1/P2] che BR-13 ở taggedProfileId & postContentPreview, khóa đồng thời/P2002/updateMany, hydrate tags khi sửa/ghim bài và cô lập TRONG_CHI', async () => {
    const { controller, prisma, posts, tags, profiles, auditLogs, deletedNotificationKeys } =
      makeHarness();

    // 1) BR-13 ở GET /posts?taggedProfileId=<removedId>: không lộ bài của hồ sơ REMOVED
    tags.push({
      id: '66666666-6666-4666-8666-666666666699',
      postId: postPublicId,
      postMediaId: null,
      taggedProfileId: profRemovedId,
      taggedById: authorA.id,
      removedById: null,
      status: PostTagStatus.APPROVED,
      respondedAt: new Date(),
      removedAt: null,
      createdAt: new Date(),
    });
    const leakQuery = await controller.listPosts(memberB, { taggedProfileId: profRemovedId });
    expect(leakQuery.items).toHaveLength(0);

    // 2) BR-13 ở GET /posts/tags/pending: che @[Họ tên thật](removedId) -> @Khuyết danh và bỏ UUID token thô
    posts[0].content =
      `Chúc mừng @[Hồ Sơ Đã Xóa](${profRemovedId}) cùng @[Nguyễn Tác Giả A](${profAuthorAId}) ` +
      '🎉'.repeat(130);
    const [pendingTag] = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profPeerAId.toUpperCase()],
      postMediaId: media1Id.toUpperCase(),
    });
    const pendingRes = await controller.listPendingTags(peerA, {});
    expect(pendingRes.items).toHaveLength(1);
    expect(pendingRes.items[0].postContentPreview).toContain('@Khuyết danh');
    expect(pendingRes.items[0].postContentPreview).toContain('@Nguyễn Tác Giả A');
    expect(pendingRes.items[0].postContentPreview).not.toContain('Hồ Sơ Đã Xóa');
    expect(pendingRes.items[0].postContentPreview).not.toContain(profRemovedId);
    expect(pendingRes.items[0].postContentPreview).not.toContain(profAuthorAId);
    expect(pendingRes.items[0].postContentPreview.endsWith('…')).toBe(true);

    // 3) Gắn thêm thẻ cho peerA trên ảnh thứ 2 của cùng bài -> thông báo gộp theo postId (không theo từng ảnh)
    const [pendingTag2] = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profPeerAId],
      postMediaId: media2Id,
    });
    // Gỡ 1 trong 2 thẻ đang chờ -> vẫn còn 1 thẻ PENDING nên CHƯA xóa thông báo
    await controller.removePostTag(authorA, postPublicId, pendingTag2.id);
    expect(deletedNotificationKeys).toHaveLength(0);

    // 4) Phê duyệt thẻ còn lại -> xóa thông báo chờ xác nhận; updatePost & pinPost phải trả kèm tags!
    await controller.respondToPostTag(peerA, postPublicId, pendingTag.id, { action: 'APPROVE' });
    const expectedDedupeKey = buildGroupedNotificationDedupeKey(
      NOTIFICATION_TYPES.POST_TAGGED,
      postPublicId,
      peerA.id,
    );
    expect(deletedNotificationKeys).toContain(expectedDedupeKey);

    const edited = await controller.updatePost(authorA, postPublicId, {
      content: 'Nội dung đã cập nhật',
    });
    expect(edited.tags?.map((t) => t.taggedProfileId)).toEqual([profPeerAId]);

    const pinned = await controller.pinPost(clanHead, postPublicId, { pinned: true });
    expect(pinned.tags?.map((t) => t.taggedProfileId)).toEqual([profPeerAId]);

    // 5) Chặn hồ sơ DECEASED & kiểm tra Attachment READY + IMAGE
    await expect(
      controller.createPostTags(authorA, postPublicId, { taggedProfileIds: [profDeceasedId] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.createPostTags(authorA, postPublicId, {
        taggedProfileIds: [profMemberBId],
        postMediaId: mediaPendingId,
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.createPostTags(authorA, postPublicId, {
        taggedProfileIds: [profMemberBId],
        postMediaId: mediaVideoId,
      }),
    ).rejects.toThrow(BadRequestException);

    // 6) Cô lập TRONG_CHI trên listProfilePosts: memberB (Chi B) xem tường authorA và peerA (Chi A) không thấy postBranchAId
    const [branchTag] = await controller.createPostTags(authorA, postBranchAId, {
      taggedProfileIds: [profPeerAId],
    });
    await controller.respondToPostTag(peerA, postBranchAId, branchTag.id, { action: 'APPROVE' });

    const authorWallForB = await controller.listProfilePosts(memberB, profAuthorAId, {});
    expect(authorWallForB.items.map((p) => p.id)).toEqual([postPublicId]);
    const peerWallForB = await controller.listProfilePosts(memberB, profPeerAId, {});
    expect(peerWallForB.items.map((p) => p.id)).toEqual([postPublicId]);

    // 7) Người được gắn thẻ chuyển sang Chi B vẫn tự gỡ thẻ & tự từ chối thẻ bài Chi A được (không 403), nhưng không APPROVE được
    const peerProfile = profiles.find((p) => p.id === profPeerAId)!;
    peerProfile.branchId = branchB;
    const selfRemovedAfterMove = await controller.removePostTag(peerA, postBranchAId, branchTag.id);
    expect(selfRemovedAfterMove.status).toBe(PostTagStatus.REMOVED);

    // 8) Người được gắn thẻ tự gỡ -> tác giả KHÔNG được gắn lại trên cùng bài (403)
    peerProfile.branchId = branchA;
    await expect(
      controller.createPostTags(authorA, postBranchAId, { taggedProfileIds: [profPeerAId] }),
    ).rejects.toThrow(ForbiddenException);

    // Tác giả gắn nhầm rồi TÁC GIẢ tự gỡ -> xóa thông báo chờ & tác giả vẫn gắn lại được
    const [mistakeTag] = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profMemberBId],
    });
    deletedNotificationKeys.length = 0;
    await controller.removePostTag(authorA, postPublicId, mistakeTag.id);
    expect(deletedNotificationKeys).toContain(
      buildGroupedNotificationDedupeKey(NOTIFICATION_TYPES.POST_TAGGED, postPublicId, memberB.id),
    );
    const [retaggedAfterAuthorRemove] = await controller.createPostTags(authorA, postPublicId, {
      taggedProfileIds: [profMemberBId],
    });
    // memberB tự từ chối -> tác giả KHÔNG được gắn lại nữa (403)
    await controller.respondToPostTag(memberB, postPublicId, retaggedAfterAuthorRemove.id, {
      action: 'REJECT',
    });
    await expect(
      controller.createPostTags(authorA, postPublicId, { taggedProfileIds: [profMemberBId] }),
    ).rejects.toThrow(ForbiddenException);

    // 9) Race condition: updateMany trả count=0 (thẻ vừa bị gỡ song song) -> ném 400 và không ghi AuditLog
    const [raceTag] = await controller.createPostTags(authorA, postBranchAId, {
      taggedProfileIds: [profHeadId],
    });
    const auditBeforeRace = auditLogs.length;
    prisma.postTag.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      controller.respondToPostTag(clanHead, postBranchAId, raceTag.id, { action: 'APPROVE' }),
    ).rejects.toThrow(BadRequestException);
    expect(auditLogs.length).toBe(auditBeforeRace);

    // 10) P2002 trong createTags -> 409 Conflict (không 500)
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });
    prisma.postTag.create.mockRejectedValueOnce(p2002);
    await expect(
      controller.createPostTags(authorA, postPublicId, { taggedProfileIds: [profHeadId] }),
    ).rejects.toThrow(ConflictException);
  });
});
