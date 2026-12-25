import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  ContentStatus,
  Gender,
  MemberStatus,
  NotificationChannel,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { FeedModule } from '../feed/feed.module';
import { FeedService } from '../feed/feed.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import {
  buildFeedNotificationContent,
  MASKED_POST_NOTIFICATION_CONTENT,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
  REACTION_RERAISE_COOLDOWN_MS,
} from './notification.types';
import { NotificationsModule } from './notifications.module';

describe('Thông báo bảng tin gộp & kiểm phạm vi khi đọc trên PostgreSQL (B1-20: R10–R15)', () => {
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let feedService: FeedService;
  let notificationService: NotificationService;
  let notificationController: NotificationController;

  let clanId: string;
  let branchAId: string;
  let branchBId: string;

  let authorA: AuthUser;
  let commenterB: AuthUser;
  let commenterC: AuthUser;
  let memberBranchB: AuthUser;
  let clanHead: AuthUser;

  const createdAccountIds: string[] = [];
  const createdPostIds: string[] = [];
  let seq = 1;

  async function createMember(opts: {
    tag: string;
    fullName: string;
    branchId: string | null;
    roleType?: RoleType;
    roleBranchId?: string | null;
  }): Promise<AuthUser> {
    const idx = String(seq++).padStart(2, '0');
    const acc = await prisma.account.create({
      data: {
        accountCode: `FN${opts.tag}${idx}${runSuffix}`.slice(0, 14).toUpperCase(),
        displayName: opts.fullName,
        phone: `094${idx}${runSuffix.slice(0, 5)}`,
        email: `feed_notif_${opts.tag}_${idx}_${runSuffix}@example.com`,
        passwordHash: 'hashed',
        status: AccountStatus.ACTIVE,
      },
    });
    createdAccountIds.push(acc.id);

    const prof = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: opts.branchId,
        accountId: acc.id,
        fullName: opts.fullName,
        gender: Gender.MALE,
        generation: 3,
        status: MemberStatus.ALIVE,
      },
    });
    await prisma.accountProfileLink.create({
      data: {
        accountId: acc.id,
        clanId,
        profileId: prof.id,
      },
    });

    const roles: AuthUser['roles'] = [];
    if (opts.roleType) {
      await prisma.roleAssignment.create({
        data: {
          accountId: acc.id,
          clanId,
          branchId: opts.roleBranchId ?? null,
          type: opts.roleType,
          validTo: null,
        },
      });
      roles.push({
        type: opts.roleType,
        clanId,
        branchId: opts.roleBranchId ?? null,
      });
    }

    return {
      id: acc.id,
      accountCode: acc.accountCode,
      displayName: opts.fullName,
      phone: acc.phone,
      email: acc.email,
      status: acc.status,
      profileId: prof.id,
      clanId,
      profileLinks: [{ clanId, profileId: prof.id }],
      roles,
    };
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'test-feed-notif-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        AuthModule,
        NotificationsModule,
        FeedModule,
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    feedService = moduleRef.get(FeedService);
    notificationService = moduleRef.get(NotificationService);
    notificationController = moduleRef.get(NotificationController);

    const clan = await prisma.clan.create({
      data: {
        clanCode: `CLAN-FN-${runSuffix}`,
        name: `Dòng họ Bảng Tin ${runSuffix}`,
      },
    });
    clanId = clan.id;

    const [bA, bB] = await Promise.all([
      prisma.branch.create({ data: { clanId, name: 'Chi A' } }),
      prisma.branch.create({ data: { clanId, name: 'Chi B' } }),
    ]);
    branchAId = bA.id;
    branchBId = bB.id;

    authorA = await createMember({
      tag: 'AA',
      fullName: 'Nguyễn Văn Tác Giả',
      branchId: branchAId,
    });
    commenterB = await createMember({
      tag: 'CB',
      fullName: 'Trần Văn Bình Luận B',
      branchId: branchAId,
    });
    commenterC = await createMember({
      tag: 'CC',
      fullName: 'Lê Thị Bình Luận C',
      branchId: branchAId,
    });
    memberBranchB = await createMember({
      tag: 'MB',
      fullName: 'Phạm Văn Chi B',
      branchId: branchBId,
    });
    clanHead = await createMember({
      tag: 'CH',
      fullName: 'Trưởng Họ Toàn Dòng',
      branchId: null,
      roleType: RoleType.CLAN_HEAD,
    });
  }, 120_000);

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { accountId: { in: createdAccountIds } },
    });
    await prisma.account.updateMany({
      where: { id: { in: createdAccountIds } },
      data: { status: AccountStatus.ACTIVE },
    });
    // Đảm bảo hồ sơ authorA luôn quay lại branchA sau các bài test đổi chi
    await prisma.memberProfile.update({
      where: { id: authorA.profileId! },
      data: { branchId: branchAId },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.auditLog.deleteMany({
          where: { actorId: { in: createdAccountIds } },
        });
      });

      await prisma.notification.deleteMany({
        where: { accountId: { in: createdAccountIds } },
      });
      if (createdPostIds.length > 0) {
        await prisma.commentReaction.deleteMany({
          where: { comment: { postId: { in: createdPostIds } } },
        });
        // Xóa trả lời trước bình luận cha do onDelete: Restrict
        await prisma.comment.deleteMany({
          where: { postId: { in: createdPostIds }, depth: 2 },
        });
        await prisma.comment.deleteMany({
          where: { postId: { in: createdPostIds }, depth: 1 },
        });
        await prisma.comment.deleteMany({
          where: { postId: { in: createdPostIds } },
        });
        await prisma.reaction.deleteMany({
          where: { postId: { in: createdPostIds } },
        });
        await prisma.post.deleteMany({
          where: { id: { in: createdPostIds } },
        });
      }
      if (clanId) {
        await prisma.roleAssignment.deleteMany({ where: { clanId } });
        await prisma.accountProfileLink.deleteMany({ where: { clanId } });
        await prisma.memberProfile.deleteMany({ where: { clanId } });
        await prisma.branch.deleteMany({ where: { clanId } });
        await prisma.clan.delete({ where: { id: clanId } });
      }
      await prisma.account.deleteMany({
        where: { id: { in: createdAccountIds } },
      });
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  async function createClanPost(author: AuthUser, scope: 'TOAN_HO' | 'TRONG_CHI' = 'TOAN_HO', branchId?: string) {
    const post = await feedService.createPost(author, {
      content: `Nội dung bí mật bài viết ${runSuffix}`,
      scope,
      ...(scope === 'TRONG_CHI' ? { branchId } : {}),
    });
    createdPostIds.push(post.id);
    return post;
  }

  it('R10: hai người bình luận đồng thời trên Postgres -> đúng một dòng gộp "2 người", không email, không lộ tên hay trích bài', async () => {
    const post = await createClanPost(authorA, 'TOAN_HO');

    await Promise.all([
      feedService.createComment(commenterB, post.id, { content: 'Bình luận đồng thời từ B' }),
      feedService.createComment(commenterC, post.id, { content: 'Bình luận đồng thời từ C' }),
    ]);

    const rows = await prisma.notification.findMany({
      where: { accountId: authorA.id, refId: post.id },
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].channel).toBe(NotificationChannel.IN_APP);
    expect(rows[0].type).toBe(NOTIFICATION_TYPES.POST_COMMENTED);
    expect(rows[0].refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(rows[0].refId).toBe(post.id);
    expect(rows[0].read).toBe(false);
    expect(rows[0].dedupeKey).toBe(
      `${NOTIFICATION_TYPES.POST_COMMENTED}:${post.id}:${authorA.id}:IN_APP`,
    );
    expect(rows[0].content).toContain('2 người');
    // Tuyệt đối không chứa tên người hay trích bài
    expect(rows[0].content).not.toContain('Trần Văn');
    expect(rows[0].content).not.toContain('Lê Thị');
    expect(rows[0].content).not.toContain('Nội dung bí mật');
    expect(rows[0].content).not.toContain('Bình luận đồng thời');

    // Bình luận đã bị xóa mềm không được tính vào số người
    const allComments = await prisma.comment.findMany({ where: { postId: post.id } });
    const cComment = allComments.find((c) => c.authorId === commenterC.id)!;
    await feedService.softDeleteComment(commenterC, post.id, cComment.id);

    // Người B bình luận thêm -> chỉ còn 1 người có bình luận PUBLISHED
    await feedService.createComment(commenterB, post.id, { content: 'B bình luận thêm' });
    const updatedRow = await prisma.notification.findUniqueOrThrow({ where: { id: rows[0].id } });
    expect(updatedRow.content).toContain('1 người');
  });

  it('R11: trả lời bình luận của chính tác giả bài -> đúng 1 thông báo COMMENT_REPLIED; trả lời người khác -> tách đúng 2 thông báo', async () => {
    const post = await createClanPost(authorA, 'TOAN_HO');

    // 1. Tác giả A tự bình luận trên bài mình (không tự báo), sau đó B trả lời bình luận của A
    const rootByA = await feedService.createComment(authorA, post.id, {
      content: 'Tác giả bổ sung thêm',
    });
    expect(await prisma.notification.count({ where: { accountId: authorA.id } })).toBe(0);

    await feedService.createComment(commenterB, post.id, {
      content: 'B trả lời bình luận của tác giả',
      parentCommentId: rootByA.id,
    });

    const notifsForA = await prisma.notification.findMany({
      where: { accountId: authorA.id, refId: post.id },
    });
    expect(notifsForA).toHaveLength(1);
    expect(notifsForA[0].type).toBe(NOTIFICATION_TYPES.COMMENT_REPLIED);
    expect(notifsForA[0].refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(notifsForA[0].refId).toBe(post.id);
    expect(notifsForA[0].dedupeKey).toBe(
      `${NOTIFICATION_TYPES.COMMENT_REPLIED}:${rootByA.id}:${authorA.id}:IN_APP`,
    );

    // 2. B viết bình luận gốc trên bài mới của A, rồi C trả lời B -> B nhận COMMENT_REPLIED, A nhận POST_COMMENTED
    const post2 = await createClanPost(authorA, 'TOAN_HO');
    const rootByB = await feedService.createComment(commenterB, post2.id, {
      content: 'Bình luận gốc của B',
    });
    await feedService.createComment(commenterC, post2.id, {
      content: 'C trả lời bình luận của B',
      parentCommentId: rootByB.id,
    });

    const notifsForB = await prisma.notification.findMany({
      where: { accountId: commenterB.id, refId: post2.id },
    });
    expect(notifsForB).toHaveLength(1);
    expect(notifsForB[0].type).toBe(NOTIFICATION_TYPES.COMMENT_REPLIED);
    expect(notifsForB[0].refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(notifsForB[0].refId).toBe(post2.id);

    const notifsForAOnPost2 = await prisma.notification.findMany({
      where: { accountId: authorA.id, refId: post2.id },
    });
    expect(notifsForAOnPost2).toHaveLength(1);
    expect(notifsForAOnPost2[0].type).toBe(NOTIFICATION_TYPES.POST_COMMENTED);
    expect(notifsForAOnPost2[0].content).toContain('2 người');
  });

  it('R12: tự bình luận, tự trả lời, tự thả cảm xúc và đổi/bỏ cảm xúc không tạo hoặc đẩy lại thông báo', async () => {
    const post = await createClanPost(authorA, 'TOAN_HO');

    const ownRoot = await feedService.createComment(authorA, post.id, {
      content: 'Tự bình luận bài mình',
    });
    await feedService.createComment(authorA, post.id, {
      content: 'Tự trả lời bình luận mình',
      parentCommentId: ownRoot.id,
    });
    await feedService.putReaction(authorA, post.id, { kind: 'LIKE' });
    await feedService.putCommentReaction(authorA, post.id, ownRoot.id, { kind: 'LOVE' });

    expect(await prisma.notification.count({ where: { accountId: authorA.id } })).toBe(0);

    // B thả cảm xúc LIKE -> tạo 1 thông báo, A đọc xong
    await feedService.putReaction(commenterB, post.id, { kind: 'LIKE' });
    const notif = await prisma.notification.findFirstOrThrow({
      where: { accountId: authorA.id, type: NOTIFICATION_TYPES.POST_REACTED },
    });
    await notificationController.markAsRead(authorA, notif.id);
    const afterRead = await prisma.notification.findUniqueOrThrow({ where: { id: notif.id } });

    // B đổi sang LOVE rồi bỏ cảm xúc -> KHÔNG đẩy lại, KHÔNG tạo thêm dòng
    await feedService.putReaction(commenterB, post.id, { kind: 'LOVE' });
    await feedService.putReaction(commenterB, post.id, { kind: null });

    const afterChangeAndRemove = await prisma.notification.findMany({
      where: { accountId: authorA.id, type: NOTIFICATION_TYPES.POST_REACTED },
    });
    expect(afterChangeAndRemove).toHaveLength(1);
    expect(afterChangeAndRemove[0].read).toBe(true);
    expect(afterChangeAndRemove[0].createdAt.getTime()).toBe(afterRead.createdAt.getTime());
  });

  it('R12b: hai yêu cầu thả cảm xúc cùng lúc của một người chỉ báo và ghi vết một lần', async () => {
    const post = await createClanPost(authorA, 'TOAN_HO');
    const comment = await feedService.createComment(authorA, post.id, { content: 'Gốc' });
    const notify = jest.spyOn(notificationService, 'notifyGroupedInTx');

    // Giao dịch kia đã thêm cảm xúc nhưng chưa commit: yêu cầu của B đọc thấy "chưa có" rồi phải chờ
    const race = async (
      insert: (tx: Prisma.TransactionClient) => Promise<unknown>,
      request: () => Promise<unknown>,
    ) => {
      let pending!: Promise<unknown>;
      await prisma.$transaction(async (tx) => {
        await insert(tx);
        pending = request();
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      await pending;
    };
    const mine = { accountId: commenterB.id, kind: 'LIKE' as const };
    await race(
      (tx) => tx.reaction.create({ data: { postId: post.id, ...mine } }),
      () => feedService.putReaction(commenterB, post.id, { kind: 'LIKE' }),
    );
    await race(
      (tx) => tx.commentReaction.create({ data: { commentId: comment.id, ...mine } }),
      () => feedService.putCommentReaction(commenterB, post.id, comment.id, { kind: 'LIKE' }),
    );

    expect(notify).not.toHaveBeenCalled();
    notify.mockRestore();
    expect(await prisma.reaction.count({ where: { postId: post.id } })).toBe(1);
    expect(await prisma.commentReaction.count({ where: { commentId: comment.id } })).toBe(1);
  });

  it('R13: bật/tắt cảm xúc liên tục không đẩy lại dòng đã đọc trong 10 phút; quá 10 phút hoặc khi chưa đọc thì đẩy lên lại', async () => {
    const post = await createClanPost(authorA, 'TOAN_HO');
    const commentByB = await feedService.createComment(commenterB, post.id, {
      content: 'Bình luận để thử cảm xúc',
    });

    // 1. Cảm xúc bài viết: B thả LIKE -> A đánh dấu đã đọc
    await feedService.putReaction(commenterB, post.id, { kind: 'LIKE' });
    const postReactNotif = await prisma.notification.findFirstOrThrow({
      where: { accountId: authorA.id, type: NOTIFICATION_TYPES.POST_REACTED },
    });
    await notificationController.markAsRead(authorA, postReactNotif.id);
    const readTimestamp = (
      await prisma.notification.findUniqueOrThrow({ where: { id: postReactNotif.id } })
    ).createdAt;

    // B bật/tắt liên tục trong vòng 10 phút + C thả thêm -> chỉ cập nhật nội dung, giữ read=true và createdAt cũ
    await feedService.putReaction(commenterB, post.id, { kind: 'LIKE' }); // gỡ
    await feedService.putReaction(commenterB, post.id, { kind: 'JOY' }); // bật lại
    await feedService.putReaction(commenterC, post.id, { kind: 'CARE' }); // thêm C

    const withinCooldown = await prisma.notification.findUniqueOrThrow({
      where: { id: postReactNotif.id },
    });
    expect(withinCooldown.read).toBe(true);
    expect(withinCooldown.createdAt.getTime()).toBe(readTimestamp.getTime());
    expect(withinCooldown.content).toContain('2 người');

    // Giả lập đã quá 10 phút từ createdAt -> B tắt rồi bật lại -> được đưa lên lại (read=false, createdAt mới)
    const elevenMinutesAgo = new Date(Date.now() - REACTION_RERAISE_COOLDOWN_MS - 60_000);
    await prisma.notification.update({
      where: { id: postReactNotif.id },
      data: { createdAt: elevenMinutesAgo },
    });
    await feedService.putReaction(commenterB, post.id, { kind: null }); // gỡ
    await feedService.putReaction(commenterB, post.id, { kind: 'LOVE' }); // bật lại sau >10 phút

    const afterCooldown = await prisma.notification.findUniqueOrThrow({
      where: { id: postReactNotif.id },
    });
    expect(afterCooldown.read).toBe(false);
    expect(afterCooldown.createdAt.getTime()).toBeGreaterThan(elevenMinutesAgo.getTime());

    // 2. Cảm xúc bình luận: dòng chưa đọc cập nhật bình thường; dòng đã đọc tôn trọng cooldown 10 phút
    await feedService.putCommentReaction(commenterC, post.id, commentByB.id, { kind: 'LIKE' });
    const commentReactNotif = await prisma.notification.findFirstOrThrow({
      where: { accountId: commenterB.id, type: NOTIFICATION_TYPES.COMMENT_REACTED },
    });
    expect(commentReactNotif.refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(commentReactNotif.refId).toBe(post.id);
    expect(commentReactNotif.dedupeKey).toBe(
      `${NOTIFICATION_TYPES.COMMENT_REACTED}:${commentByB.id}:${commenterB.id}:IN_APP`,
    );

    // Đang chưa đọc -> A thả thêm -> cập nhật bình thường (vẫn chưa đọc, lên đầu, "2 người")
    const beforeUnreadUpdate = commentReactNotif.createdAt.getTime();
    await feedService.putCommentReaction(authorA, post.id, commentByB.id, { kind: 'LOVE' });
    const stillUnread = await prisma.notification.findUniqueOrThrow({
      where: { id: commentReactNotif.id },
    });
    expect(stillUnread.read).toBe(false);
    expect(stillUnread.content).toContain('2 người');
    expect(stillUnread.createdAt.getTime()).toBeGreaterThan(beforeUnreadUpdate);

    // Đánh dấu đã đọc -> C tắt rồi bật lại trong 10 phút -> giữ nguyên read=true và createdAt
    await notificationController.markAsRead(commenterB, commentReactNotif.id);
    const commentReadAt = stillUnread.createdAt.getTime();
    await feedService.putCommentReaction(commenterC, post.id, commentByB.id, { kind: null });
    await feedService.putCommentReaction(commenterC, post.id, commentByB.id, { kind: 'CARE' });
    const commentWithinCooldown = await prisma.notification.findUniqueOrThrow({
      where: { id: commentReactNotif.id },
    });
    expect(commentWithinCooldown.read).toBe(true);
    expect(commentWithinCooldown.createdAt.getTime()).toBe(commentReadAt);
  });

  it('R14: người nhận mất quyền xem hoặc bài bị ẩn -> không tạo mới, che khi đọc (list & markAsRead) không sửa DB và đúng 1 truy vấn cho cả trang', async () => {
    // Tạo 2 bài TRONG_CHI (branchA) của authorA
    const post1 = await createClanPost(authorA, 'TRONG_CHI', branchAId);
    const post2 = await createClanPost(authorA, 'TRONG_CHI', branchAId);
    const post3 = await createClanPost(authorA, 'TRONG_CHI', branchAId);

    // 1. Khi authorA còn ở branchA -> bình luận tạo thông báo bình thường cho post1 & post2
    await feedService.createComment(commenterB, post1.id, { content: 'Bình luận bài 1' });
    await feedService.createComment(commenterB, post2.id, { content: 'Bình luận bài 2' });

    const notifPost1 = await prisma.notification.findFirstOrThrow({
      where: { accountId: authorA.id, refId: post1.id },
    });
    const notifPost2 = await prisma.notification.findFirstOrThrow({
      where: { accountId: authorA.id, refId: post2.id },
    });

    // 2. Ẩn post1 (HIDDEN) -> listNotifications trả che nội dung + refId=null cho post1, giữ nguyên post2; đúng 1 $queryRaw cho cả trang
    await prisma.post.update({
      where: { id: post1.id },
      data: { status: ContentStatus.HIDDEN },
    });

    const queryRawSpy = jest.spyOn(prisma, '$queryRaw');
    try {
      const listRes = await notificationController.list(authorA, { limit: 20 });
      expect(queryRawSpy).toHaveBeenCalledTimes(1);

      const item1 = listRes.items.find((i) => i.id === notifPost1.id)!;
      const item2 = listRes.items.find((i) => i.id === notifPost2.id)!;
      expect(item1.content).toBe(MASKED_POST_NOTIFICATION_CONTENT);
      expect(item1.refId).toBeNull();
      expect(item2.content).toContain('1 người');
      expect(item2.refId).toBe(post2.id);
    } finally {
      queryRawSpy.mockRestore();
    }

    // markAsRead cho post1 cũng che nội dung và refId = null, KHÔNG sửa dữ liệu trong DB
    const marked1 = await notificationController.markAsRead(authorA, notifPost1.id);
    expect(marked1.read).toBe(true);
    expect(marked1.content).toBe(MASKED_POST_NOTIFICATION_CONTENT);
    expect(marked1.refId).toBeNull();

    const dbRow1 = await prisma.notification.findUniqueOrThrow({ where: { id: notifPost1.id } });
    expect(dbRow1.content).toContain('1 người');
    expect(dbRow1.refId).toBe(post1.id);

    // 3. Chuyển hồ sơ authorA sang branchB (mất quyền xem bài trong chi A)
    await prisma.memberProfile.update({
      where: { id: authorA.profileId! },
      data: { branchId: branchBId },
    });

    // Bình luận mới trên post3 (branchA) -> KHÔNG tạo thông báo mới cho authorA
    await feedService.createComment(commenterB, post3.id, {
      content: 'Bình luận khi tác giả đã chuyển sang chi khác',
    });
    expect(
      await prisma.notification.count({
        where: { accountId: authorA.id, refId: post3.id },
      }),
    ).toBe(0);

    // Khi authorA đọc lại danh sách & markAsRead cho post2 (vẫn PUBLISHED nhưng ngoài phạm vi chi) -> bị che
    const listAfterBranchMove = await notificationController.list(authorA, { limit: 20 });
    const item2Masked = listAfterBranchMove.items.find((i) => i.id === notifPost2.id)!;
    expect(item2Masked.content).toBe(MASKED_POST_NOTIFICATION_CONTENT);
    expect(item2Masked.refId).toBeNull();

    const marked2 = await notificationController.markAsRead(authorA, notifPost2.id);
    expect(marked2.content).toBe(MASKED_POST_NOTIFICATION_CONTENT);
    expect(marked2.refId).toBeNull();

    // 4. Khôi phục branchA nhưng khóa tài khoản authorA -> bình luận mới không tạo thông báo
    await prisma.memberProfile.update({
      where: { id: authorA.profileId! },
      data: { branchId: branchAId },
    });
    await prisma.account.update({
      where: { id: authorA.id },
      data: { status: AccountStatus.LOCKED },
    });
    await feedService.createComment(commenterC, post3.id, {
      content: 'Bình luận khi tác giả bị khóa tài khoản',
    });
    expect(
      await prisma.notification.count({
        where: { accountId: authorA.id, refId: post3.id },
      }),
    ).toBe(0);

    // 5. Trang không có dòng POST -> không gọi $queryRaw kiểm phạm vi bài viết
    const noPostSpy = jest.spyOn(prisma, '$queryRaw');
    try {
      await notificationController.list(memberBranchB, { limit: 20 });
      expect(noPostSpy).not.toHaveBeenCalled();
    } finally {
      noPostSpy.mockRestore();
    }
  });

  it('Điểm nối B3-15/B3-16: notifyGroupedInTx hoạt động đúng cho POST_MENTIONED và POST_SHARED với refType=POST', async () => {
    const post = await createClanPost(clanHead, 'TOAN_HO');

    const r1 = await prisma.$transaction((tx) =>
      notificationService.notifyGroupedInTx(tx, {
        type: NOTIFICATION_TYPES.POST_MENTIONED,
        recipientId: authorA.id,
        groupKey: post.id,
        refId: post.id,
        content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_MENTIONED, 1),
      }),
    );
    expect(r1.action).toBe('created');

    const r2 = await prisma.$transaction((tx) =>
      notificationService.notifyGroupedInTx(tx, {
        type: NOTIFICATION_TYPES.POST_SHARED,
        recipientId: clanHead.id,
        groupKey: post.id,
        refId: post.id,
        content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_SHARED, 2),
      }),
    );
    expect(r2.action).toBe('created');

    const [mentionNotif, shareNotif] = await Promise.all([
      prisma.notification.findUniqueOrThrow({ where: { id: r1.id! } }),
      prisma.notification.findUniqueOrThrow({ where: { id: r2.id! } }),
    ]);

    expect(mentionNotif.type).toBe(NOTIFICATION_TYPES.POST_MENTIONED);
    expect(mentionNotif.refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(mentionNotif.refId).toBe(post.id);
    expect(mentionNotif.content).toBe('Có 1 người đã nhắc đến bạn trong một bài viết.');

    expect(shareNotif.type).toBe(NOTIFICATION_TYPES.POST_SHARED);
    expect(shareNotif.refType).toBe(NOTIFICATION_REF_TYPES.POST);
    expect(shareNotif.refId).toBe(post.id);
    expect(shareNotif.content).toBe('Có 2 người đã chia sẻ bài viết của bạn.');
  });
});
