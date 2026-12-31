import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  MemberStatus,
  PostEmbedType,
  PrismaClient,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { EVENT_MEMORIAL_GENERATED, EVENT_MEMORIAL_UPDATED } from '../events/event.events';
import { PrismaService } from '../prisma/prisma.service';
import { FeedEventCardService } from './feed-event-card.service';
import { FeedService } from './feed.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('FeedEventCardService trên PostgreSQL (B3-17 Phần 1 / BR-13)', () => {
  const schema = `test_event_card_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let prisma: PrismaClient;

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
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('partial unique index chặn trùng thẻ hệ thống EVENT/MEMORIAL, cho phép nhiều bài thủ công, cập nhật 2 lần cùng eventId và che BR-13 khi REMOVED', async () => {
    const clan = await prisma.clan.create({ data: { clanCode: 'EC1', name: 'Họ Thử' } });
    const branch = await prisma.branch.create({ data: { clanId: clan.id, name: 'Chi Trưởng' } });

    const headAcc = await prisma.account.create({
      data: {
        accountCode: 'ECH1',
        phone: '0940000001',
        passwordHash: 'x',
        status: AccountStatus.ACTIVE,
      },
    });
    await prisma.roleAssignment.create({
      data: { accountId: headAcc.id, clanId: clan.id, type: RoleType.CLAN_HEAD },
    });
    const headProfile = await prisma.memberProfile.create({
      data: {
        clanId: clan.id,
        branchId: branch.id,
        accountId: headAcc.id,
        fullName: 'Trưởng Họ',
        gender: 'MALE',
        generation: 3,
      },
    });
    await prisma.accountProfileLink.create({
      data: { accountId: headAcc.id, clanId: clan.id, profileId: headProfile.id },
    });

    const ancestorProfile = await prisma.memberProfile.create({
      data: {
        clanId: clan.id,
        branchId: null,
        fullName: 'Nguyễn Cụ Tổ',
        gender: 'MALE',
        generation: 1,
        status: MemberStatus.DECEASED,
        deathDate: new Date('1980-05-15T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
      },
    });

    const memorialEvent = await prisma.event.create({
      data: {
        clanId: clan.id,
        branchId: null,
        sourceProfileId: ancestorProfile.id,
        title: 'Ngày giỗ Nguyễn Cụ Tổ',
        location: 'Từ đường dòng họ',
        calendar: CalendarType.LUNAR,
        originalDate: '04-15',
        solarDate: new Date('2027-05-20T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
      },
    });

    const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
    const cardService = new FeedEventCardService(prisma as unknown as PrismaService, audit);
    const feedService = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
    );

    const created = await cardService.handleClanEvent({
      eventType: EVENT_MEMORIAL_GENERATED,
      eventId: `memorial:gen:${memorialEvent.id}:2027-05-20`,
      entityId: memorialEvent.id,
      clanId: clan.id,
      branchId: null,
      scope: 'TOAN_HO',
      kind: 'LICH_GIO',
      title: memorialEvent.title,
      description: null,
      location: memorialEvent.location,
      calendar: memorialEvent.calendar,
      originalDate: memorialEvent.originalDate,
      solarDate: '2027-05-20',
      lunarDate: null,
      recurringYearly: true,
      sourceProfileId: ancestorProfile.id,
      cancelled: false,
      fallbackRule: null,
      actorId: headAcc.id,
      reason: null,
      occurredAt: '2026-12-30T00:00:00.000Z',
    });
    expect(created.action).toBe('CREATED');

    // Partial unique index chặn bài hệ thống trùng (clanId, embedType, eventId)
    await expect(
      prisma.post.create({
        data: {
          clanId: clan.id,
          branchId: null,
          authorId: headAcc.id,
          category: 'GOC_HOAI_NIEM',
          content: 'Trùng',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { systemGenerated: true, eventId: memorialEvent.id },
          status: ContentStatus.PUBLISHED,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Vẫn cho phép bài thủ công gắn cùng eventId
    const manualPost = await prisma.post.create({
      data: {
        clanId: clan.id,
        branchId: null,
        authorId: headAcc.id,
        category: 'GOC_HOAI_NIEM',
        content: 'Nhắc con cháu về dự giỗ',
        embedType: PostEmbedType.MEMORIAL,
        embedPayload: { profileId: ancestorProfile.id, eventId: memorialEvent.id },
        status: ContentStatus.PUBLISHED,
      },
    });
    expect(manualPost.id).toBeTruthy();

    // Sửa tên lần 2 cùng eventId vẫn cập nhật thẻ
    const sameEvtId = `memorial:upd:${memorialEvent.id}:2027-05-20`;
    await prisma.event.update({
      where: { id: memorialEvent.id },
      data: { title: 'Ngày giỗ Cụ Tổ Đời 1' },
    });
    const upd1 = await cardService.handleClanEvent({
      eventType: EVENT_MEMORIAL_UPDATED,
      eventId: sameEvtId,
      entityId: memorialEvent.id,
      clanId: clan.id,
      branchId: null,
      scope: 'TOAN_HO',
      kind: 'LICH_GIO',
      title: 'Ngày giỗ Cụ Tổ Đời 1',
      description: null,
      location: memorialEvent.location,
      calendar: memorialEvent.calendar,
      originalDate: memorialEvent.originalDate,
      solarDate: '2027-05-20',
      lunarDate: null,
      recurringYearly: true,
      sourceProfileId: ancestorProfile.id,
      cancelled: false,
      fallbackRule: null,
      actorId: headAcc.id,
      reason: null,
      occurredAt: '2026-12-30T01:00:00.000Z',
    });
    expect(upd1.action).toBe('UPDATED');

    await prisma.event.update({
      where: { id: memorialEvent.id },
      data: { title: 'Ngày giỗ Cụ Tổ Đời 1 (Chuẩn)' },
    });
    const upd2 = await cardService.handleClanEvent({
      eventType: EVENT_MEMORIAL_UPDATED,
      eventId: sameEvtId,
      entityId: memorialEvent.id,
      clanId: clan.id,
      branchId: null,
      scope: 'TOAN_HO',
      kind: 'LICH_GIO',
      title: 'Ngày giỗ Cụ Tổ Đời 1 (Chuẩn)',
      description: null,
      location: memorialEvent.location,
      calendar: memorialEvent.calendar,
      originalDate: memorialEvent.originalDate,
      solarDate: '2027-05-20',
      lunarDate: null,
      recurringYearly: true,
      sourceProfileId: ancestorProfile.id,
      cancelled: false,
      fallbackRule: null,
      actorId: headAcc.id,
      reason: null,
      occurredAt: '2026-12-30T02:00:00.000Z',
    });
    expect(upd2.action).toBe('UPDATED');

    // BR-13: bài chia sẻ trỏ tới bài giỗ hệ thống khi hồ sơ REMOVED không được lộ tên thật
    await prisma.post.create({
      data: {
        clanId: clan.id,
        branchId: null,
        authorId: headAcc.id,
        category: 'GOC_HOAI_NIEM',
        content: 'Chia sẻ lịch giỗ',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'POST', targetPostId: created.postId },
        status: ContentStatus.PUBLISHED,
      },
    });
    await prisma.memberProfile.update({
      where: { id: ancestorProfile.id },
      data: { status: MemberStatus.REMOVED },
    });

    const viewer: AuthUser = {
      id: headAcc.id,
      profileId: headProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };
    const feed = await feedService.listPosts(viewer, {});
    const sysView = feed.items.find((i) => i.id === created.postId)!;
    expect(sysView.content).toBe('Lịch giỗ: Ngày giỗ (Khuyết danh)');
    expect(sysView.embedPayload).toMatchObject({
      systemGenerated: true,
      isAnonymous: true,
      fullName: 'Khuyết danh',
    });
    expect(JSON.stringify(feed.items)).not.toContain('Cụ Tổ');
  });
});
