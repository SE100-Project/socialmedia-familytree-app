import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberStatus,
  NotificationChannel,
} from '@prisma/client';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { acquireEmailOutboxTestLock } from '../prisma/testing/email-outbox-lock';
import { ListNotificationsQueryDto } from './dto';
import { NotificationController } from './notification.controller';
import {
  MASKED_MEMORIAL_NOTIFICATION_CONTENT,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from './notification.types';
import { NotificationsModule } from './notifications.module';

describe('NotificationController API Integration Test (UC-27)', () => {
  let releaseOutboxLock: (() => Promise<void>) | null = null;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let controller: NotificationController;
  let validationPipe: ValidationPipe;

  let userA: AuthUser;
  let userB: AuthUser;
  const createdAccountIds: string[] = [];
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  beforeAll(async () => {
    releaseOutboxLock = await acquireEmailOutboxTestLock();
    try {
      moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            load: [() => ({ JWT_ACCESS_SECRET: 'test-notif-ctrl-secret-12345678' })],
          }),
          PrismaModule,
          AuthModule,
          NotificationsModule,
        ],
      }).compile();

      prisma = moduleRef.get(PrismaService);
      controller = moduleRef.get(NotificationController);
      validationPipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const accA = await prisma.account.create({
        data: {
          accountCode: `NCA${runSuffix}`,
          phone: `0921${runSuffix.slice(0, 6)}`,
          email: `ctrl_a_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const accB = await prisma.account.create({
        data: {
          accountCode: `NCB${runSuffix}`,
          phone: `0922${runSuffix.slice(0, 6)}`,
          email: `ctrl_b_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      createdAccountIds.push(accA.id, accB.id);

      // Tài khoản chưa gia nhập dòng họ (profileId: null, clanId: null) vẫn dùng được API thông báo
      userA = {
        id: accA.id,
        accountCode: accA.accountCode,
        phone: accA.phone,
        email: accA.email,
        status: accA.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };
      userB = {
        id: accB.id,
        accountCode: accB.accountCode,
        phone: accB.phone,
        email: accB.email,
        status: accB.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };
    } catch (err) {
      await releaseOutboxLock();
      releaseOutboxLock = null;
      throw err;
    }
  }, 120_000);

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { accountId: { in: createdAccountIds } },
    });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.notification.deleteMany({
          where: { accountId: { in: createdAccountIds } },
        });
        await prisma.account.deleteMany({
          where: { id: { in: createdAccountIds } },
        });
      }
      if (moduleRef) {
        await moduleRef.close();
      }
    } finally {
      await releaseOutboxLock?.();
      releaseOutboxLock = null;
    }
  });

  it('cô lập giữa hai tài khoản, không trả dedupeKey/lastError, và chặn cursor của người khác bằng 400', async () => {
    const nA = await prisma.notification.create({
      data: {
        accountId: userA.id,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Thông báo của tài khoản A',
        refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
        refId: randomUUID(),
        dedupeKey: `test:iso:a:${randomUUID()}`,
        lastError: 'INTERNAL_SHOULD_NOT_LEAK',
      },
    });
    const nB = await prisma.notification.create({
      data: {
        accountId: userB.id,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Thông báo của tài khoản B',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: randomUUID(),
        dedupeKey: `test:iso:b:${randomUUID()}`,
      },
    });

    const listA = await controller.list(userA, { limit: 20 });
    expect(listA.items).toHaveLength(1);
    expect(listA.items[0].id).toBe(nA.id);
    expect(Object.keys(listA.items[0]).sort()).toEqual([
      'content',
      'createdAt',
      'id',
      'read',
      'refId',
      'refType',
      'type',
    ]);
    expect(listA.items[0]).not.toHaveProperty('dedupeKey');
    expect(listA.items[0]).not.toHaveProperty('lastError');

    // Cursor thuộc userB bị từ chối 400
    await expect(controller.list(userA, { cursor: nB.id, limit: 20 })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // Đánh dấu thông báo của userB trả 404
    await expect(controller.markAsRead(userA, nB.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('phân trang ổn định theo createdAt desc, id desc khi nhiều dòng có cùng thời điểm createdAt', async () => {
    const sameTime = new Date('2026-12-22T10:00:00.000Z');
    const createdIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const row = await prisma.notification.create({
        data: {
          accountId: userA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
          content: `Thông báo cùng mốc thời gian #${i}`,
          createdAt: sameTime,
        },
      });
      createdIds.push(row.id);
    }

    const expectedDescIds = [...createdIds].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

    const page1 = await controller.list(userA, { limit: 2 });
    expect(page1.items.map((i) => i.id)).toEqual(expectedDescIds.slice(0, 2));
    expect(page1.nextCursor).toBe(expectedDescIds[1]);

    const page2 = await controller.list(userA, { cursor: page1.nextCursor!, limit: 2 });
    expect(page2.items.map((i) => i.id)).toEqual(expectedDescIds.slice(2, 4));
    expect(page2.nextCursor).toBe(expectedDescIds[3]);

    const page3 = await controller.list(userA, { cursor: page2.nextCursor!, limit: 2 });
    expect(page3.items.map((i) => i.id)).toEqual(expectedDescIds.slice(4, 5));
    expect(page3.nextCursor).toBeNull();
  });

  it('parse đúng query unread="false" và unread="true" qua ValidationPipe (không bị lỗi Boolean("false") === true)', async () => {
    await prisma.notification.createMany({
      data: [
        {
          accountId: userA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Đã đọc',
          read: true,
        },
        {
          accountId: userA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
          content: 'Chưa đọc',
          read: false,
        },
      ],
    });

    const queryFalse = (await validationPipe.transform(
      { unread: 'false', limit: '20' },
      { type: 'query', metatype: ListNotificationsQueryDto },
    )) as ListNotificationsQueryDto;
    expect(queryFalse.unread).toBe(false);

    const resAll = await controller.list(userA, queryFalse);
    expect(resAll.items).toHaveLength(2);

    const queryTrue = (await validationPipe.transform(
      { unread: 'true', limit: '20' },
      { type: 'query', metatype: ListNotificationsQueryDto },
    )) as ListNotificationsQueryDto;
    expect(queryTrue.unread).toBe(true);

    const resUnread = await controller.list(userA, queryTrue);
    expect(resUnread.items).toHaveLength(1);
    expect(resUnread.items[0].read).toBe(false);

    await expect(
      validationPipe.transform(
        { unread: 'khong-hop-le' },
        { type: 'query', metatype: ListNotificationsQueryDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('unread-count, markAsRead (idempotent + dòng EMAIL trả 404) và read-all', async () => {
    const inApp1 = await prisma.notification.create({
      data: {
        accountId: userA.id,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Thông báo IN_APP 1',
        read: false,
      },
    });
    await prisma.notification.create({
      data: {
        accountId: userA.id,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Thông báo IN_APP 2',
        read: false,
      },
    });
    const emailRow = await prisma.notification.create({
      data: {
        accountId: userA.id,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Dòng outbox EMAIL',
        read: false,
      },
    });
    // Dòng của userB để kiểm tra read-all không ảnh hưởng
    await prisma.notification.create({
      data: {
        accountId: userB.id,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Thông báo của B',
        read: false,
      },
    });

    // unread-count chỉ tính IN_APP chưa đọc của userA (không tính EMAIL, không tính userB)
    expect(await controller.unreadCount(userA)).toEqual({ count: 2 });

    // Đánh dấu dòng EMAIL -> 404
    await expect(controller.markAsRead(userA, emailRow.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    // Đánh dấu một dòng IN_APP lần 1 và lần 2 (idempotent)
    const marked1 = await controller.markAsRead(userA, inApp1.id);
    expect(marked1.read).toBe(true);
    const marked2 = await controller.markAsRead(userA, inApp1.id);
    expect(marked2.read).toBe(true);
    expect(marked2.id).toBe(inApp1.id);

    expect(await controller.unreadCount(userA)).toEqual({ count: 1 });

    // Đánh dấu tất cả còn lại
    expect(await controller.markAllAsRead(userA)).toEqual({ updated: 1 });
    expect(await controller.unreadCount(userA)).toEqual({ count: 0 });
    expect(await controller.markAllAsRead(userA)).toEqual({ updated: 0 });

    // User B vẫn còn 1 thông báo chưa đọc và dòng EMAIL của user A vẫn chưa bị đổi read
    expect(await controller.unreadCount(userB)).toEqual({ count: 1 });
    const emailRowAfter = await prisma.notification.findUniqueOrThrow({ where: { id: emailRow.id } });
    expect(emailRowAfter.read).toBe(false);
  });

  it('BR-13: che tên lịch giỗ có hồ sơ nguồn REMOVED ở list và markAsRead mà không sửa DB; không có EVENT thì không truy vấn bảng Event', async () => {
    const clan = await prisma.clan.create({
      data: {
        clanCode: `CLAN-MASK-${runSuffix}`,
        name: `Dòng họ Che Tên ${runSuffix}`,
      },
    });
    const removedProfile = await prisma.memberProfile.create({
      data: {
        clanId: clan.id,
        fullName: 'Cụ Nguyễn Văn Bí Mật',
        gender: Gender.MALE,
        status: MemberStatus.REMOVED,
      },
    });
    const deceasedProfile = await prisma.memberProfile.create({
      data: {
        clanId: clan.id,
        fullName: 'Cụ Trần Văn Còn Hiển Thị',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
      },
    });
    const removedMemorial = await prisma.event.create({
      data: {
        clanId: clan.id,
        title: 'Ngày giỗ Cụ Nguyễn Văn Bí Mật',
        calendar: CalendarType.SOLAR,
        originalDate: '2020-12-30',
        solarDate: new Date('2026-12-30T00:00:00.000Z'),
        recurringYearly: true,
        sourceProfileId: removedProfile.id,
      },
    });
    const visibleMemorial = await prisma.event.create({
      data: {
        clanId: clan.id,
        title: 'Ngày giỗ Cụ Trần Văn Còn Hiển Thị',
        calendar: CalendarType.SOLAR,
        originalDate: '2020-12-31',
        solarDate: new Date('2026-12-31T00:00:00.000Z'),
        recurringYearly: true,
        sourceProfileId: deceasedProfile.id,
      },
    });

    try {
      // 1. Trang không có dòng EVENT -> không phát sinh truy vấn thêm trên bảng Event
      await prisma.notification.create({
        data: {
          accountId: userB.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Thông báo thường không liên quan sự kiện',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId: randomUUID(),
        },
      });
      const eventFindManySpy = jest.spyOn(prisma.event, 'findMany');
      try {
        const listNonEvent = await controller.list(userB, { limit: 20 });
        expect(listNonEvent.items).toHaveLength(1);
        expect(eventFindManySpy).not.toHaveBeenCalled();
      } finally {
        eventFindManySpy.mockRestore();
      }

      // 2. Trang có dòng EVENT của hồ sơ REMOVED -> trả nội dung che tên, không sửa DB
      const rawRemovedContent =
        'Còn 7 ngày: "Ngày giỗ Cụ Nguyễn Văn Bí Mật" vào ngày 30/12/2026 (22/11 Âm lịch).';
      const rawVisibleContent =
        'Còn 7 ngày: "Ngày giỗ Cụ Trần Văn Còn Hiển Thị" vào ngày 31/12/2026 (23/11 Âm lịch).';

      const removedNotif = await prisma.notification.create({
        data: {
          accountId: userA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          content: rawRemovedContent,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: removedMemorial.id,
        },
      });
      const visibleNotif = await prisma.notification.create({
        data: {
          accountId: userA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          content: rawVisibleContent,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: visibleMemorial.id,
        },
      });

      const listRes = await controller.list(userA, { limit: 20 });
      const removedItem = listRes.items.find((i) => i.id === removedNotif.id)!;
      const visibleItem = listRes.items.find((i) => i.id === visibleNotif.id)!;

      expect(removedItem.content).toBe(MASKED_MEMORIAL_NOTIFICATION_CONTENT);
      expect(removedItem.content).not.toContain('Nguyễn Văn Bí Mật');
      expect(visibleItem.content).toBe(rawVisibleContent);

      // PATCH /:id/read (lần đầu và gọi lại idempotent) đều che tên
      const read1 = await controller.markAsRead(userA, removedNotif.id);
      expect(read1.read).toBe(true);
      expect(read1.content).toBe(MASKED_MEMORIAL_NOTIFICATION_CONTENT);
      expect(read1.content).not.toContain('Nguyễn Văn Bí Mật');

      const read2 = await controller.markAsRead(userA, removedNotif.id);
      expect(read2.read).toBe(true);
      expect(read2.content).toBe(MASKED_MEMORIAL_NOTIFICATION_CONTENT);

      // Nội dung gốc trong DB không bị sửa
      const dbRow = await prisma.notification.findUniqueOrThrow({ where: { id: removedNotif.id } });
      expect(dbRow.content).toBe(rawRemovedContent);
    } finally {
      await prisma.notification.deleteMany({
        where: { accountId: { in: createdAccountIds } },
      });
      await prisma.event.deleteMany({ where: { clanId: clan.id } });
      await prisma.memberProfile.deleteMany({ where: { clanId: clan.id } });
      await prisma.clan.delete({ where: { id: clan.id } });
    }
  });
});
