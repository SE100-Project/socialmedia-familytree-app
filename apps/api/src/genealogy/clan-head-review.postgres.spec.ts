import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AccountStatus, PrismaClient, RoleType, VisibilityScope } from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { acquireTxAdvisoryLock } from './genealogy.helpers';
import { GenealogyModule } from './genealogy.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

type Who = 'clanHead' | 'headA' | 'headB' | 'memberA' | 'memberB';

describePg('Trưởng chi duyệt thay yêu cầu phả hệ của Trưởng họ (ADR-0010)', () => {
  const schema = `test_head_review_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const ids = {} as Record<Who, string>;
  const profiles = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;
  let branchB: string;
  let rootId: string;

  async function call(who: Who, method: string, url: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  const makeProfile = (fullName: string, branchId: string | null, data: object = {}) =>
    prisma.memberProfile.create({
      data: { clanId, branchId, fullName, gender: 'MALE', generation: 3, ...data },
    });

  /** Gửi yêu cầu và trả về bản ghi yêu cầu. */
  async function propose(who: Who, type: string, subjectId: string | undefined, proposed: object) {
    const res = await call(who, 'POST', '/profile-update-requests', {
      type,
      subjectId,
      proposed,
      reason: 'Theo gia phả giấy',
    });
    expect(res.body).toMatchObject({ id: expect.any(String) });
    return res.body as { id: string; branchId: string | null; routing: Record<string, unknown> };
  }

  const editClanLevel = async (who: Who) => {
    const subject = await makeProfile(`Cụ ${randomUUID().slice(0, 6)}`, null);
    const request = await propose(who, 'EDIT_PROFILE', subject.id, { fullName: 'Tên mới' });
    return { subject, request };
  };

  const approve = (who: Who, id: string) =>
    call(who, 'POST', `/profile-update-requests/${id}/approve`, {});

  const listed = async (who: Who, scope: string) =>
    (
      await call(who, 'GET', `/profile-update-requests?scope=${scope}&limit=100`)
    ).body.items.map((item: { id: string }) => item.id) as string[];

  const routingOf = async (who: Who, id: string) =>
    (await call(who, 'GET', `/profile-update-requests/${id}`)).body.routing;

  async function withLocked<T>(who: Who[], run: () => Promise<T>): Promise<T> {
    const where = { id: { in: who.map((key) => ids[key]) } };
    await prisma.account.updateMany({ where, data: { status: AccountStatus.LOCKED } });
    try {
      return await run();
    } finally {
      await prisma.account.updateMany({ where, data: { status: AccountStatus.ACTIVE } });
    }
  }

  async function withRoles<T>(
    where: { type: RoleType; accountId?: { in: string[] } },
    run: () => Promise<T>,
  ): Promise<T> {
    const roles = await prisma.roleAssignment.findMany({ where: { clanId, validTo: null, ...where } });
    const filter = { id: { in: roles.map((role) => role.id) } };
    await prisma.roleAssignment.updateMany({ where: filter, data: { validTo: new Date() } });
    try {
      return await run();
    } finally {
      await prisma.roleAssignment.updateMany({ where: filter, data: { validTo: null } });
    }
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
          load: [() => ({ JWT_ACCESS_SECRET: 'head-review-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        GenealogyModule,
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

    clanId = (await prisma.clan.create({ data: { clanCode: 'HRV', name: 'Họ thử' } })).id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;
    rootId = (await makeProfile('Thủy tổ', null, { generation: 1 })).id;
    await prisma.clan.update({ where: { id: clanId }, data: { rootProfileId: rootId } });

    const jwt = moduleRef.get(JwtService);
    const people: Array<[Who, string | null, RoleType | null]> = [
      ['clanHead', null, RoleType.CLAN_HEAD],
      ['headA', branchA, RoleType.BRANCH_HEAD],
      ['headB', branchB, RoleType.BRANCH_HEAD],
      ['memberA', branchA, null],
      ['memberB', branchB, null],
    ];
    for (const [index, [key, branchId, type]] of people.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `HR${index}`,
          phone: `092000000${index}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      ids[key] = account.id;
      tokens[key] = await jwt.signAsync({ sub: account.id });
      if (type) {
        await prisma.roleAssignment.create({
          data: { accountId: account.id, clanId, branchId, type },
        });
      }
      const profile = await makeProfile(`Tên ${key}`, branchId, { accountId: account.id });
      profiles[key] = profile.id;
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('yêu cầu cấp toàn họ của Trưởng họ: báo mọi Trưởng chi, một người duyệt thay và có ghi vết', async () => {
    const { subject, request } = await editClanLevel('clanHead');
    expect(request.routing).toMatchObject({ routedToRole: 'BRANCH_HEAD', noReviewer: false });
    const notified = await prisma.notification.findMany({ where: { refId: request.id } });
    expect(notified.map((row) => row.accountId).sort()).toEqual([ids.headA, ids.headB].sort());

    // Người gửi không tự duyệt (BR-12), thành viên thường không thấy
    expect((await approve('clanHead', request.id)).status).toBe(400);
    const url = `/profile-update-requests/${request.id}`;
    expect((await call('memberA', 'GET', url)).status).toBe(403);
    expect((await approve('memberA', request.id)).status).toBe(403);

    for (const who of ['headA', 'headB'] as const) {
      expect((await call(who, 'GET', url)).body.routing.routedToRole).toBe('BRANCH_HEAD');
      expect(await listed(who, 'inbox')).toContain(request.id);
      expect(await listed(who, 'all')).toContain(request.id);
    }
    const asked = await call('headB', 'POST', `${url}/messages`, {
      content: 'Cho xin ảnh trang gia phả',
      requestAdditionalInfo: true,
    });
    expect(asked.status).toBeLessThan(300);

    const results = await Promise.all([approve('headA', request.id), approve('headB', request.id)]);
    expect(results.map((res) => (res.status < 300 ? 'ok' : res.status)).sort()).toEqual([409, 'ok']);
    const [winner, loser] =
      results[0].status < 300 ? (['headA', 'headB'] as const) : (['headB', 'headA'] as const);
    expect(
      await prisma.memberProfile.findUniqueOrThrow({ where: { id: subject.id } }),
    ).toMatchObject({ fullName: 'Tên mới', branchId: null });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: request.id, action: 'APPROVE_PROFILE_UPDATE_REQUEST' },
    });
    expect(log.actorId).toBe(ids[winner]);
    expect(log.after).toMatchObject({ reviewedForClanHead: true });

    // Xử lý xong thì chỉ người đã xử lý còn xem được
    expect((await call(winner, 'GET', url)).status).toBe(200);
    expect((await call(loser, 'GET', url)).status).toBe(403);
    expect(await listed(loser, 'all')).not.toContain(request.id);
  });

  it('từ chối thay cũng được, bắt buộc lý do và không đổi hồ sơ', async () => {
    const { subject, request } = await editClanLevel('clanHead');
    const url = `/profile-update-requests/${request.id}/reject`;
    expect((await call('headA', 'POST', url, { reason: ' ' })).status).toBe(400);
    expect((await call('headA', 'POST', url, { reason: 'Sai tên' })).status).toBeLessThan(300);
    const after = await prisma.memberProfile.findUniqueOrThrow({ where: { id: subject.id } });
    expect(after.fullName).toBe(subject.fullName);
  });

  it('yêu cầu của thành viên và yêu cầu thuộc chi đã có Trưởng chi giữ quy tắc cũ', async () => {
    const byMember = (await editClanLevel('memberA')).request;
    expect((await approve('headA', byMember.id)).status).toBe(403);
    expect((await call('headB', 'GET', `/profile-update-requests/${byMember.id}`)).status).toBe(403);
    expect((await approve('clanHead', byMember.id)).status).toBeLessThan(300);

    const inA = await makeProfile('Người chi A', branchA);
    const request = await propose('clanHead', 'EDIT_PROFILE', inA.id, { fullName: 'Sửa' });
    expect(request.branchId).toBe(branchA);
    expect((await approve('headB', request.id)).status).toBe(403);
    expect(await listed('headB', 'inbox')).not.toContain(request.id);

    // Trưởng chi A bị khóa thì không còn ai duyệt: Trưởng chi khác duyệt thay
    await withLocked(['headA'], async () => {
      expect(await listed('headB', 'inbox')).toContain(request.id);
      expect((await approve('headB', request.id)).status).toBeLessThan(300);
    });
  });

  it('Trưởng chi bị khóa tài khoản không được tính là người duyệt khi gửi và khi xem lại', async () => {
    const inA = await makeProfile('Người chi A', branchA);
    const before = await propose('clanHead', 'EDIT_PROFILE', inA.id, { fullName: 'Sửa' });
    expect(before.routing).toMatchObject({ branchId: branchA, routedToRole: 'BRANCH_HEAD' });
    expect(before.routing).not.toHaveProperty('noReviewer');
    expect(await routingOf('clanHead', before.id)).not.toHaveProperty('noReviewer');

    await withLocked(['headA'], async () => {
      const other = await makeProfile('Người chi A khác', branchA);
      const request = await propose('clanHead', 'EDIT_PROFILE', other.id, { fullName: 'Sửa' });
      expect(request.routing).toMatchObject({
        branchId: null,
        escalationReason: 'NO_ACTIVE_BRANCH_HEAD',
        noReviewer: false,
      });
      expect((await routingOf('clanHead', before.id)).noReviewer).toBe(false);
    });
    await withLocked(['headA', 'headB'], async () => {
      const other = await makeProfile('Người chi A khác', branchA);
      const request = await propose('clanHead', 'EDIT_PROFILE', other.id, { fullName: 'Sửa' });
      expect(request.routing).toMatchObject({ branchId: null, noReviewer: true });
      // Yêu cầu gửi từ trước khi Trưởng chi bị khóa cũng phải báo
      expect((await routingOf('clanHead', before.id)).noReviewer).toBe(true);
    });
  });

  it('bổ nhiệm Trưởng chi xong trong lúc Trưởng chi khác đang duyệt thay: bị từ chối', async () => {
    const inA = await makeProfile('Người chi A', branchA);
    const request = await propose('clanHead', 'EDIT_PROFILE', inA.id, { fullName: 'Sửa' });
    await withRoles({ type: RoleType.BRANCH_HEAD, accountId: { in: [ids.headA] } }, async () => {
      expect(await listed('headB', 'inbox')).toContain(request.id);
      let pending!: ReturnType<typeof approve>;
      const appointed = await prisma.$transaction(
        async (tx) => {
          await acquireTxAdvisoryLock(tx, 'branch_head', clanId);
          const role = await tx.roleAssignment.create({
            data: { accountId: ids.memberA, clanId, branchId: branchA, type: RoleType.BRANCH_HEAD },
          });
          pending = approve('headB', request.id);
          for (let i = 0, waiting = 0; waiting === 0; i += 1) {
            if (i > 100) throw new Error('Thao tác duyệt không đợi khóa bổ nhiệm');
            await new Promise((resolve) => setTimeout(resolve, 30));
            const [row] = await tx.$queryRaw<Array<{ count: number }>>`
              SELECT COUNT(*)::int AS "count" FROM pg_stat_activity
              WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
            waiting = row.count;
          }
          return role;
        },
        { timeout: 10_000 },
      );
      try {
        expect((await pending).status).toBe(403);
        expect((await approve('memberA', request.id)).status).toBeLessThan(300);
      } finally {
        await prisma.roleAssignment.delete({ where: { id: appointed.id } });
      }
    });
  });

  it('chưa có Trưởng chi: báo rõ chưa có người duyệt, bổ nhiệm xong thì duyệt được', async () => {
    const request = await withRoles({ type: RoleType.BRANCH_HEAD }, async () => {
      const created = (await editClanLevel('clanHead')).request;
      expect(created.routing.noReviewer).toBe(true);
      const url = `/profile-update-requests/${created.id}`;
      expect((await call('clanHead', 'GET', url)).body.routing.noReviewer).toBe(true);
      expect((await approve('headA', created.id)).status).toBe(403);
      return created;
    });
    const mine = await call('clanHead', 'GET', '/profile-update-requests?scope=mine&limit=100');
    const item = mine.body.items.find((row: { id: string }) => row.id === request.id);
    expect(item.routing).toMatchObject({ routedToRole: 'BRANCH_HEAD', noReviewer: false });
    expect((await approve('headA', request.id)).status).toBeLessThan(300);
  });

  it('có Trưởng họ mới thì Trưởng chi không duyệt thay nữa', async () => {
    const { request } = await editClanLevel('clanHead');
    await withRoles({ type: RoleType.CLAN_HEAD }, async () => {
      const successor = await prisma.roleAssignment.create({
        data: { accountId: ids.memberB, clanId, type: RoleType.CLAN_HEAD },
      });
      try {
        expect((await approve('headA', request.id)).status).toBe(403);
        expect(await listed('headA', 'inbox')).not.toContain(request.id);
        expect((await approve('memberB', request.id)).status).toBeLessThan(300);
      } finally {
        await prisma.roleAssignment.delete({ where: { id: successor.id } });
      }
    });
  });

  it('báo mất một Trưởng chi do Trưởng họ gửi: chính người đó không xử lý, Trưởng chi khác duyệt', async () => {
    const extra = await prisma.account.create({
      data: { accountCode: 'HR9', phone: '0920000009', passwordHash: 'x' },
    });
    const branchC = await prisma.branch.create({ data: { clanId, name: 'Chi C' } });
    const profile = await makeProfile('Trưởng chi C', branchC.id, { accountId: extra.id });
    await prisma.roleAssignment.create({
      data: { accountId: extra.id, clanId, branchId: branchC.id, type: RoleType.BRANCH_HEAD },
    });
    const request = await propose('clanHead', 'MARK_DECEASED', profile.id, {
      deathDate: '2026-01-05',
      deathCalendar: 'SOLAR',
    });
    expect(request.branchId).toBeNull();
    expect(request.routing.noReviewer).toBe(false);
    const notified = await prisma.notification.findMany({ where: { refId: request.id } });
    expect(notified.map((row) => row.accountId).sort()).toEqual([ids.headA, ids.headB].sort());
    tokens.memberA = await app.get(JwtService).signAsync({ sub: extra.id });
    try {
      expect((await approve('memberA', request.id)).status).toBe(400);
      const url = `/profile-update-requests/${request.id}/reject`;
      expect((await call('memberA', 'POST', url, { reason: 'Tôi còn sống' })).status).toBe(400);
    } finally {
      tokens.memberA = await app.get(JwtService).signAsync({ sub: ids.memberA });
    }
    // Chỉ còn đúng người được báo mất thì coi như chưa có người duyệt
    await withLocked(['headA', 'headB'], async () => {
      expect((await routingOf('clanHead', request.id)).noReviewer).toBe(true);
    });
    expect((await routingOf('clanHead', request.id)).noReviewer).toBe(false);
    expect((await approve('headA', request.id)).status).toBeLessThan(300);
    expect(await prisma.account.findUniqueOrThrow({ where: { id: extra.id } })).toMatchObject({
      status: AccountStatus.LOCKED,
    });
  });

  it('báo mất Trưởng chi duy nhất: không ai được báo duyệt và báo rõ chưa có người duyệt', async () => {
    await withLocked(['headB'], async () => {
      const request = await propose('clanHead', 'MARK_DECEASED', profiles.headA, {
        deathDate: '2026-01-05',
        deathCalendar: 'SOLAR',
      });
      expect(request.routing).toMatchObject({ branchId: null, noReviewer: true });
      expect(await prisma.notification.count({ where: { refId: request.id } })).toBe(0);
      await call('clanHead', 'POST', `/profile-update-requests/${request.id}/cancel`);
    });
  });

  it('thêm cha/mẹ cho gốc cây: Trưởng họ đề nghị thì Trưởng chi duyệt được, thành viên đề nghị thì không', async () => {
    const newRoot = {
      operation: 'CREATE_PROFILE',
      profile: { fullName: 'Cụ thân sinh', gender: 'MALE' },
      relationType: 'PARENT_CHILD',
      relationDirection: 'NEW_TO_SUBJECT',
    };
    const byMember = await propose('memberA', 'ADD_RELATIVE', rootId, newRoot);
    expect((await approve('headA', byMember.id)).status).toBe(403);
    await call('memberA', 'POST', `/profile-update-requests/${byMember.id}/cancel`);

    const request = await propose('clanHead', 'ADD_RELATIVE', rootId, newRoot);
    const res = await approve('headA', request.id);
    expect(res.status).toBeLessThan(300);
    const clan = await prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
    expect(clan.rootProfileId).toBe(res.body.applied.profile.id);
  });

  it('trường riêng tư: người duyệt thay không thấy thì không lộ giá trị đề nghị và không duyệt được', async () => {
    const owner = await prisma.account.create({
      data: { accountCode: 'HR8', phone: '0920000008', passwordHash: 'x' },
    });
    const subject = await makeProfile('Người kín tiếng', branchA, { accountId: owner.id });
    await prisma.privacySetting.create({
      data: { profileId: subject.id, birthDateScope: VisibilityScope.BRANCH },
    });
    // Chuyển chi nên yêu cầu thuộc cấp toàn họ
    const request = await propose('clanHead', 'EDIT_PROFILE', subject.id, {
      branchId: branchB,
      birthDate: '1990-02-03',
    });
    expect(request.branchId).toBeNull();
    const url = `/profile-update-requests/${request.id}`;
    const seenByB = (await call('headB', 'GET', url)).body.proposed;
    expect(seenByB).toMatchObject({ branchId: branchB });
    expect(seenByB).not.toHaveProperty('birthDate');
    expect((await approve('headB', request.id)).status).toBe(403);
    expect((await call('headA', 'GET', url)).body.proposed.birthDate).toContain('1990-02-03');
    expect((await approve('headA', request.id)).status).toBeLessThan(300);
  });

  it('trường riêng tư của chính Trưởng họ: người duyệt thay thấy giá trị mới, không thấy giá trị cũ', async () => {
    await prisma.memberProfile.update({
      where: { id: profiles.clanHead },
      data: { birthDate: new Date('1950-05-06') },
    });
    await prisma.privacySetting.create({
      data: { profileId: profiles.clanHead, birthDateScope: VisibilityScope.PRIVATE },
    });
    const request = await propose('clanHead', 'EDIT_PROFILE', profiles.clanHead, {
      birthDate: '1951-05-06',
    });
    const seen = (await call('headB', 'GET', `/profile-update-requests/${request.id}`)).body;
    expect(seen.proposed.birthDate).toContain('1951-05-06');
    expect(JSON.stringify(seen.before)).not.toContain('1950-05-06');
    expect((await approve('headB', request.id)).status).toBeLessThan(300);
  });
});
