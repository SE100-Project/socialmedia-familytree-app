import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  PrismaClient,
  ProfileRequestType,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuditQueryService } from '../audit/audit-query.service';
import { AuthUser } from '../auth/auth.guard';
import { BranchService } from '../genealogy/branch.service';
import { ClanService } from '../genealogy/clan.service';
import { ProfileUpdateRequestService } from '../genealogy/profile-update-request.service';
import { ProfileService } from '../genealogy/profile.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED,
  EVENT_MEMORIAL_GENERATED,
  EVENT_MEMORIAL_UPDATED,
  EventDomainEventBus,
} from './event.events';
import { EventService } from './event.service';
import { EventsModule } from './events.module';
import { MemorialCalendarService } from './memorial-calendar.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('Events & Memorial Calendar PostgreSQL 16 Integration (B2-09 & B2-10)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const isolatedSchema = `test_events_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

  let isolatedPrisma: PrismaClient;
  let moduleRef: TestingModule;
  let clanService: ClanService;
  let branchService: BranchService;
  let profileService: ProfileService;
  let updateRequestService: ProfileUpdateRequestService;
  let memorialService: MemorialCalendarService;
  let eventService: EventService;
  let eventBus: EventDomainEventBus;
  let auditQueryService: AuditQueryService;

  beforeAll(async () => {
    const baseUrl = process.env.DATABASE_URL!;
    const isolatedUrl = buildIsolatedDatabaseUrl(baseUrl, isolatedSchema);
    const prismaCliPath = require.resolve('prisma/build/index.js', { paths: [apiRoot] });

    execFileSync(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: isolatedUrl },
      stdio: 'pipe',
    });

    isolatedPrisma = new PrismaClient({
      datasources: { db: { url: isolatedUrl } },
    });
    await isolatedPrisma.$connect();

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'pg-events-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        EventsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(isolatedPrisma)
      .compile();

    await moduleRef.init();

    clanService = moduleRef.get(ClanService);
    branchService = moduleRef.get(BranchService);
    profileService = moduleRef.get(ProfileService);
    updateRequestService = moduleRef.get(ProfileUpdateRequestService);
    memorialService = moduleRef.get(MemorialCalendarService);
    eventService = moduleRef.get(EventService);
    eventBus = moduleRef.get(EventDomainEventBus);
    auditQueryService = moduleRef.get(AuditQueryService);
  }, 60_000);

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
    if (isolatedPrisma) {
      await isolatedPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
      await isolatedPrisma.$disconnect();
    }
  });

  async function createTestAccount(suffix: string) {
    const phoneDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    return isolatedPrisma.account.create({
      data: {
        accountCode: `EV${suffix.slice(0, 6).toUpperCase()}`,
        phone: `09${phoneDigits}`,
        email: `ev_${suffix}_${randomUUID().slice(0, 6)}@giapha.local`,
        passwordHash: 'hash',
        status: AccountStatus.ACTIVE,
      },
    });
  }

  async function waitUntil(predicate: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error('Timed out waiting for async memorial calendar handler');
  }

  it('UC-14 -> UC-15 end-to-end trên PostgreSQL 16: tự sinh 1 lịch giỗ duy nhất, chống tạo trùng đồng thời, giữ địa điểm khi sửa ngày mất, và kiểm chứng UC-25/26 + Audit UC-40', async () => {
    const headAcc = await createTestAccount('head01');
    const bhAcc = await createTestAccount('bh0001');
    const memberAcc = await createTestAccount('mem001');

    const init = await clanService.createClan(
      { id: headAcc.id, profileId: null, clanId: null, profileLinks: [], roles: [] },
      {
        name: 'Họ Nguyễn Events Postgres',
        clanCode: 'CLAN-EV-PG',
        ancestor: {
          fullName: 'Cụ Thủy Tổ',
          gender: Gender.MALE,
        },
        creator: {
          fullName: 'Trưởng họ Nguyễn',
          gender: Gender.MALE,
        },
      },
    );

    const clanHead: AuthUser = {
      id: headAcc.id,
      profileId: init.creatorProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: init.creatorProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null }],
    };

    const branchA = await branchService.createBranch(clanHead, { name: 'Chi Trưởng' });
    const branchB = await branchService.createBranch(clanHead, { name: 'Chi Thứ' });

    const bhProfile = await profileService.createProfile(clanHead, {
      branchId: branchA.id,
      fullName: 'Trưởng Chi A',
      gender: Gender.MALE,
      generation: 2,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: bhProfile.id },
      data: { accountId: bhAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: bhAcc.id, clanId: init.clan.id, profileId: bhProfile.id },
    });
    await branchService.updateBranch(clanHead, branchA.id, { branchHeadProfileId: bhProfile.id });

    const branchHeadA: AuthUser = {
      id: bhAcc.id,
      profileId: bhProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: bhProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: init.clan.id, branchId: branchA.id }],
    };

    const memberProfile = await profileService.createProfile(clanHead, {
      branchId: branchB.id,
      fullName: 'Thành viên Chi B',
      gender: Gender.FEMALE,
      generation: 3,
    });
    await isolatedPrisma.memberProfile.update({
      where: { id: memberProfile.id },
      data: { accountId: memberAcc.id },
    });
    await isolatedPrisma.accountProfileLink.create({
      data: { accountId: memberAcc.id, clanId: init.clan.id, profileId: memberProfile.id },
    });
    const memberB: AuthUser = {
      id: memberAcc.id,
      profileId: memberProfile.id,
      clanId: init.clan.id,
      profileLinks: [{ clanId: init.clan.id, profileId: memberProfile.id }],
      roles: [],
    };

    const elderProfile = await profileService.createProfile(clanHead, {
      branchId: branchA.id,
      fullName: 'Cụ Nguyễn Văn Tổ',
      gender: Gender.MALE,
      generation: 2,
      birthDate: '1935-01-01',
    });

    const receivedEvents: ClanEventDomainEvent[] = [];
    const unsub = eventBus.onEvent((ev) => {
      receivedEvents.push(ev);
    });

    try {
      // 1. Duyệt UC-14 -> tự động kích hoạt UC-15 sinh lịch giỗ trong DB thật
      const deathReq = await updateRequestService.createDeathRecordRequest(branchHeadA, {
        profileId: elderProfile.id,
        deathDate: '2026-08-15',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nghĩa trang Đặng Giang',
        reason: 'Ghi nhận qua đời thật trên Postgres',
      });
      await updateRequestService.approveRequest(clanHead, deathReq.id, {
        reason: 'Xác nhận gia tộc',
      });

      await waitUntil(async () => {
        const count = await isolatedPrisma.event.count({
          where: { clanId: init.clan.id, sourceProfileId: elderProfile.id },
        });
        return count === 1;
      });

      const createdMemorial = await isolatedPrisma.event.findFirstOrThrow({
        where: { clanId: init.clan.id, sourceProfileId: elderProfile.id },
      });
      expect(createdMemorial.location).toBe('Nghĩa trang Đặng Giang');
      expect(createdMemorial.calendar).toBe(CalendarType.LUNAR);
      expect(createdMemorial.originalDate).toBe('2026-08-15');
      expect(createdMemorial.recurringYearly).toBe(true);
      expect(receivedEvents.some((e) => e.eventType === EVENT_MEMORIAL_GENERATED)).toBe(true);

      // 2. Đồng thời chạy 2 luồng upsertMemorialForProfile cho cùng hồ sơ -> vẫn chỉ đúng 1 bản ghi!
      await Promise.all([
        memorialService.upsertMemorialForProfile({
          clanId: init.clan.id,
          branchId: branchA.id,
          profileId: elderProfile.id,
          fullName: elderProfile.fullName,
          deathDate: '2026-08-15',
          deathCalendar: CalendarType.LUNAR,
          actorId: clanHead.id,
        }),
        memorialService.syncMemorialEvents(clanHead, { targetYear: 2026 }),
      ]);
      const memorialCountAfterRace = await isolatedPrisma.event.count({
        where: { clanId: init.clan.id, sourceProfileId: elderProfile.id },
      });
      expect(memorialCountAfterRace).toBe(1);

      // 2b. Kiểm chứng ràng buộc duy nhất ở tầng DB (Event_clanId_sourceProfileId_key): chèn trùng trực tiếp phải bị PostgreSQL chặn P2002
      await expect(
        isolatedPrisma.event.create({
          data: {
            clanId: init.clan.id,
            branchId: branchA.id,
            title: 'Lịch giỗ trùng trái phép',
            calendar: CalendarType.LUNAR,
            originalDate: '2026-08-15',
            solarDate: new Date('2026-09-25T00:00:00.000Z'),
            recurringYearly: true,
            sourceProfileId: elderProfile.id,
            cancelled: false,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });

      // 3. Sửa ngày mất qua EDIT_PROFILE -> cập nhật lịch giỗ tại chỗ & giữ nguyên location
      const reloadedElder = await isolatedPrisma.memberProfile.findUniqueOrThrow({
        where: { id: elderProfile.id },
      });
      const editDeathReq = await updateRequestService.createRequest(branchHeadA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: elderProfile.id,
        proposed: {
          deathDate: '2026-08-16',
          deathCalendar: CalendarType.SOLAR,
          expectedUpdatedAt: reloadedElder.updatedAt.toISOString(),
        },
        reason: 'Đính chính ngày mất dương lịch',
      });
      await updateRequestService.approveRequest(clanHead, editDeathReq.id, {
        reason: 'Xác nhận đính chính',
      });

      await waitUntil(async () => {
        const row = await isolatedPrisma.event.findUniqueOrThrow({
          where: { id: createdMemorial.id },
        });
        return row.originalDate === '2026-08-16' && row.calendar === CalendarType.SOLAR;
      });

      const updatedMemorial = await isolatedPrisma.event.findUniqueOrThrow({
        where: { id: createdMemorial.id },
      });
      expect(updatedMemorial.location).toBe('Nghĩa trang Đặng Giang');
      expect(receivedEvents.some((e) => e.eventType === EVENT_MEMORIAL_UPDATED)).toBe(true);

      // 4. B2-10: Tạo sự kiện Chi A, kiểm chứng thành viên Chi B bị chặn 403, đua hủy đồng thời chỉ 1 thành công
      const branchEvent = await eventService.createEvent(branchHeadA, {
        title: 'Họp mặt Chi Trưởng Postgres',
        branchId: branchA.id,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-11-10',
      });
      await expect(eventService.getEventById(memberB, branchEvent.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Trước khi hủy: xuất hiện tại mốc nhắc T-7 (2026-11-03)
      const remindersBefore = await eventService.getReminderCandidates('2026-11-03', [7], init.clan.id);
      expect(remindersBefore.some((r) => r.eventId === branchEvent.id)).toBe(true);

      // 2 lượt hủy song song -> 1 thành công, 1 trả 409 Conflict
      const cancelRace = await Promise.allSettled([
        eventService.cancelEvent(branchHeadA, branchEvent.id, { reason: 'Hủy sự kiện Chi A' }),
        eventService.cancelEvent(clanHead, branchEvent.id, { reason: 'Hủy sự kiện Chi A' }),
      ]);
      expect(cancelRace.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(cancelRace.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((cancelRace.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
      expect(receivedEvents.filter((e) => e.eventType === EVENT_CANCELLED)).toHaveLength(1);

      // Sau khi hủy: biến mất hoàn toàn khỏi scheduler nhắc lịch
      const remindersAfter = await eventService.getReminderCandidates('2026-11-03', [7], init.clan.id);
      expect(remindersAfter.some((r) => r.eventId === branchEvent.id)).toBe(false);

      // 5. AuditLog EVENT truy vấn được qua AuditQueryService (UC-40) theo đúng phạm vi Trưởng chi A
      const auditPage = await auditQueryService.listAuditLogs(branchHeadA, {
        entityType: 'EVENT',
      });
      expect(auditPage.items.some((a) => a.entityId === branchEvent.id && a.action === 'CANCEL_EVENT')).toBe(
        true,
      );
      expect(
        auditPage.items.some(
          (a) => a.entityId === createdMemorial.id && a.action === 'GENERATE_MEMORIAL_EVENT',
        ),
      ).toBe(true);
    } finally {
      unsub();
    }
  });

  it('migration 20261220220000_event_unique_source_profile báo lỗi an toàn và KHÔNG xóa dữ liệu khi có lịch giỗ trùng', async () => {
    const dupSchema = `test_events_dup_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const migrationPath = path.join(
      apiRoot,
      'prisma/migrations/20261220220000_event_unique_source_profile/migration.sql',
    );
    const migrationSql = fs.readFileSync(migrationPath, 'utf8');
    const [doBlock] = migrationSql.split('CREATE UNIQUE INDEX');

    await isolatedPrisma.$executeRawUnsafe(`CREATE SCHEMA "${dupSchema}"`);
    try {
      await isolatedPrisma.$executeRawUnsafe(`
        CREATE TABLE "${dupSchema}"."Event" (
          "id" TEXT PRIMARY KEY,
          "clanId" TEXT NOT NULL,
          "sourceProfileId" TEXT,
          "title" TEXT NOT NULL,
          "location" TEXT
        )
      `);
      await isolatedPrisma.$executeRawUnsafe(`
        INSERT INTO "${dupSchema}"."Event" ("id", "clanId", "sourceProfileId", "title", "location")
        VALUES
          ('ev-1', 'clan-1', 'prof-1', 'Ngày giỗ bản 1', 'Nhà thờ cũ'),
          ('ev-2', 'clan-1', 'prof-1', 'Ngày giỗ bản 2', 'Nhà thờ mới')
      `);

      await expect(
        isolatedPrisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${dupSchema}"`);
          await tx.$executeRawUnsafe(doBlock);
        }),
      ).rejects.toThrow(/duplicate \(clanId, sourceProfileId\) group\(s\)/);

      const remaining = await isolatedPrisma.$queryRawUnsafe<
        Array<{ id: string; title: string; location: string }>
      >(`SELECT "id", "title", "location" FROM "${dupSchema}"."Event" ORDER BY "id"`);
      expect(remaining).toEqual([
        { id: 'ev-1', title: 'Ngày giỗ bản 1', location: 'Nhà thờ cũ' },
        { id: 'ev-2', title: 'Ngày giỗ bản 2', location: 'Nhà thờ mới' },
      ]);
    } finally {
      await isolatedPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${dupSchema}" CASCADE`);
    }
  });
});
