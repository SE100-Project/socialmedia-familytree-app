import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberStatus,
  NotificationChannel,
  RoleType,
} from '@prisma/client';
import { AppModule } from '../app.module';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { EVENT_SCHEDULE_PROVIDER, EventScheduleProvider } from '../events/event-schedule.contract';
import { EventService } from '../events/event.service';
import { EventsModule } from '../events/events.module';
import {
  addDaysToDateKey,
  convertLunarToSolar,
  solarKeyToLunar,
} from '../events/lunar-calendar';
import { getTodayVietnamDateKey } from '../genealogy/genealogy.helpers';
import { EmailOutboxService } from '../notifications/email-outbox.service';
import {
  MailTransport,
  SendPlainTextMailInput,
  SendPlainTextMailOptions,
} from '../notifications/mail.transport';
import { NotificationController } from '../notifications/notification.controller';
import { NotificationService } from '../notifications/notification.service';
import {
  MASKED_MEMORIAL_NOTIFICATION_CONTENT,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { acquireEmailOutboxTestLock } from '../prisma/testing/email-outbox-lock';
import { EventReminderService, resolveEventRecipients } from './event-reminder.service';
import { EventRemindersModule } from './event-reminders.module';

describe('EventReminderService PostgreSQL Integration Test (UC-25, UC-26, UC-27)', () => {
  jest.setTimeout(30_000);
  let releaseOutboxLock: (() => Promise<void>) | null = null;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let reminderService: EventReminderService;
  let emailOutbox: EmailOutboxService;
  let notificationController: NotificationController;
  let eventService: EventService;
  let scheduleProvider: EventScheduleProvider;

  const mockMailTransport = {
    isConfigured: jest.fn(() => true),
    send: jest.fn<Promise<void>, [SendPlainTextMailInput, SendPlainTextMailOptions?]>(),
    discardTransporter: jest.fn(),
    onModuleDestroy: jest.fn(),
  };

  let clanId: string;
  let otherClanId: string;
  let branchAId: string;
  let branchBId: string;

  let clanHead: AuthUser;
  let memberBranchA: AuthUser;
  let memberBranchB: AuthUser;
  let branchHeadAInBranchB: AuthUser;
  let expiredBranchHeadAInBranchB: AuthUser;
  let linkOnlyMemberBranchA: AuthUser;
  let lockedMemberBranchA: AuthUser;
  let unlinkedAccount: AuthUser;
  let deceasedProfileAccount: AuthUser;
  let otherClanMember: AuthUser;

  const createdAccountIds: string[] = [];
  const createdClanIds: string[] = [];
  const createdEventIds: string[] = [];
  let seq = 1;
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  async function createAccount(opts: {
    tag: string;
    status?: AccountStatus;
    email?: string | null;
  }): Promise<AuthUser> {
    const idx = String(seq++).padStart(2, '0');
    const acc = await prisma.account.create({
      data: {
        accountCode: `E${opts.tag}${idx}${runSuffix}`.slice(0, 14).toUpperCase(),
        phone: `094${idx}${runSuffix.slice(0, 5)}`,
        email:
          opts.email === undefined
            ? `evrem_${opts.tag}_${idx}_${runSuffix}@example.com`
            : opts.email,
        passwordHash: 'hashed',
        status: opts.status ?? AccountStatus.ACTIVE,
      },
    });
    createdAccountIds.push(acc.id);
    return {
      id: acc.id,
      accountCode: acc.accountCode,
      phone: acc.phone,
      email: acc.email,
      status: acc.status,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
  }

  async function createLinkedProfile(opts: {
    user: AuthUser;
    targetClanId: string;
    branchId: string | null;
    fullName: string;
    status?: MemberStatus;
    linkMode?: 'BOTH' | 'DIRECT_ONLY' | 'LINK_ONLY';
  }): Promise<string> {
    const linkMode = opts.linkMode ?? 'BOTH';
    const profile = await prisma.memberProfile.create({
      data: {
        clanId: opts.targetClanId,
        branchId: opts.branchId,
        accountId: linkMode === 'LINK_ONLY' ? null : opts.user.id,
        fullName: opts.fullName,
        gender: Gender.MALE,
        generation: 3,
        status: opts.status ?? MemberStatus.ALIVE,
      },
    });
    if (linkMode === 'BOTH' || linkMode === 'LINK_ONLY') {
      await prisma.accountProfileLink.create({
        data: {
          accountId: opts.user.id,
          clanId: opts.targetClanId,
          profileId: profile.id,
        },
      });
    }
    opts.user.profileId = profile.id;
    opts.user.clanId = opts.targetClanId;
    opts.user.profileLinks = [{ clanId: opts.targetClanId, profileId: profile.id }];
    return profile.id;
  }

  async function createRawEvent(data: {
    targetClanId?: string;
    branchId?: string | null;
    title: string;
    description?: string | null;
    location?: string | null;
    calendar?: CalendarType;
    originalDate: string;
    solarDate: string;
    recurringYearly?: boolean;
    sourceProfileId?: string | null;
    cancelled?: boolean;
  }) {
    const ev = await prisma.event.create({
      data: {
        clanId: data.targetClanId ?? clanId,
        branchId: data.branchId ?? null,
        title: data.title,
        description: data.description ?? null,
        location: data.location ?? null,
        calendar: data.calendar ?? CalendarType.SOLAR,
        originalDate: data.originalDate,
        solarDate: new Date(`${data.solarDate}T00:00:00.000Z`),
        recurringYearly: data.recurringYearly ?? false,
        sourceProfileId: data.sourceProfileId ?? null,
        cancelled: data.cancelled ?? false,
      },
    });
    createdEventIds.push(ev.id);
    return ev;
  }

  async function cleanupEventsAndNotifications() {
    await prisma.notification.deleteMany({
      where: { accountId: { in: createdAccountIds } },
    });
    if (createdEventIds.length > 0) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.auditLog.deleteMany({
          where: {
            OR: [
              { entityId: { in: createdEventIds } },
              { actorId: { in: createdAccountIds } },
            ],
          },
        });
      });
      await prisma.event.deleteMany({
        where: { id: { in: createdEventIds } },
      });
      createdEventIds.length = 0;
    }
  }

  beforeAll(async () => {
    releaseOutboxLock = await acquireEmailOutboxTestLock();
    try {
      moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            load: [
              () => ({
                NODE_ENV: 'test',
                JWT_ACCESS_SECRET: 'test-event-reminder-secret-123456',
                WEB_ORIGIN: 'http://localhost:5173',
                EMAIL_OUTBOX_INTERVAL_SECONDS: '0',
                EVENT_REMINDER_INTERVAL_MINUTES: '0',
              }),
            ],
          }),
          PrismaModule,
          AuditModule,
          AuthModule,
          NotificationsModule,
          EventsModule,
          EventRemindersModule,
        ],
      })
        .overrideProvider(MailTransport)
        .useValue(mockMailTransport)
        .compile();

      await moduleRef.init();

      prisma = moduleRef.get(PrismaService);
      reminderService = moduleRef.get(EventReminderService);
      emailOutbox = moduleRef.get(EmailOutboxService);
      notificationController = moduleRef.get(NotificationController);
      eventService = moduleRef.get(EventService);
      scheduleProvider = moduleRef.get<EventScheduleProvider>(EVENT_SCHEDULE_PROVIDER);

      const clan = await prisma.clan.create({
        data: { clanCode: `CLAN-ER-${runSuffix}`, name: `Dòng họ Nhắc Sự Kiện ${runSuffix}` },
      });
      const otherClan = await prisma.clan.create({
        data: { clanCode: `CLAN-OT-${runSuffix}`, name: `Dòng họ Khác ${runSuffix}` },
      });
      clanId = clan.id;
      otherClanId = otherClan.id;
      createdClanIds.push(clanId, otherClanId);

      const [bA, bB] = await Promise.all([
        prisma.branch.create({ data: { clanId, name: 'Chi A' } }),
        prisma.branch.create({ data: { clanId, name: 'Chi B' } }),
      ]);
      branchAId = bA.id;
      branchBId = bB.id;

      clanHead = await createAccount({ tag: 'CH' });
      memberBranchA = await createAccount({ tag: 'MA' });
      memberBranchB = await createAccount({ tag: 'MB' });
      branchHeadAInBranchB = await createAccount({ tag: 'HA' });
      expiredBranchHeadAInBranchB = await createAccount({ tag: 'EX' });
      linkOnlyMemberBranchA = await createAccount({ tag: 'LO' });
      lockedMemberBranchA = await createAccount({ tag: 'LK', status: AccountStatus.LOCKED });
      unlinkedAccount = await createAccount({ tag: 'UL' });
      deceasedProfileAccount = await createAccount({ tag: 'DC' });
      otherClanMember = await createAccount({ tag: 'OC' });

      await createLinkedProfile({
        user: clanHead,
        targetClanId: clanId,
        branchId: null,
        fullName: 'Trưởng Họ',
      });
      await createLinkedProfile({
        user: memberBranchA,
        targetClanId: clanId,
        branchId: branchAId,
        fullName: 'Thành Viên Chi A',
      });
      await createLinkedProfile({
        user: memberBranchB,
        targetClanId: clanId,
        branchId: branchBId,
        fullName: 'Thành Viên Chi B',
      });
      await createLinkedProfile({
        user: branchHeadAInBranchB,
        targetClanId: clanId,
        branchId: branchBId,
        fullName: 'Trưởng Chi A Hồ Sơ Ở Chi B',
      });
      await createLinkedProfile({
        user: expiredBranchHeadAInBranchB,
        targetClanId: clanId,
        branchId: branchBId,
        fullName: 'Trưởng Chi A Đã Hết Hạn',
      });
      await createLinkedProfile({
        user: linkOnlyMemberBranchA,
        targetClanId: clanId,
        branchId: branchAId,
        fullName: 'Thành Viên Chỉ Có AccountProfileLink',
        linkMode: 'LINK_ONLY',
      });
      await createLinkedProfile({
        user: lockedMemberBranchA,
        targetClanId: clanId,
        branchId: branchAId,
        fullName: 'Thành Viên Tài Khoản Bị Khóa',
      });
      await createLinkedProfile({
        user: deceasedProfileAccount,
        targetClanId: clanId,
        branchId: branchAId,
        fullName: 'Hồ Sơ Đã Qua Đời',
        status: MemberStatus.DECEASED,
      });
      await createLinkedProfile({
        user: otherClanMember,
        targetClanId: otherClanId,
        branchId: null,
        fullName: 'Thành Viên Họ Khác',
      });

      await prisma.roleAssignment.createMany({
        data: [
          {
            accountId: clanHead.id,
            clanId,
            branchId: null,
            type: RoleType.CLAN_HEAD,
            validTo: null,
          },
          {
            accountId: branchHeadAInBranchB.id,
            clanId,
            branchId: branchAId,
            type: RoleType.BRANCH_HEAD,
            validTo: new Date('2035-01-01T00:00:00.000Z'),
          },
          {
            accountId: expiredBranchHeadAInBranchB.id,
            clanId,
            branchId: branchAId,
            type: RoleType.BRANCH_HEAD,
            validTo: new Date('2025-01-01T00:00:00.000Z'),
          },
        ],
      });
      clanHead.roles = [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }];
      branchHeadAInBranchB.roles = [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchAId }];
    } catch (err) {
      await releaseOutboxLock();
      releaseOutboxLock = null;
      throw err;
    }
  }, 120_000);

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMailTransport.isConfigured.mockReturnValue(true);
    mockMailTransport.send.mockResolvedValue(undefined);
    await cleanupEventsAndNotifications();
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await cleanupEventsAndNotifications();
        if (createdClanIds.length > 0) {
          await prisma.event.deleteMany({ where: { clanId: { in: createdClanIds } } });
          await prisma.roleAssignment.deleteMany({ where: { clanId: { in: createdClanIds } } });
          await prisma.accountProfileLink.deleteMany({ where: { clanId: { in: createdClanIds } } });
          await prisma.memberProfile.deleteMany({ where: { clanId: { in: createdClanIds } } });
          await prisma.branch.deleteMany({ where: { clanId: { in: createdClanIds } } });
          await prisma.clan.deleteMany({ where: { id: { in: createdClanIds } } });
        }
        if (createdAccountIds.length > 0) {
          await prisma.account.deleteMany({ where: { id: { in: createdAccountIds } } });
        }
      }
      if (moduleRef) {
        await moduleRef.close();
      }
    } finally {
      await releaseOutboxLock?.();
      releaseOutboxLock = null;
    }
  });

  describe('resolveEventRecipients — phạm vi người nhận', () => {
    it('toàn họ và trong chi: lọc chính xác tất cả điều kiện hồ sơ, vai trò, validTo, AccountProfileLink và họ khác', async () => {
      const checkNow = new Date('2026-12-23T08:00:00+07:00');

      // Toàn họ (branchId = null)
      const clanWide = await resolveEventRecipients(
        prisma,
        { clanId, branchId: null },
        undefined,
        checkNow,
      );
      expect(clanWide.sort()).toEqual(
        [
          clanHead.id,
          memberBranchA.id,
          memberBranchB.id,
          branchHeadAInBranchB.id,
          expiredBranchHeadAInBranchB.id,
          linkOnlyMemberBranchA.id,
        ].sort(),
      );
      expect(clanWide).not.toContain(lockedMemberBranchA.id);
      expect(clanWide).not.toContain(unlinkedAccount.id);
      expect(clanWide).not.toContain(deceasedProfileAccount.id);
      expect(clanWide).not.toContain(otherClanMember.id);

      // Trong chi A: thành viên chi A (gồm chỉ liên kết qua AccountProfileLink) + Trưởng chi A (dù hồ sơ ở chi B) + Trưởng họ
      // Loại: thành viên chi B, Trưởng chi A đã hết hạn, khóa, chưa liên kết, DECEASED, họ khác
      const branchAOnly = await resolveEventRecipients(
        prisma,
        { clanId, branchId: branchAId },
        undefined,
        checkNow,
      );
      expect(branchAOnly.sort()).toEqual(
        [
          clanHead.id,
          memberBranchA.id,
          branchHeadAInBranchB.id,
          linkOnlyMemberBranchA.id,
        ].sort(),
      );
      expect(branchAOnly).not.toContain(memberBranchB.id);
      expect(branchAOnly).not.toContain(expiredBranchHeadAInBranchB.id);
      expect(branchAOnly).not.toContain(lockedMemberBranchA.id);
      expect(branchAOnly).not.toContain(unlinkedAccount.id);
      expect(branchAOnly).not.toContain(deceasedProfileAccount.id);
      expect(branchAOnly).not.toContain(otherClanMember.id);

      // Tài khoản có cả MemberProfile.accountId (chi B) và AccountProfileLink (chi A) -> ưu tiên MemberProfile.accountId giống JwtAuthGuard
      const dualAcc = await createAccount({ tag: 'DL' });
      const directProfileInB = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchBId,
          accountId: dualAcc.id,
          fullName: 'Hồ Sơ Trực Tiếp Ở Chi B',
          gender: Gender.MALE,
          status: MemberStatus.ALIVE,
        },
      });
      const linkedProfileInA = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          accountId: null,
          fullName: 'Hồ Sơ Link Ở Chi A',
          gender: Gender.MALE,
          status: MemberStatus.ALIVE,
        },
      });
      await prisma.accountProfileLink.create({
        data: { accountId: dualAcc.id, clanId, profileId: linkedProfileInA.id },
      });

      try {
        const branchARes = await resolveEventRecipients(
          prisma,
          { clanId, branchId: branchAId },
          [dualAcc.id],
          checkNow,
        );
        expect(branchARes).toEqual([]);

        const branchBRes = await resolveEventRecipients(
          prisma,
          { clanId, branchId: branchBId },
          [dualAcc.id],
          checkNow,
        );
        expect(branchBRes).toEqual([dualAcc.id]);
      } finally {
        await prisma.accountProfileLink.deleteMany({ where: { accountId: dualAcc.id } });
        await prisma.memberProfile.deleteMany({
          where: { id: { in: [directProfileInB.id, linkedProfileInA.id] } },
        });
      }
    });

    it('ADR-0002 đa dòng họ: tài khoản có MemberProfile.accountId ở họ A và AccountProfileLink ở họ B nhận nhắc đúng phạm vi từng họ/chi và trạng thái hồ sơ', async () => {
      const otherBranch1 = await prisma.branch.create({
        data: { clanId: otherClanId, name: `Chi B1 ${runSuffix}` },
      });
      const otherBranch2 = await prisma.branch.create({
        data: { clanId: otherClanId, name: `Chi B2 ${runSuffix}` },
      });
      const multiClanAcc = await createAccount({ tag: 'MC' });
      const profileInClanA = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          accountId: multiClanAcc.id,
          fullName: 'Thành Viên Đa Họ (Họ A)',
          gender: Gender.MALE,
          status: MemberStatus.ALIVE,
        },
      });
      const profileInClanB = await prisma.memberProfile.create({
        data: {
          clanId: otherClanId,
          branchId: otherBranch1.id,
          accountId: null,
          fullName: 'Thành Viên Đa Họ (Họ B)',
          gender: Gender.MALE,
          status: MemberStatus.ALIVE,
        },
      });
      await prisma.accountProfileLink.create({
        data: {
          accountId: multiClanAcc.id,
          clanId: otherClanId,
          profileId: profileInClanB.id,
        },
      });

      const evClanA = await createRawEvent({
        targetClanId: clanId,
        branchId: null,
        title: 'Sự kiện toàn họ A',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const evClanB = await createRawEvent({
        targetClanId: otherClanId,
        branchId: null,
        title: 'Sự kiện toàn họ B',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const evBranchB1 = await createRawEvent({
        targetClanId: otherClanId,
        branchId: otherBranch1.id,
        title: 'Sự kiện Chi B1 thuộc họ B',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const evBranchB2 = await createRawEvent({
        targetClanId: otherClanId,
        branchId: otherBranch2.id,
        title: 'Sự kiện Chi B2 thuộc họ B',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });

      try {
        const now = new Date('2026-12-23T08:00:00+07:00');
        await reminderService.runOnce(now, [clanId, otherClanId]);

        // Nhận nhắc toàn họ ở cả họ A và họ B
        expect(
          await prisma.notification.count({
            where: {
              refId: evClanA.id,
              accountId: multiClanAcc.id,
              channel: NotificationChannel.IN_APP,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.notification.count({
            where: {
              refId: evClanB.id,
              accountId: multiClanAcc.id,
              channel: NotificationChannel.IN_APP,
            },
          }),
        ).toBe(1);

        // Sự kiện của chi thuộc B chỉ gửi khi hồ sơ ở B thuộc chi đó (không dùng chi của hồ sơ ở A)
        expect(
          await prisma.notification.count({
            where: {
              refId: evBranchB1.id,
              accountId: multiClanAcc.id,
              channel: NotificationChannel.IN_APP,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.notification.count({
            where: {
              refId: evBranchB2.id,
              accountId: multiClanAcc.id,
              channel: NotificationChannel.IN_APP,
            },
          }),
        ).toBe(0);

        // Khi hồ sơ ở B là DECEASED -> không nhận của B nhưng vẫn nhận của A
        await prisma.memberProfile.update({
          where: { id: profileInClanB.id },
          data: { status: MemberStatus.DECEASED },
        });
        expect(
          await resolveEventRecipients(
            prisma,
            { clanId: otherClanId, branchId: null },
            [multiClanAcc.id],
            now,
          ),
        ).toEqual([]);
        expect(
          await resolveEventRecipients(
            prisma,
            { clanId, branchId: null },
            [multiClanAcc.id],
            now,
          ),
        ).toEqual([multiClanAcc.id]);
      } finally {
        await prisma.notification.deleteMany({ where: { accountId: multiClanAcc.id } });
        await prisma.event.deleteMany({
          where: { id: { in: [evClanA.id, evClanB.id, evBranchB1.id, evBranchB2.id] } },
        });
        await prisma.accountProfileLink.deleteMany({ where: { accountId: multiClanAcc.id } });
        await prisma.memberProfile.deleteMany({
          where: { id: { in: [profileInClanA.id, profileInClanB.id] } },
        });
        await prisma.branch.deleteMany({
          where: { id: { in: [otherBranch1.id, otherBranch2.id] } },
        });
      }
    });
  });

  describe('Mốc nhắc T-7 / T-1, giới hạn 07:00 VN và ranh giới ngày VN/UTC', () => {
    it('nhắc đúng mốc 7 và 1 ngày, không nhắc 6 và 2 ngày, trước 07:00 không nhắc, đúng ranh giới 23:30 và 00:30 giờ VN', async () => {
      // Ngày mốc: 2026-12-23
      const evT7 = await createRawEvent({
        title: 'Họp tổng kết năm',
        description: 'Mô tả bí mật không được đưa vào thông báo',
        location: 'Nhà thờ họ',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const evT6 = await createRawEvent({
        title: 'Sự kiện 6 ngày',
        originalDate: '2026-12-29',
        solarDate: '2026-12-29',
      });
      const evT2 = await createRawEvent({
        title: 'Sự kiện 2 ngày',
        originalDate: '2026-12-25',
        solarDate: '2026-12-25',
      });
      const evT1 = await createRawEvent({
        title: 'Lễ dâng hương',
        location: null,
        originalDate: '2026-12-24',
        solarDate: '2026-12-24',
      });
      const evNextDayT7 = await createRawEvent({
        title: 'Tất niên dòng họ',
        originalDate: '2026-12-31',
        solarDate: '2026-12-31',
      });

      // 1. Trước 07:00 giờ VN (06:59 VN = 23:59 UTC hôm trước) -> bỏ qua bước tạo nhắc
      const before7 = await reminderService.runOnce(
        new Date('2026-12-22T23:59:00.000Z'),
        [clanId],
      );
      expect(before7.vnDateKey).toBe('2026-12-23');
      expect(before7.skippedBeforeStartHour).toBe(true);
      expect(before7.remindersCreated).toBe(0);

      // 2. 23:30 giờ VN ngày 2026-12-23 (16:30 UTC cùng ngày) -> nhắc T7 (30/12) và T1 (24/12), không nhắc 6/2 ngày hay 31/12
      const at2330Vn = await reminderService.runOnce(
        new Date('2026-12-23T16:30:00.000Z'),
        [clanId],
      );
      expect(at2330Vn.vnDateKey).toBe('2026-12-23');
      expect(at2330Vn.skippedBeforeStartHour).toBe(false);

      const notifsT7 = await prisma.notification.findMany({
        where: { refId: evT7.id, channel: NotificationChannel.IN_APP },
      });
      expect(notifsT7).toHaveLength(6);
      expect(notifsT7[0].type).toBe(NOTIFICATION_TYPES.EVENT_REMINDER);
      expect(notifsT7[0].content).toBe(
        `Còn 7 ngày: "Họp tổng kết năm" vào ngày 30/12/2026 (${solarKeyToLunar('2026-12-30').label}). Địa điểm: Nhà thờ họ.`,
      );
      expect(notifsT7[0].content).not.toContain('Mô tả bí mật');

      const notifsT1 = await prisma.notification.findMany({
        where: { refId: evT1.id, channel: NotificationChannel.IN_APP },
      });
      expect(notifsT1).toHaveLength(6);
      expect(notifsT1[0].content).toBe(
        `Ngày mai: "Lễ dâng hương" vào ngày 24/12/2026 (${solarKeyToLunar('2026-12-24').label}).`,
      );
      expect(notifsT1[0].content).not.toContain('Địa điểm');

      expect(
        await prisma.notification.count({
          where: { refId: { in: [evT6.id, evT2.id, evNextDayT7.id] } },
        }),
      ).toBe(0);

      // 3. 00:30 giờ VN ngày 2026-12-24 (17:30 UTC ngày 23/12) -> đã sang ngày VN mới nhưng trước 07:00 -> không nhắc
      const at0030Vn = await reminderService.runOnce(
        new Date('2026-12-23T17:30:00.000Z'),
        [clanId],
      );
      expect(at0030Vn.vnDateKey).toBe('2026-12-24');
      expect(at0030Vn.skippedBeforeStartHour).toBe(true);
      expect(await prisma.notification.count({ where: { refId: evNextDayT7.id } })).toBe(0);

      // 4. 07:00 giờ VN ngày 2026-12-24 (00:00 UTC) -> nhắc T7 cho sự kiện ngày 31/12
      const at0700Vn = await reminderService.runOnce(
        new Date('2026-12-24T00:00:00.000Z'),
        [clanId],
      );
      expect(at0700Vn.vnDateKey).toBe('2026-12-24');
      expect(at0700Vn.skippedBeforeStartHour).toBe(false);
      expect(
        await prisma.notification.count({
          where: { refId: evNextDayT7.id, channel: NotificationChannel.IN_APP },
        }),
      ).toBe(6);
    });
  });

  describe('Sự kiện lặp âm lịch, dương lịch 29/02 & solarDate cũ', () => {
    it('nhắc đúng kỳ mới cho sự kiện lặp âm lịch và dương lịch 29/02 dù Event.solarDate lưu năm cũ, không báo đổi ngày nhầm', async () => {
      // 1. Sự kiện lặp âm lịch 15/08 với solarDate lưu năm cũ 2024
      const lunarTarget2027 = convertLunarToSolar(15, 8, 2027, false)!;
      const lunarEv = await createRawEvent({
        branchId: branchAId,
        title: 'Tết Trung Thu Chi A',
        calendar: CalendarType.LUNAR,
        originalDate: '2020-08-15',
        solarDate: '2024-09-17', // Cũ từ năm 2024
        recurringYearly: true,
      });

      const lunarT7Day = addDaysToDateKey(lunarTarget2027, -7);
      const resLunar = await reminderService.runOnce(
        new Date(`${lunarT7Day}T08:00:00+07:00`),
        [clanId],
      );
      expect(resLunar.reconciledRescheduled).toBe(0);

      const lunarInApp = await prisma.notification.findMany({
        where: { refId: lunarEv.id, channel: NotificationChannel.IN_APP },
      });
      expect(lunarInApp).toHaveLength(4); // Chỉ phạm vi Chi A
      expect(lunarInApp[0].type).toBe(NOTIFICATION_TYPES.EVENT_REMINDER);
      expect(lunarInApp[0].content).toContain('15/08 Âm lịch');

      // Chạy đối chiếu lại ngay sau đó -> sự kiện vẫn diễn ra đúng ngày đã báo -> không tạo EVENT_RESCHEDULED
      const reconLunar = await reminderService.reconcileEvents(
        new Date(`${lunarT7Day}T09:00:00+07:00`),
        [lunarEv.id],
      );
      expect(reconLunar.rescheduledNotificationsCreated).toBe(0);

      // 2. Sự kiện lặp dương lịch 29/02 với solarDate cũ 2024-02-29
      const feb29Ev = await createRawEvent({
        branchId: branchAId,
        title: 'Họp mặt ngày nhuận',
        calendar: CalendarType.SOLAR,
        originalDate: '2024-02-29',
        solarDate: '2024-02-29',
        recurringYearly: true,
      });

      // Năm không nhuận 2027 -> chiếu về 28/02/2027 -> nhắc T7 vào 21/02/2027
      await reminderService.runOnce(new Date('2027-02-21T08:00:00+07:00'), [clanId]);
      const feb2027 = await prisma.notification.findMany({
        where: {
          refId: feb29Ev.id,
          channel: NotificationChannel.IN_APP,
          accountId: memberBranchA.id,
        },
      });
      expect(feb2027).toHaveLength(1);
      expect(feb2027[0].content).toContain('28/02/2027');

      // Năm nhuận 2028 -> chiếu đúng 29/02/2028 -> nhắc T1 vào 28/02/2028
      await reminderService.runOnce(new Date('2028-02-28T08:00:00+07:00'), [clanId]);
      const feb2028 = await prisma.notification.findMany({
        where: {
          refId: feb29Ev.id,
          channel: NotificationChannel.IN_APP,
          accountId: memberBranchA.id,
        },
      });
      expect(feb2028).toHaveLength(2);
      expect(feb2028.some((n) => n.content.includes('Ngày mai:') && n.content.includes('29/02/2028'))).toBe(
        true,
      );
    });
  });

  describe('Chống trùng lặp khi chạy liên tiếp và song song', () => {
    it('runOnce hai lần song song rồi chạy thêm lần nữa -> mỗi tài khoản chỉ có 1 IN_APP và 1 EMAIL', async () => {
      const ev = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện kiểm tra đồng thời',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const now = new Date('2026-12-23T08:30:00+07:00');

      await Promise.all([
        reminderService.runOnce(now, [clanId]),
        reminderService.runOnce(now, [clanId]),
      ]);
      const third = await reminderService.runOnce(now, [clanId]);
      expect(third.remindersCreated).toBe(0);

      const inAppCount = await prisma.notification.count({
        where: { refId: ev.id, channel: NotificationChannel.IN_APP },
      });
      const emailCount = await prisma.notification.count({
        where: { refId: ev.id, channel: NotificationChannel.EMAIL },
      });
      expect(inAppCount).toBe(4);
      expect(emailCount).toBe(4);
    });
  });

  describe('Hủy sự kiện: trước nhắc, giữa nhắc và gửi email, và đồng thời bus + quét định kỳ', () => {
    it('hủy trước khi nhắc -> không tạo thông báo; hủy giữa nhắc và gửi email -> bỏ qua email nhắc và gửi email hủy không chứa lý do', async () => {
      const preCancelled = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện đã hủy từ đầu',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
        cancelled: true,
      });
      const activeEv = await createRawEvent({
        branchId: branchAId,
        title: 'Hội nghị chi A',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });

      const now = new Date('2026-12-23T09:00:00+07:00');
      await reminderService.runOnce(now, [clanId]);

      expect(await prisma.notification.count({ where: { refId: preCancelled.id } })).toBe(0);
      expect(
        await prisma.notification.count({
          where: { refId: activeEv.id, type: NOTIFICATION_TYPES.EVENT_REMINDER },
        }),
      ).toBe(8); // 4 IN_APP + 4 EMAIL

      // Hủy sự kiện trực tiếp trong DB giữa lúc nhắc và lúc gửi email
      await prisma.event.update({
        where: { id: activeEv.id },
        data: { cancelled: true },
      });

      // Chạy outbox trước -> toàn bộ email EVENT_REMINDER đang chờ bị bỏ qua SKIPPED_EVENT_CHANGED
      const batch1 = await emailOutbox.processBatch(new Date('2026-12-23T09:01:00+07:00'));
      expect(batch1.skipped).toBe(4);
      expect(batch1.sent).toBe(0);
      expect(mockMailTransport.send).not.toHaveBeenCalled();

      const skippedEmails = await prisma.notification.findMany({
        where: {
          refId: activeEv.id,
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          channel: NotificationChannel.EMAIL,
        },
      });
      expect(skippedEmails.every((r) => r.lastError === 'SKIPPED_EVENT_CHANGED')).toBe(true);

      // Đối chiếu -> tạo EVENT_CANCELLED và gửi email hủy thành công
      const recon = await reminderService.reconcileEvents(
        new Date('2026-12-23T09:05:00+07:00'),
        [activeEv.id],
      );
      expect(recon.cancelledNotificationsCreated).toBe(8);

      const batch2 = await emailOutbox.processBatch(new Date('2026-12-23T09:06:00+07:00'));
      expect(batch2.sent).toBe(4);
      expect(mockMailTransport.send).toHaveBeenCalledTimes(4);
      expect(mockMailTransport.send.mock.calls[0][0].subject).toBe(
        '[Gia phả] Thông báo hủy sự kiện',
      );
      expect(mockMailTransport.send.mock.calls[0][0].text).toContain(
        'Sự kiện "Hội nghị chi A" ngày 30/12/2026 đã bị hủy.',
      );
    });

    it('hủy qua EventService (bus) đồng thời với quét định kỳ -> báo hủy đúng một lần và không chứa lý do hủy', async () => {
      // Dùng ngày tương đối theo hôm nay thực tế để handler trên EVENT_DOMAIN_EVENT_BUS (dùng new Date()) luôn khớp
      const realTodayVn = getTodayVietnamDateKey(new Date());
      const targetDate = addDaysToDateKey(realTodayVn, 7);
      const nowAt8Am = new Date(`${realTodayVn}T08:00:00+07:00`);

      const ev = await createRawEvent({
        branchId: branchAId,
        title: 'Lễ kỷ niệm Chi A',
        originalDate: targetDate,
        solarDate: targetDate,
      });

      await reminderService.runOnce(nowAt8Am, [clanId]);
      expect(
        await prisma.notification.count({
          where: {
            refId: ev.id,
            type: NOTIFICATION_TYPES.EVENT_REMINDER,
            channel: NotificationChannel.IN_APP,
          },
        }),
      ).toBe(4);

      const secretCancelReason = 'Lý do nội bộ tuyệt mật không được tiết lộ';
      // Hủy qua EventService (sẽ phát EVENT_CANCELLED lên bus) đồng thời gọi reconcileEvents song song
      const [, reconRes] = await Promise.all([
        eventService.cancelEvent(clanHead, ev.id, { reason: secretCancelReason }),
        reminderService.reconcileEvents(nowAt8Am, [ev.id]),
      ]);
      // Chờ listener bất đồng bộ của bus hoàn tất rồi quét lại thêm lần nữa
      await new Promise((resolve) => setTimeout(resolve, 100));
      const reconAgain = await reminderService.reconcileEvents(nowAt8Am, [ev.id]);
      expect(reconAgain.cancelledNotificationsCreated).toBe(0);
      expect(reconRes.errors).toBe(0);

      const cancelledInApp = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          type: NOTIFICATION_TYPES.EVENT_CANCELLED,
          channel: NotificationChannel.IN_APP,
        },
      });
      const cancelledEmail = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          type: NOTIFICATION_TYPES.EVENT_CANCELLED,
          channel: NotificationChannel.EMAIL,
        },
      });
      expect(cancelledInApp).toHaveLength(4);
      expect(cancelledEmail).toHaveLength(4);
      expect(cancelledInApp[0].content).not.toContain(secretCancelReason);
    });
  });

  describe('Đổi ngày: A->B, A->B->A, đổi rồi hủy, và quét định kỳ khi bus không chạy', () => {
    it('xử lý đủ A->B, A->B->A, đổi sang ngày đã qua và đổi rồi hủy (kể cả khi bus không chạy)', async () => {
      const dateA = '2026-12-30';
      const dateB = '2027-01-05';
      const datePast = '2026-12-20';
      const now = new Date('2026-12-23T08:00:00+07:00');

      const ev = await createRawEvent({
        branchId: branchAId,
        title: 'Tiệc gặp mặt đầu năm',
        originalDate: dateA,
        solarDate: dateA,
      });

      // Nhắc mốc T7 ngày A
      await reminderService.runOnce(now, [clanId]);

      // Đổi A -> B trực tiếp trong DB (không qua bus) -> quét định kỳ vẫn báo
      await prisma.event.update({
        where: { id: ev.id },
        data: { originalDate: dateB, solarDate: new Date(`${dateB}T00:00:00.000Z`) },
      });
      const reconAB = await reminderService.runOnce(
        new Date('2026-12-23T08:10:00+07:00'),
        [clanId],
      );
      expect(reconAB.reconciledRescheduled).toBe(8); // 4 IN_APP + 4 EMAIL

      const afterAB = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(afterAB).toHaveLength(1);
      expect(afterAB[0].content).toBe(
        'Sự kiện "Tiệc gặp mặt đầu năm" đã chuyển từ ngày 30/12/2026 sang ngày 05/01/2027.',
      );

      // Chờ nhẹ > 5ms để createdAt khác nhau khi đổi B -> A
      await new Promise((resolve) => setTimeout(resolve, 10));
      await prisma.event.update({
        where: { id: ev.id },
        data: { originalDate: dateA, solarDate: new Date(`${dateA}T00:00:00.000Z`) },
      });
      const reconBA = await reminderService.reconcileEvents(
        new Date('2026-12-23T08:20:00+07:00'),
        [ev.id],
      );
      expect(reconBA.rescheduledNotificationsCreated).toBe(8);

      const afterBA = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(afterBA).toHaveLength(2);
      expect(afterBA[1].content).toBe(
        'Sự kiện "Tiệc gặp mặt đầu năm" đã chuyển từ ngày 05/01/2027 sang ngày 30/12/2026.',
      );

      // Đổi lại A -> B vào ngày VN hôm sau (2026-12-24) -> vẫn báo được nhờ ngày VN trong dedupeScope
      await new Promise((resolve) => setTimeout(resolve, 10));
      await prisma.event.update({
        where: { id: ev.id },
        data: { originalDate: dateB, solarDate: new Date(`${dateB}T00:00:00.000Z`) },
      });
      const reconABNextDay = await reminderService.reconcileEvents(
        new Date('2026-12-24T08:00:00+07:00'),
        [ev.id],
      );
      expect(reconABNextDay.rescheduledNotificationsCreated).toBe(8);

      // Đổi rồi hủy -> thông báo EVENT_CANCELLED ghi ngày đã báo gần nhất (dateB) và email đổi ngày trước đó bị SKIPPED_EVENT_CHANGED
      await new Promise((resolve) => setTimeout(resolve, 10));
      await prisma.event.update({
        where: { id: ev.id },
        data: { cancelled: true },
      });
      const reconCancel = await reminderService.reconcileEvents(
        new Date('2026-12-24T08:30:00+07:00'),
        [ev.id],
      );
      expect(reconCancel.cancelledNotificationsCreated).toBe(8);

      const cancelRow = await prisma.notification.findFirstOrThrow({
        where: {
          refId: ev.id,
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_CANCELLED,
        },
      });
      expect(cancelRow.content).toBe(
        'Sự kiện "Tiệc gặp mặt đầu năm" ngày 05/01/2027 đã bị hủy.',
      );

      // Chạy outbox -> chỉ gửi email EVENT_CANCELLED (4 người), bỏ qua toàn bộ email EVENT_REMINDER và EVENT_RESCHEDULED cũ
      const outboxRes = await emailOutbox.processBatch(new Date('2026-12-24T08:35:00+07:00'));
      expect(outboxRes.sent).toBe(4);
      expect(outboxRes.skipped).toBe(16); // 4 reminder + 4 A->B + 4 B->A + 4 A->B (hôm sau)

      // Kiểm tra thêm: đổi ngày sang ngày đã qua vẫn báo EVENT_RESCHEDULED
      const evToPast = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện dời về quá khứ',
        originalDate: dateA,
        solarDate: dateA,
      });
      await reminderService.runOnce(now, [clanId]);
      await prisma.event.update({
        where: { id: evToPast.id },
        data: { originalDate: datePast, solarDate: new Date(`${datePast}T00:00:00.000Z`) },
      });
      const reconPast = await reminderService.reconcileEvents(
        new Date('2026-12-23T09:00:00+07:00'),
        [evToPast.id],
      );
      expect(reconPast.rescheduledNotificationsCreated).toBe(8);
      const pastRow = await prisma.notification.findFirstOrThrow({
        where: {
          refId: evToPast.id,
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        },
      });
      expect(pastRow.content).toBe(
        'Sự kiện "Sự kiện dời về quá khứ" đã chuyển từ ngày 30/12/2026 sang ngày 20/12/2026.',
      );
    });

    it('lệch đồng hồ: EVENT_REMINDER có createdAt lớn hơn thời gian thực vài giây -> đổi ngày và đối chiếu sang ngày hôm sau chỉ tạo đúng 1 EVENT_RESCHEDULED', async () => {
      const dateA = '2026-12-30';
      const dateB = '2027-01-05';

      const ev = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện kiểm tra lệch đồng hồ',
        originalDate: dateA,
        solarDate: dateA,
      });

      // Giả lập dòng EVENT_REMINDER được tạo từ máy chủ có đồng hồ chạy nhanh hơn 10 giây
      const skewedCreatedAt = new Date(Date.now() + 10_000);
      await prisma.notification.create({
        data: {
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          content:
            'Còn 7 ngày: "Sự kiện kiểm tra lệch đồng hồ" vào ngày 30/12/2026 (22/11 Âm lịch).',
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: ev.id,
          dedupeKey: `EVENT_REMINDER:${ev.id}:${dateA}:T7:${memberBranchA.id}:IN_APP`,
          createdAt: skewedCreatedAt,
        },
      });

      // Đổi ngày sự kiện sang dateB
      await prisma.event.update({
        where: { id: ev.id },
        data: { originalDate: dateB, solarDate: new Date(`${dateB}T00:00:00.000Z`) },
      });

      // Đối chiếu lần 1 (ngày 23/12)
      const reconDay1 = await reminderService.reconcileEvents(
        new Date('2026-12-23T09:00:00+07:00'),
        [ev.id],
      );
      expect(reconDay1.rescheduledNotificationsCreated).toBe(2); // 1 IN_APP + 1 EMAIL

      // Đối chiếu lại vào ngày hôm sau (24/12): nếu EVENT_RESCHEDULED xếp sau EVENT_REMINDER thì sẽ báo lại lần nữa
      const reconDay2 = await reminderService.reconcileEvents(
        new Date('2026-12-24T09:00:00+07:00'),
        [ev.id],
      );
      expect(reconDay2.rescheduledNotificationsCreated).toBe(0);

      const rescheduledInApp = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          accountId: memberBranchA.id,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
        },
      });
      expect(rescheduledInApp).toHaveLength(1);
      expect(rescheduledInApp[0].createdAt.getTime()).toBeGreaterThan(skewedCreatedAt.getTime());
    });
  });

  describe('Kiểm tra trước khi gửi email: đổi phạm vi, qua nửa đêm và hồ sơ REMOVED (BR-13)', () => {
    it('chuyển từ toàn họ sang chi -> người ngoài chi bị bỏ qua SKIPPED_SCOPE', async () => {
      const ev = await createRawEvent({
        branchId: null,
        title: 'Lễ giỗ tổ toàn họ',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const now = new Date('2026-12-23T08:00:00+07:00');
      await reminderService.runOnce(now, [clanId]);

      // Thu hẹp phạm vi từ toàn họ sang Chi A trước khi gửi email
      await prisma.event.update({
        where: { id: ev.id },
        data: { branchId: branchAId },
      });

      const batch = await emailOutbox.processBatch(new Date('2026-12-23T08:05:00+07:00'));
      // 4 người trong phạm vi Chi A được gửi; 2 người ngoài chi (memberBranchB + expiredBranchHeadAInBranchB) bị SKIPPED_SCOPE
      expect(batch.sent).toBe(4);
      expect(batch.skipped).toBe(2);

      const outsideRows = await prisma.notification.findMany({
        where: {
          refId: ev.id,
          channel: NotificationChannel.EMAIL,
          accountId: { in: [memberBranchB.id, expiredBranchHeadAInBranchB.id] },
        },
      });
      expect(outsideRows).toHaveLength(2);
      expect(outsideRows.every((r) => r.sentAt === null && r.lastError === 'SKIPPED_SCOPE')).toBe(
        true,
      );
    });

    it('email nhắc chờ qua nửa đêm giờ VN -> bỏ qua SKIPPED_EVENT_CHANGED, không gọi SMTP', async () => {
      const ev = await createRawEvent({
        branchId: branchAId,
        title: 'Họp đêm cuối năm',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      // Tạo nhắc lúc 23:30 ngày 23/12 giờ VN (mốc T7 cho 30/12)
      await reminderService.runOnce(new Date('2026-12-23T23:30:00+07:00'), [clanId]);

      // Outbox chạy lúc 00:05 ngày 24/12 giờ VN (đã qua nửa đêm!)
      const batch = await emailOutbox.processBatch(new Date('2026-12-24T00:05:00+07:00'));
      expect(batch.claimed).toBe(4);
      expect(batch.skipped).toBe(4);
      expect(batch.sent).toBe(0);
      expect(mockMailTransport.send).not.toHaveBeenCalled();

      const rows = await prisma.notification.findMany({
        where: { refId: ev.id, channel: NotificationChannel.EMAIL },
      });
      expect(rows.every((r) => r.lastError === 'SKIPPED_EVENT_CHANGED')).toBe(true);
    });

    it('hồ sơ REMOVED sau khi nhắc: GET /notifications và PATCH /:id/read che tên thật, email chờ bị SKIPPED_EVENT_CHANGED', async () => {
      const memorialProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          fullName: 'Cụ Lê Văn Tên Thật',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
        },
      });
      const memorialEv = await createRawEvent({
        branchId: branchAId,
        title: 'Ngày giỗ Cụ Lê Văn Tên Thật',
        originalDate: '2020-12-30',
        solarDate: '2026-12-30',
        recurringYearly: true,
        sourceProfileId: memorialProfile.id,
      });

      const now = new Date('2026-12-23T08:00:00+07:00');
      await reminderService.runOnce(now, [clanId]);

      // Hồ sơ bị đánh dấu REMOVED sau khi nhắc nhưng trước khi đọc & trước khi gửi email
      await prisma.memberProfile.update({
        where: { id: memorialProfile.id },
        data: { status: MemberStatus.REMOVED },
      });

      // GET /notifications không còn tên thật
      const listRes = await notificationController.list(memberBranchA, { limit: 20 });
      const item = listRes.items.find((i) => i.refId === memorialEv.id)!;
      expect(item).toBeDefined();
      expect(item.content).toBe(MASKED_MEMORIAL_NOTIFICATION_CONTENT);
      expect(item.content).not.toContain('Lê Văn Tên Thật');

      // PATCH /:id/read không còn tên thật
      const marked = await notificationController.markAsRead(memberBranchA, item.id);
      expect(marked.read).toBe(true);
      expect(marked.content).toBe(MASKED_MEMORIAL_NOTIFICATION_CONTENT);
      expect(marked.content).not.toContain('Lê Văn Tên Thật');

      // DB vẫn giữ nguyên nội dung gốc, không bị ghi đè
      const dbInApp = await prisma.notification.findUniqueOrThrow({ where: { id: item.id } });
      expect(dbInApp.content).toContain('Ngày giỗ Cụ Lê Văn Tên Thật');

      // Email chờ chưa gửi bị bỏ qua SKIPPED_EVENT_CHANGED
      const batch = await emailOutbox.processBatch(new Date('2026-12-23T08:10:00+07:00'));
      expect(batch.skipped).toBe(4);
      expect(batch.sent).toBe(0);
      expect(mockMailTransport.send).not.toHaveBeenCalled();

      const emailRows = await prisma.notification.findMany({
        where: { refId: memorialEv.id, channel: NotificationChannel.EMAIL },
      });
      expect(emailRows.every((r) => r.lastError === 'SKIPPED_EVENT_CHANGED')).toBe(true);

      // Nếu hủy lịch giỗ sau khi hồ sơ đã REMOVED -> đối chiếu chỉ tạo IN_APP với tên đã che, không tạo dòng EMAIL
      await prisma.event.update({
        where: { id: memorialEv.id },
        data: { cancelled: true },
      });
      await reminderService.reconcileEvents(new Date('2026-12-23T08:15:00+07:00'), [memorialEv.id]);
      const cancelInAppRow = await prisma.notification.findFirstOrThrow({
        where: {
          refId: memorialEv.id,
          accountId: memberBranchA.id,
          type: NOTIFICATION_TYPES.EVENT_CANCELLED,
          channel: NotificationChannel.IN_APP,
        },
      });
      expect(cancelInAppRow.content).toBe(
        'Sự kiện "Ngày giỗ (Khuyết danh)" ngày 30/12/2026 đã bị hủy.',
      );
      expect(cancelInAppRow.content).not.toContain('Lê Văn Tên Thật');
      expect(
        await prisma.notification.count({
          where: {
            refId: memorialEv.id,
            type: NOTIFICATION_TYPES.EVENT_CANCELLED,
            channel: NotificationChannel.EMAIL,
          },
        }),
      ).toBe(0);
    });

    it('hồ sơ REMOVED trước khi nhắc và khi đổi ngày -> chỉ tạo IN_APP tên đã che, không tạo dòng EMAIL nào', async () => {
      const removedProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          fullName: 'Cụ Phạm Văn Đã Xóa Trước',
          gender: Gender.MALE,
          status: MemberStatus.REMOVED,
        },
      });
      const memorialEv = await createRawEvent({
        branchId: branchAId,
        title: 'Ngày giỗ Cụ Phạm Văn Đã Xóa Trước',
        originalDate: '2020-12-30',
        solarDate: '2026-12-30',
        recurringYearly: true,
        sourceProfileId: removedProfile.id,
      });

      try {
        await reminderService.runOnce(new Date('2026-12-23T08:00:00+07:00'), [clanId]);

        const reminderInApp = await prisma.notification.findMany({
          where: {
            refId: memorialEv.id,
            type: NOTIFICATION_TYPES.EVENT_REMINDER,
            channel: NotificationChannel.IN_APP,
          },
        });
        expect(reminderInApp).toHaveLength(4);
        expect(reminderInApp[0].content).toContain('Ngày giỗ (Khuyết danh)');
        expect(reminderInApp[0].content).not.toContain('Phạm Văn Đã Xóa Trước');
        expect(
          await prisma.notification.count({
            where: { refId: memorialEv.id, channel: NotificationChannel.EMAIL },
          }),
        ).toBe(0);

        // Đổi ngày lịch giỗ khi hồ sơ đã REMOVED -> chỉ tạo IN_APP tên đã che, không tạo EMAIL
        await prisma.event.update({
          where: { id: memorialEv.id },
          data: { originalDate: '2020-12-31', solarDate: new Date('2026-12-31T00:00:00.000Z') },
        });
        await reminderService.reconcileEvents(
          new Date('2026-12-23T08:30:00+07:00'),
          [memorialEv.id],
        );

        const rescheduledInApp = await prisma.notification.findMany({
          where: {
            refId: memorialEv.id,
            type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
            channel: NotificationChannel.IN_APP,
          },
        });
        expect(rescheduledInApp).toHaveLength(4);
        expect(rescheduledInApp[0].content).toBe(
          'Sự kiện "Ngày giỗ (Khuyết danh)" đã chuyển từ ngày 30/12/2026 sang ngày 31/12/2026.',
        );
        expect(
          await prisma.notification.count({
            where: { refId: memorialEv.id, channel: NotificationChannel.EMAIL },
          }),
        ).toBe(0);
      } finally {
        await prisma.notification.deleteMany({ where: { refId: memorialEv.id } });
        await prisma.event.deleteMany({ where: { id: memorialEv.id } });
        await prisma.memberProfile.delete({ where: { id: removedProfile.id } });
      }
    });

    it('email hủy (EVENT_CANCELLED) đã xếp hàng trước khi hồ sơ REMOVED -> bị bỏ qua SKIPPED_EVENT_CHANGED, không gọi SMTP', async () => {
      const memorialProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          fullName: 'Cụ Hoàng Văn Hủy Trước Xóa',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
        },
      });
      const memorialEv = await createRawEvent({
        branchId: branchAId,
        title: 'Ngày giỗ Cụ Hoàng Văn Hủy Trước Xóa',
        originalDate: '2020-12-30',
        solarDate: '2026-12-30',
        recurringYearly: true,
        sourceProfileId: memorialProfile.id,
      });

      try {
        // Nhắc khi hồ sơ vẫn DECEASED
        await reminderService.runOnce(new Date('2026-12-23T08:00:00+07:00'), [clanId]);

        // Hủy sự kiện khi hồ sơ vẫn DECEASED -> xếp hàng EMAIL EVENT_CANCELLED
        await prisma.event.update({
          where: { id: memorialEv.id },
          data: { cancelled: true },
        });
        await reminderService.reconcileEvents(
          new Date('2026-12-23T08:05:00+07:00'),
          [memorialEv.id],
        );
        expect(
          await prisma.notification.count({
            where: {
              refId: memorialEv.id,
              type: NOTIFICATION_TYPES.EVENT_CANCELLED,
              channel: NotificationChannel.EMAIL,
            },
          }),
        ).toBe(4);

        // Chuyển hồ sơ sang REMOVED trước khi worker outbox chạy
        await prisma.memberProfile.update({
          where: { id: memorialProfile.id },
          data: { status: MemberStatus.REMOVED },
        });

        const batch = await emailOutbox.processBatch(new Date('2026-12-23T08:10:00+07:00'));
        expect(batch.sent).toBe(0);
        expect(batch.skipped).toBe(8); // 4 EVENT_REMINDER + 4 EVENT_CANCELLED
        expect(mockMailTransport.send).not.toHaveBeenCalled();

        const cancelEmails = await prisma.notification.findMany({
          where: {
            refId: memorialEv.id,
            type: NOTIFICATION_TYPES.EVENT_CANCELLED,
            channel: NotificationChannel.EMAIL,
          },
        });
        expect(cancelEmails).toHaveLength(4);
        expect(
          cancelEmails.every((r) => r.sentAt === null && r.lastError === 'SKIPPED_EVENT_CHANGED'),
        ).toBe(true);
      } finally {
        await prisma.notification.deleteMany({ where: { refId: memorialEv.id } });
        await prisma.event.deleteMany({ where: { id: memorialEv.id } });
        await prisma.memberProfile.delete({ where: { id: memorialProfile.id } });
      }
    });
  });

  describe('Cô lập lỗi giữa các dòng họ, giữa các sự kiện và khởi tạo AppModule', () => {
    it('lỗi ở một sự kiện không chặn các sự kiện sau trong cùng dòng họ và log cảnh báo chỉ kèm id sự kiện (không kèm tên)', async () => {
      const ev1 = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện lỗi đầu tiên tên bí mật',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const ev2 = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện thứ hai cùng họ',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });
      const ev3 = await createRawEvent({
        branchId: branchAId,
        title: 'Sự kiện thứ ba cùng họ',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });

      // Xác định đúng sự kiện đứng đầu theo thứ tự getReminderCandidates trả về (solarDate asc, eventId asc)
      const ordered = [ev1, ev2, ev3].sort((a, b) => a.id.localeCompare(b.id));
      const failingEv = ordered[0];
      const succeedingEvs = ordered.slice(1);

      const notifSvc = moduleRef.get(NotificationService);
      const originalNotifyInTx = notifSvc.notifyInTx.bind(notifSvc);
      const notifySpy = jest
        .spyOn(notifSvc, 'notifyInTx')
        .mockImplementation(async (tx, params) => {
          if (params.refId === failingEv.id) {
            throw new Error('SIMULATED_EVENT_DISPATCH_ERROR');
          }
          return originalNotifyInTx(tx, params);
        });
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      try {
        const res = await reminderService.runOnce(
          new Date('2026-12-23T08:00:00+07:00'),
          [clanId],
        );
        expect(res.clanErrors).toBe(0);
        expect(res.eventErrors).toBe(1);
        expect(res.remindersCreated).toBe(16); // 2 sự kiện * 4 người * (IN_APP + EMAIL)

        expect(await prisma.notification.count({ where: { refId: failingEv.id } })).toBe(0);
        for (const okEv of succeedingEvs) {
          expect(
            await prisma.notification.count({
              where: { refId: okEv.id, channel: NotificationChannel.IN_APP },
            }),
          ).toBe(4);
          expect(
            await prisma.notification.count({
              where: { refId: okEv.id, channel: NotificationChannel.EMAIL },
            }),
          ).toBe(4);
        }

        const warnMessages = warnSpy.mock.calls.map((args) => String(args[0]));
        expect(warnMessages.some((msg) => msg.includes(failingEv.id))).toBe(true);
        expect(warnMessages.every((msg) => !msg.includes(failingEv.title))).toBe(true);
      } finally {
        notifySpy.mockRestore();
        warnSpy.mockRestore();
      }
    });

    it('lỗi ở một dòng họ không chặn việc nhắc cho dòng họ khác', async () => {
      const otherEv = await createRawEvent({
        targetClanId: otherClanId,
        branchId: null,
        title: 'Họp mặt dòng họ khác',
        originalDate: '2026-12-30',
        solarDate: '2026-12-30',
      });

      const originalGetCandidates = scheduleProvider.getReminderCandidates.bind(scheduleProvider);
      const spy = jest
        .spyOn(scheduleProvider, 'getReminderCandidates')
        .mockImplementation(async (refDate, offsets, targetClanId) => {
          if (targetClanId === clanId) {
            throw new Error('SIMULATED_CLAN_ERROR');
          }
          return originalGetCandidates(refDate, offsets, targetClanId);
        });

      try {
        const res = await reminderService.runOnce(
          new Date('2026-12-23T08:00:00+07:00'),
          [clanId, otherClanId],
        );
        expect(res.clanErrors).toBe(1);
        expect(res.remindersCreated).toBe(2); // 1 IN_APP + 1 EMAIL cho otherClanMember

        const otherNotifs = await prisma.notification.findMany({
          where: { refId: otherEv.id, accountId: otherClanMember.id },
        });
        expect(otherNotifs).toHaveLength(2);
      } finally {
        spy.mockRestore();
      }
    });

    it('AppModule khởi tạo thành công và không có phụ thuộc vòng', async () => {
      const prevSecret = process.env.JWT_ACCESS_SECRET;
      process.env.JWT_ACCESS_SECRET = prevSecret || 'test-app-module-secret-1234567890';
      let appModuleRef: TestingModule | null = null;
      try {
        appModuleRef = await Test.createTestingModule({
          imports: [AppModule],
        })
          .overrideProvider(MailTransport)
          .useValue(mockMailTransport)
          .compile();

        await appModuleRef.init();
        expect(appModuleRef.get(EventReminderService)).toBeDefined();
        expect(appModuleRef.get(EmailOutboxService)).toBeDefined();
        expect(appModuleRef.get(NotificationService)).toBeDefined();
        expect(appModuleRef.get(EventService)).toBeDefined();
      } finally {
        if (appModuleRef) {
          await appModuleRef.close();
        }
        if (prevSecret === undefined) {
          delete process.env.JWT_ACCESS_SECRET;
        } else {
          process.env.JWT_ACCESS_SECRET = prevSecret;
        }
      }
    }, 60_000);
  });
});
