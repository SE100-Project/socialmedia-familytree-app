import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AccountStatus, PrismaClient, RoleType } from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { GenealogyDomainEventBus } from '../genealogy/death-record.events';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { SupportModule } from './support.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

type Who = 'clanHead' | 'headA' | 'headB' | 'memberA' | 'memberB' | 'tech1' | 'tech2' | 'otherTech';

describePg('Phiếu hỗ trợ trên PostgreSQL (B1-17 / UC-39)', () => {
  const schema = `test_support_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  const profiles = {} as Record<string, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;

  async function call(who: Who, method: string, url: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  const act = (who: Who, id: string, action: string, body?: unknown) =>
    call(who, 'POST', `/support-tickets/${id}/${action}`, body);

  const submit = (who: Who, overrides: object = {}) =>
    call(who, 'POST', '/support-tickets', {
      category: 'PROFILE_DATA',
      title: 'Sai ngày mất',
      description: 'Ngày mất ghi nhầm năm',
      reason: 'Hồ sơ đã mất không tự sửa được',
      targetProfileId: profiles.deceased,
      ...overrides,
    });

  async function inProgress(overrides: object = {}) {
    const { id } = (await submit('memberA', overrides)).body;
    expect((await act('headA', id, 'confirm')).status).toBe(200);
    const accepted = await act('tech1', id, 'accept');
    expect(accepted.status).toBe(200);
    return accepted.body;
  }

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
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'support-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        SupportModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    clanId = (await prisma.clan.create({ data: { clanCode: 'SPA', name: 'Họ thử' } })).id;
    const otherClan = (await prisma.clan.create({ data: { clanCode: 'SPB', name: 'Họ khác' } })).id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    const branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;
    const jwt = moduleRef.get(JwtService);
    const people: Array<[Who, string | null, RoleType | null]> = [
      ['clanHead', null, RoleType.CLAN_HEAD],
      ['headA', branchA, RoleType.BRANCH_HEAD],
      ['headB', branchB, RoleType.BRANCH_HEAD],
      ['memberA', branchA, null],
      ['memberB', branchB, null],
      ['tech1', null, RoleType.TECH_SUPPORT],
      ['tech2', null, RoleType.TECH_SUPPORT],
      ['otherTech', null, RoleType.TECH_SUPPORT],
    ];
    for (const [index, [key, branchId, role]] of people.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `SP${index}`,
          phone: `092000000${index}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      ids[key] = account.id;
      tokens[key] = await jwt.signAsync({ sub: account.id });
      if (role) {
        await prisma.roleAssignment.create({
          data: {
            accountId: account.id,
            clanId: key === 'otherTech' ? otherClan : clanId,
            branchId,
            type: role,
          },
        });
      }
      if (role === RoleType.TECH_SUPPORT) continue;
      const profile = await prisma.memberProfile.create({
        data: { clanId, branchId, fullName: `Tên ${key}`, gender: 'MALE', accountId: account.id },
      });
      profiles[key] = profile.id;
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
    }
    profiles.deceased = (
      await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchA,
          fullName: 'Cụ Tổ',
          gender: 'MALE',
          status: 'DECEASED',
          birthDate: new Date('1920-01-01'),
          deathDate: new Date('2000-05-05'),
          deathCalendar: 'SOLAR',
        },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('luồng đầy đủ: gửi, xác nhận, tiếp nhận, sửa hồ sơ, hoàn tất và báo kết quả', async () => {
    const deaths: unknown[] = [];
    app.get(GenealogyDomainEventBus).onMemberDeceased((event) => {
      deaths.push(event);
    });
    const created = await submit('memberA');
    expect(created.status).toBe(201);
    const { id } = created.body;
    expect(created.body).toMatchObject({
      status: 'PENDING',
      requesterName: 'Tên memberA',
      targetProfileName: 'Cụ Tổ',
      availableActions: ['cancel'],
      correctableProfile: null,
    });
    expect((await call('tech1', 'GET', `/support-tickets/${id}`)).status).toBe(404);

    expect((await act('headA', id, 'confirm')).body.status).toBe('CONFIRMED');
    const accepted = (await act('tech1', id, 'accept')).body;
    expect(accepted.availableActions).toEqual([
      'profile-correction',
      'resolve',
      'needs-further',
      'reject',
    ]);
    expect(accepted.correctableProfile).toMatchObject({ deathDate: '2000-05-05' });

    const corrected = await act('tech1', id, 'profile-correction', {
      deathDate: '2001-05-05',
      note: 'Theo giấy chứng tử',
      expectedUpdatedAt: accepted.correctableProfile.updatedAt,
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.correctableProfile.deathDate).toBe('2001-05-05');
    expect(deaths).toEqual([
      expect.objectContaining({ deathDate: '2001-05-05', previousDeathDate: '2000-05-05' }),
    ]);

    const stale = await act('tech1', id, 'profile-correction', {
      fullName: 'Tên khác',
      note: 'x',
      expectedUpdatedAt: accepted.correctableProfile.updatedAt,
    });
    expect(stale.status).toBe(409);

    expect((await act('tech1', id, 'resolve', { note: 'Đã sửa năm mất' })).body.status).toBe(
      'RESOLVED',
    );
    const view = (await call('memberA', 'GET', `/support-tickets/${id}`)).body;
    expect(view.entries.map((e: { action: string; actorName: string }) => [e.action, e.actorName])).toEqual([
      ['CREATED', 'Tên memberA'],
      ['CONFIRMED', 'Tên headA'],
      ['ACCEPTED', 'Kỹ thuật viên'],
      ['PROFILE_CORRECTED', 'Kỹ thuật viên'],
      ['RESOLVED', 'Kỹ thuật viên'],
    ]);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'SUPPORT_PROFILE_CORRECTION' },
    });
    expect(audit).toMatchObject({ actorId: ids.tech1, reason: 'Theo giấy chứng tử' });
    expect(JSON.stringify(audit.before)).toContain('2000-05-05');
    expect(JSON.stringify(audit.after)).toContain('2001-05-05');
    expect(
      await prisma.auditLog.count({
        where: { entityId: profiles.deceased, action: 'UPDATE_PROFILE', actorId: ids.tech1 },
      }),
    ).toBe(1);
    const notified = await prisma.notification.findMany({ where: { refId: id } });
    const received = notified.map((row) => `${row.type}:${row.accountId}`);
    expect(received.sort()).toEqual(
      [
        `SUPPORT_TICKET_CREATED:${ids.headA}`,
        `SUPPORT_TICKET_CONFIRMED:${ids.memberA}`,
        `SUPPORT_TICKET_CONFIRMED:${ids.tech1}`,
        `SUPPORT_TICKET_CONFIRMED:${ids.tech2}`,
        `SUPPORT_TICKET_RESOLVED:${ids.memberA}`,
      ].sort(),
    );
  });

  it('không cho Kỹ thuật viên sửa quan hệ, chi, đời, giới tính hay trạng thái sống', async () => {
    const ticket = await inProgress();
    const expectedUpdatedAt = ticket.correctableProfile.updatedAt;
    for (const forbidden of [
      { status: 'ALIVE' },
      { branchId: null },
      { generation: 3 },
      { gender: 'FEMALE' },
      { fatherId: randomUUID() },
      { fullName: '' },
      { birthDate: null },
      { deathDate: '1900-01-01' },
      { deathDate: '2999-01-01' },
      {},
    ]) {
      const res = await act('tech1', ticket.id, 'profile-correction', {
        ...forbidden,
        note: 'x',
        expectedUpdatedAt,
      });
      expect({ forbidden, status: res.status }).toEqual({ forbidden, status: 400 });
    }
    const entries = await prisma.supportTicketEntry.count({
      where: { ticketId: ticket.id, action: 'PROFILE_CORRECTED' },
    });
    expect(entries).toBe(0);
  });

  it('hồ sơ còn sống không sửa được qua phiếu', async () => {
    const ticket = await inProgress({ targetProfileId: profiles.memberA });
    expect(ticket.correctableProfile).toBeNull();
    const res = await act('tech1', ticket.id, 'profile-correction', {
      fullName: 'x',
      note: 'x',
      expectedUpdatedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(403);
  });

  it('chỉ đúng người được xác nhận và xem phiếu', async () => {
    const { id } = (await submit('memberA')).body;
    for (const who of ['headB', 'memberB', 'tech1', 'otherTech'] as const) {
      expect([who, (await call(who, 'GET', `/support-tickets/${id}`)).status]).toEqual([who, 404]);
      expect([who, (await act(who, id, 'confirm')).status]).toEqual([who, 404]);
    }
    expect((await act('memberA', id, 'confirm')).status).toBe(403);
    expect((await act('headA', id, 'accept')).status).toBe(403);
    expect((await act('clanHead', id, 'confirm')).status).toBe(200);
    expect((await act('otherTech', id, 'accept')).status).toBe(404);

    const own = (await submit('headA')).body.id;
    expect((await act('headA', own, 'confirm')).status).toBe(403);
    expect((await act('clanHead', own, 'confirm')).status).toBe(200);
  });

  it('phiếu của Trưởng họ chuyển thẳng tới Kỹ thuật viên', async () => {
    const res = await submit('clanHead');
    expect(res.body.status).toBe('CONFIRMED');
    expect((await act('tech1', res.body.id, 'accept')).status).toBe(200);
  });

  it('kiêm nhiệm: người gửi hoặc người xác nhận không được tự xử lý và không nhận thông báo tiếp nhận', async () => {
    const role = await prisma.roleAssignment.create({
      data: { accountId: ids.headA, clanId, branchId: null, type: RoleType.TECH_SUPPORT },
    });
    try {
      const { id } = (await submit('memberA')).body;
      expect((await act('headA', id, 'confirm')).status).toBe(200);
      expect((await act('headA', id, 'accept')).status).toBe(403);
      const headANotified = await prisma.notification.count({
        where: { refId: id, type: 'SUPPORT_TICKET_CONFIRMED', accountId: ids.headA },
      });
      expect(headANotified).toBe(0);
    } finally {
      await prisma.roleAssignment.update({ where: { id: role.id }, data: { validTo: new Date() } });
    }
  });

  it('hai Kỹ thuật viên cùng tiếp nhận: chỉ một người nhận được phiếu', async () => {
    const { id } = (await submit('memberA')).body;
    await act('headA', id, 'confirm');
    const results = await Promise.all([act('tech1', id, 'accept'), act('tech2', id, 'accept')]);
    const winner = results.findIndex((res) => res.status === 200);
    expect(winner).toBeGreaterThanOrEqual(0);
    // Người sau: 409 nếu chạy chồng lên nhau, 403 nếu chạy sau khi phiếu đã có người xử lý
    expect([403, 409]).toContain(results[1 - winner].status);
    const ticket = await prisma.supportTicket.findUniqueOrThrow({ where: { id } });
    expect(ticket.assigneeId).toBe([ids.tech1, ids.tech2][winner]);
    expect(
      await prisma.supportTicketEntry.count({ where: { ticketId: id, action: 'ACCEPTED' } }),
    ).toBe(1);
  });

  it('chỉ tiếp quản được phiếu khi người đang xử lý không còn hoạt động', async () => {
    const { id } = await inProgress();
    const actions = async () =>
      (await call('tech2', 'GET', `/support-tickets/${id}`)).body.availableActions;
    expect(await actions()).toEqual([]);
    expect((await act('tech2', id, 'accept')).status).toBe(403);

    await prisma.account.update({ where: { id: ids.tech1 }, data: { status: 'LOCKED' } });
    try {
      expect(await actions()).toEqual(['accept']);
      expect((await act('tech2', id, 'accept')).status).toBe(200);
    } finally {
      await prisma.account.update({ where: { id: ids.tech1 }, data: { status: 'ACTIVE' } });
    }
    expect((await act('tech1', id, 'resolve', { note: 'x' })).status).toBe(403);
    expect((await act('tech1', id, 'accept')).status).toBe(403);
    expect((await act('tech2', id, 'resolve', { note: 'Xong' })).status).toBe(200);
  });

  it('phân trang: con trỏ sai hoặc ngoài phạm vi trả 400, các trang không trùng không sót', async () => {
    const own = (await submit('memberB', { targetProfileId: undefined })).body.id;
    for (const cursor of ['khong-hop-le', randomUUID(), own]) {
      expect((await call('memberA', 'GET', `/support-tickets?cursor=${cursor}`)).status).toBe(400);
    }
    const all = (await call('memberA', 'GET', '/support-tickets?limit=100')).body.items;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { items: { id: string }[]; nextCursor: string | null } } = await call(
        'memberA',
        'GET',
        `/support-tickets?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.body.items.map((item) => item.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((item: { id: string }) => item.id));
  });

  it('tài khoản cũ chỉ liên kết qua hồ sơ vẫn hiện đúng tên', async () => {
    const { id } = (await submit('memberA')).body;
    const link = await prisma.accountProfileLink.findFirstOrThrow({
      where: { accountId: ids.memberA },
    });
    await prisma.accountProfileLink.delete({ where: { id: link.id } });
    try {
      const view = (await call('headA', 'GET', `/support-tickets/${id}`)).body;
      expect(view.requesterName).toBe('Tên memberA');
      expect(view.entries.map((entry: { actorName: string }) => entry.actorName)).toEqual([
        'Tên memberA',
      ]);
    } finally {
      await prisma.accountProfileLink.create({ data: link });
    }
  });

  it('cần xử lý thêm nhiều lần: người gửi bổ sung, người khác nhận tiếp, lần nào cũng báo', async () => {
    const { id } = await inProgress({ category: 'ACCOUNT_LINK', targetProfileId: undefined });
    for (let round = 0; round < 2; round += 1) {
      expect((await act('tech1', id, 'needs-further', { note: 'Thiếu giấy tờ' })).status).toBe(200);
      expect((await act('memberA', id, 'supplement', { note: 'Đã gửi' })).status).toBe(200);
      expect((await act('tech1', id, 'accept')).status).toBe(200);
    }
    const count = (type: string) => prisma.notification.count({ where: { refId: id, type } });
    expect(await count('SUPPORT_TICKET_NEEDS_FURTHER')).toBe(2);
    expect(await count('SUPPORT_TICKET_SUPPLEMENTED')).toBe(2);
    expect((await act('tech2', id, 'resolve', { note: 'x' })).status).toBe(403);
    // Phiếu chờ bổ sung thì Kỹ thuật viên nào cũng nhận tiếp được
    await act('tech1', id, 'needs-further', { note: 'Chờ thêm' });
    expect((await act('tech2', id, 'accept')).status).toBe(200);
    expect((await act('tech1', id, 'resolve', { note: 'x' })).status).toBe(403);
    expect((await act('tech2', id, 'resolve', { note: 'Xong' })).status).toBe(200);
  });

  it('từ chối cần lý do; phiếu đã kết thúc không thao tác được nữa', async () => {
    const { id } = (await submit('memberA')).body;
    expect((await act('headA', id, 'reject', {})).status).toBe(400);
    expect((await act('headA', id, 'reject', { note: 'Không đủ căn cứ' })).status).toBe(200);
    expect((await act('headA', id, 'confirm')).status).toBe(409);
    expect((await call('tech1', 'GET', `/support-tickets/${id}`)).status).toBe(404);

    const cancelled = (await submit('memberA')).body.id;
    expect((await act('memberA', cancelled, 'cancel')).body.status).toBe('CANCELLED');
    expect((await act('headA', cancelled, 'confirm')).status).toBe(409);
  });

  it('dữ liệu gửi sai bị từ chối; danh sách đúng phạm vi', async () => {
    expect((await submit('memberA', { targetProfileId: undefined })).status).toBe(400);
    expect((await submit('memberA', { targetProfileId: randomUUID() })).status).toBe(400);
    expect((await submit('memberA', { reason: ' ' })).status).toBe(400);
    expect((await submit('tech1')).status).toBe(403);

    const list = async (who: Who, scope: string) =>
      call(who, 'GET', `/support-tickets?scope=${scope}&limit=100`);
    expect((await list('memberA', 'managed')).status).toBe(403);
    expect((await list('headA', 'technical')).status).toBe(403);
    expect((await list('headB', 'managed')).body.items).toEqual([]);
    expect((await list('otherTech', 'technical')).body.items).toEqual([]);
    const technical = (await list('tech1', 'technical')).body.items as Array<{ status: string }>;
    expect(technical.length).toBeGreaterThan(0);
    expect(technical.map((item) => item.status)).not.toContain('PENDING');
    expect((await list('headA', 'managed')).body.items.length).toBeGreaterThan(technical.length);
  });

  it('chỉ sửa fullName trên hồ sơ Đã mất vẫn phát sự kiện đồng bộ lịch giỗ', async () => {
    const deaths: unknown[] = [];
    const unsubscribe = app.get(GenealogyDomainEventBus).onMemberDeceased((event) => {
      deaths.push(event);
    });
    try {
      const ticket = await inProgress();
      const res = await act('tech1', ticket.id, 'profile-correction', {
        fullName: 'Cụ Tổ Đổi Tên',
        note: 'Sửa chính tả họ tên',
        expectedUpdatedAt: ticket.correctableProfile.updatedAt,
      });
      expect(res.status).toBe(200);
      expect(res.body.correctableProfile.fullName).toBe('Cụ Tổ Đổi Tên');
      expect(deaths).toEqual([
        expect.objectContaining({
          profileId: profiles.deceased,
          fullName: 'Cụ Tổ Đổi Tên',
          eventType: 'genealogy.member.death_date_updated',
        }),
      ]);
    } finally {
      unsubscribe();
    }
  });

  it('phiếu khác category PROFILE_DATA không mở profile-correction dù đính kèm hồ sơ Đã mất', async () => {
    const ticket = await inProgress({ category: 'OTHER', targetProfileId: profiles.deceased });
    expect(ticket.availableActions).not.toContain('profile-correction');
    expect(ticket.correctableProfile).toBeNull();
    const res = await act('tech1', ticket.id, 'profile-correction', {
      fullName: 'Sửa ngoài phạm vi',
      note: 'x',
      expectedUpdatedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(403);
  });

  it('bổ sung khi KTV cũ bị thu hồi vai trò sẽ báo cho KTV hoạt động còn lại', async () => {
    const tech1Role = await prisma.roleAssignment.findFirstOrThrow({
      where: { accountId: ids.tech1, clanId, type: RoleType.TECH_SUPPORT },
    });
    const { id } = await inProgress({ category: 'ACCOUNT_LINK', targetProfileId: undefined });
    expect((await act('tech1', id, 'needs-further', { note: 'Cần bổ sung' })).status).toBe(200);
    await prisma.roleAssignment.update({
      where: { id: tech1Role.id },
      data: { validTo: new Date(Date.now() - 1000) },
    });
    try {
      expect((await act('memberA', id, 'supplement', { note: 'Đã bổ sung' })).status).toBe(200);
      const recipients = (
        await prisma.notification.findMany({
          where: { refId: id, type: 'SUPPORT_TICKET_SUPPLEMENTED' },
          select: { accountId: true },
        })
      ).map((row) => row.accountId);
      expect(recipients).toEqual([ids.tech2]);
    } finally {
      await prisma.roleAssignment.update({
        where: { id: tech1Role.id },
        data: { validTo: null },
      });
    }
  });

  it('diễn biến phiếu là chỉ thêm ở CSDL', async () => {
    const entry = await prisma.supportTicketEntry.findFirstOrThrow();
    await expect(
      prisma.supportTicketEntry.update({ where: { id: entry.id }, data: { note: 'sửa' } }),
    ).rejects.toThrow();
    await expect(
      prisma.supportTicketEntry.delete({ where: { id: entry.id } }),
    ).rejects.toThrow();
  });
});
