import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  AccountStatus,
  ContentStatus,
  Gender,
  MediaKind,
  MediaStatus,
  MemberStatus,
  NotificationChannel,
  PostTagStatus,
  PrismaClient,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MailTransport } from '../notifications/mail.transport';
import {
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import { NOTIFICATION_TYPES } from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { FeedService } from './feed.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('PostTag trên PostgreSQL thật (B3-18: partial unique index, concurrency, BR-13 & notification)', () => {
  const schema = `test_post_tags_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let prisma: PrismaClient;
  let feedService: FeedService;

  let clanId: string;
  let branchAId: string;
  let branchBId: string;

  let authorUser: AuthUser;
  let peerUser: AuthUser;
  let memberBUser: AuthUser;

  let peerProfileId: string;
  let memberBProfileId: string;
  let removedProfileId: string;

  let publicPostId: string;
  let branchAPostId: string;
  let attachment1Id: string;
  let attachment2Id: string;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('schema', schema);
    const apiRoot = path.resolve(__dirname, '../..');
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js', { paths: [apiRoot] }), 'migrate', 'deploy'],
      { cwd: apiRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' },
    );
    prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });

    const policy = new PolicyService();
    const audit = new AuditService(prisma as unknown as PrismaService);
    const mailTransport = { isConfigured: () => false } as unknown as MailTransport;
    const notifications = new NotificationService(
      prisma as unknown as PrismaService,
      mailTransport,
    );
    feedService = new FeedService(
      prisma as unknown as PrismaService,
      policy,
      audit,
      undefined,
      notifications,
    );

    clanId = (await prisma.clan.create({ data: { clanCode: 'TAGPG', name: 'Họ Thẻ Ảnh' } })).id;
    branchAId = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchBId = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;

    const createMember = async (
      idx: number,
      branchId: string,
      fullName: string,
      status: MemberStatus = MemberStatus.ALIVE,
    ) => {
      const account = await prisma.account.create({
        data: {
          accountCode: `PTG${idx}`,
          phone: `094100000${idx}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      const profile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId,
          accountId: account.id,
          fullName,
          gender: Gender.MALE,
          generation: 4,
          status,
        },
      });
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
      const user: AuthUser = {
        id: account.id,
        profileId: profile.id,
        clanId,
        profileLinks: [{ clanId, profileId: profile.id }],
        roles: [],
      };
      return { account, profile, user };
    };

    const author = await createMember(1, branchAId, 'Nguyễn Tác Giả');
    const peer = await createMember(2, branchAId, 'Trần Đồng Chi');
    const memberB = await createMember(3, branchBId, 'Lê Chi Khác');
    const removed = await createMember(4, branchAId, 'Tên Bị Ẩn BR13', MemberStatus.REMOVED);

    authorUser = author.user;
    peerUser = peer.user;
    memberBUser = memberB.user;
    peerProfileId = peer.profile.id;
    memberBProfileId = memberB.profile.id;
    removedProfileId = removed.profile.id;

    const media1 = await prisma.mediaAsset.create({
      data: {
        clanId,
        uploaderId: authorUser.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        fileName: 'img1.jpg',
        storageKey: `tagpg/img1-${randomUUID()}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      },
    });
    const media2 = await prisma.mediaAsset.create({
      data: {
        clanId,
        uploaderId: authorUser.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        fileName: 'img2.jpg',
        storageKey: `tagpg/img2-${randomUUID()}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      },
    });

    const publicPost = await prisma.post.create({
      data: {
        clanId,
        branchId: null,
        authorId: authorUser.id,
        category: 'KY_NIEM_GIA_DINH',
        content: `Họp họ có @[Tên Bị Ẩn BR13](${removedProfileId}) và @[Nguyễn Tác Giả](${author.profile.id})`,
        status: ContentStatus.PUBLISHED,
        attachments: {
          create: [
            {
              fileName: 'img1.jpg',
              mimeType: 'image/jpeg',
              sizeBytes: 1024,
              storageKey: media1.storageKey,
              mediaAssetId: media1.id,
              sortOrder: 0,
            },
            {
              fileName: 'img2.jpg',
              mimeType: 'image/jpeg',
              sizeBytes: 1024,
              storageKey: media2.storageKey,
              mediaAssetId: media2.id,
              sortOrder: 1,
            },
          ],
        },
      },
      include: { attachments: { orderBy: { sortOrder: 'asc' } } },
    });
    publicPostId = publicPost.id;
    attachment1Id = publicPost.attachments[0].id;
    attachment2Id = publicPost.attachments[1].id;

    const branchAPost = await prisma.post.create({
      data: {
        clanId,
        branchId: branchAId,
        authorId: authorUser.id,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài nội bộ Chi A',
        status: ContentStatus.PUBLISHED,
      },
    });
    branchAPostId = branchAPost.id;
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }).catch(async () => {
        await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      });
      await prisma.$disconnect();
    }
  });

  it('2 partial unique index chặn trùng thẻ hiệu lực, cho phép tác giả gắn lại sau khi tác giả gỡ, và chặn gắn lại sau khi người được gắn từ chối', async () => {
    // 1) Gắn thẻ ở mức bài viết + 2 ảnh trên cùng bài -> chỉ tạo 1 thông báo POST_TAGGED gộp theo postId
    const [postTag] = await feedService.createPostTags(authorUser, publicPostId, {
      taggedProfileIds: [peerProfileId],
    });
    const [media1Tag] = await feedService.createPostTags(authorUser, publicPostId, {
      taggedProfileIds: [peerProfileId],
      postMediaId: attachment1Id,
    });
    const [media2Tag] = await feedService.createPostTags(authorUser, publicPostId, {
      taggedProfileIds: [peerProfileId],
      postMediaId: attachment2Id,
    });

    // Kiểm tra partial unique index trực tiếp ở tầng Postgres
    await expect(
      prisma.postTag.create({
        data: {
          postId: publicPostId,
          postMediaId: null,
          taggedProfileId: peerProfileId,
          taggedById: authorUser.id,
          status: PostTagStatus.PENDING,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.postTag.create({
        data: {
          postId: publicPostId,
          postMediaId: attachment1Id,
          taggedProfileId: peerProfileId,
          taggedById: authorUser.id,
          status: PostTagStatus.APPROVED,
        },
      }),
    ).rejects.toThrow();

    const dedupeKey = buildGroupedNotificationDedupeKey(
      NOTIFICATION_TYPES.POST_TAGGED,
      publicPostId,
      peerUser.id,
    );
    const notifCount = await prisma.notification.count({
      where: { accountId: peerUser.id, type: NOTIFICATION_TYPES.POST_TAGGED, channel: NotificationChannel.IN_APP },
    });
    expect(notifCount).toBe(1);

    // 2) Kiểm tra BR-13 ở listPendingTags: che tên thật REMOVED & không lộ UUID token
    const pending = await feedService.listPendingTags(peerUser, {});
    expect(pending.items.length).toBeGreaterThanOrEqual(3);
    expect(pending.items[0].postContentPreview).toContain('@Khuyết danh');
    expect(pending.items[0].postContentPreview).not.toContain('Tên Bị Ẩn BR13');
    expect(pending.items[0].postContentPreview).not.toContain(removedProfileId);

    // 3) Tác giả gỡ cả 3 thẻ -> thông báo chờ xác nhận bị xóa sạch và tác giả vẫn gắn lại được (partial unique index chỉ lọc status <> REMOVED)
    await feedService.removePostTag(authorUser, publicPostId, postTag.id);
    await feedService.removePostTag(authorUser, publicPostId, media1Tag.id);
    expect(await prisma.notification.count({ where: { dedupeKey } })).toBe(1);
    await feedService.removePostTag(authorUser, publicPostId, media2Tag.id);
    expect(await prisma.notification.count({ where: { dedupeKey } })).toBe(0);

    const [retagged] = await feedService.createPostTags(authorUser, publicPostId, {
      taggedProfileIds: [peerProfileId],
      postMediaId: attachment1Id,
    });
    expect(retagged.id).not.toBe(media1Tag.id);
    expect(retagged.status).toBe(PostTagStatus.PENDING);

    // 4) Đua song song APPROVE vs DELETE: thẻ không bao giờ vừa APPROVED vừa có removedAt
    const settled = await Promise.allSettled([
      feedService.respondToPostTag(peerUser, publicPostId, retagged.id, { action: 'APPROVE' }),
      feedService.removePostTag(authorUser, publicPostId, retagged.id),
    ]);
    const finalRow = await prisma.postTag.findUniqueOrThrow({ where: { id: retagged.id } });
    if (finalRow.status === PostTagStatus.APPROVED) {
      expect(finalRow.removedAt).toBeNull();
    } else {
      expect(finalRow.status).toBe(PostTagStatus.REMOVED);
      expect(finalRow.removedAt).not.toBeNull();
    }
    expect(settled.some((r) => r.status === 'fulfilled')).toBe(true);

    // 5) Người được gắn thẻ tự từ chối -> không cho tác giả gắn lại trên cùng bài
    const [memberBTag] = await feedService.createPostTags(authorUser, publicPostId, {
      taggedProfileIds: [memberBProfileId],
    });
    await feedService.respondToPostTag(memberBUser, publicPostId, memberBTag.id, {
      action: 'REJECT',
    });
    await expect(
      feedService.createPostTags(authorUser, publicPostId, {
        taggedProfileIds: [memberBProfileId],
      }),
    ).rejects.toThrow('Thành viên này đã từ chối hoặc gỡ thẻ khỏi bài viết này');

    // 6) BR-13 ở GET /posts?taggedProfileId=<removedProfileId>: trả rỗng
    await prisma.postTag.create({
      data: {
        postId: publicPostId,
        taggedProfileId: removedProfileId,
        taggedById: authorUser.id,
        status: PostTagStatus.APPROVED,
        respondedAt: new Date(),
      },
    });
    const listByRemoved = await feedService.listPosts(memberBUser, {
      taggedProfileId: removedProfileId,
    });
    expect(listByRemoved.items).toHaveLength(0);

    // 7) Người được gắn thẻ chuyển chi vẫn tự gỡ được thẻ trên bài Chi A
    const [branchTag] = await feedService.createPostTags(authorUser, branchAPostId, {
      taggedProfileIds: [peerProfileId],
    });
    await feedService.respondToPostTag(peerUser, branchAPostId, branchTag.id, {
      action: 'APPROVE',
    });
    await prisma.memberProfile.update({
      where: { id: peerProfileId },
      data: { branchId: branchBId },
    });
    const removedAfterMove = await feedService.removePostTag(peerUser, branchAPostId, branchTag.id);
    expect(removedAfterMove.status).toBe(PostTagStatus.REMOVED);
  });
});
