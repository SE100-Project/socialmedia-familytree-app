import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberStatus,
  NotificationChannel,
  PrismaClient,
  RelationType,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { EventsModule } from '../events/events.module';
import { MailTransport } from '../notifications/mail.transport';
import { NotificationService } from '../notifications/notification.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from '../notifications/notification.types';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  GENEALOGY_DOMAIN_EVENT_BUS,
  GenealogyDomainEventBus,
  MemberDeceasedEvent,
} from './death-record.events';
import { GenealogyModule } from './genealogy.module';
import { ANONYMOUS_PROFILE_NAME } from './profile-privacy.mapper';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('Kế nhiệm Trưởng họ & điều kiện tiên quyết UC-14 trên PostgreSQL (B2-12 / UC-09)', () => {
  const schema = `test_succession_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const deathEvents: MemberDeceasedEvent[] = [];
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let jwt: JwtService;
  let mailTransportMock: { isConfigured: jest.Mock; send: jest.Mock };

  async function call(token: string, method: string, url: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  /** Vai trò, hồ sơ và quan hệ của dòng họ, để so trước và sau một thao tác */
  async function snapshotClan(clanId: string) {
    const [roles, profiles, relationships] = await Promise.all([
      prisma.roleAssignment.findMany({ where: { clanId }, orderBy: { id: 'asc' } }),
      prisma.memberProfile.findMany({
        where: { clanId },
        orderBy: { id: 'asc' },
        select: { id: true, status: true, generation: true, deathDate: true },
      }),
      prisma.relationship.findMany({ where: { from: { clanId } }, orderBy: { id: 'asc' } }),
    ]);
    return { roles, profiles, relationships };
  }

  /** Cho bước cuối của transaction chuyển quyền hỏng một lần, sau khi thông báo đã được ghi */
  function failOnceAfterNotifying() {
    const notifications = app.get(NotificationService, { strict: false });
    const original = notifications.notifyInTx.bind(notifications);
    return jest.spyOn(notifications, 'notifyInTx').mockImplementationOnce(async (tx, input) => {
      const { created } = await original(tx, input);
      expect(created).toBeGreaterThan(0);
      throw new Error('Lỗi giả lập trước khi commit');
    });
  }

  let seq = 0;
  async function createClanFixture(opts: {
    branchCount: number;
    activeHeadBranches?: number[];
    clanHeadIsDeceased?: boolean;
    clanHeadAlsoHeadsBranchIdx?: number;
  }) {
    seq += 1;
    const tag = `S${seq}`;
    const clan = await prisma.clan.create({
      data: { clanCode: `${tag}-${randomUUID().slice(0, 5)}`, name: `Dòng họ ${tag}` },
    });

    const mkAcc = async (
      label: string,
      status: AccountStatus = AccountStatus.ACTIVE,
      email?: string,
    ) => {
      const n = String(++seq).padStart(3, '0');
      const acc = await prisma.account.create({
        data: {
          accountCode: `${label}${n}${randomUUID().slice(0, 4)}`.toUpperCase(),
          phone: `095${n}${Math.floor(Math.random() * 9000 + 1000)}`,
          email: email ?? null,
          passwordHash: 'x',
          status,
        },
      });
      return { acc, token: await jwt.signAsync({ sub: acc.id }) };
    };

    const mkProfile = async (
      accId: string | null,
      branchId: string | null,
      fullName: string,
      status: MemberStatus = MemberStatus.ALIVE,
    ) => {
      const profile = await prisma.memberProfile.create({
        data: {
          clanId: clan.id,
          branchId,
          accountId: accId,
          fullName,
          gender: Gender.MALE,
          generation: 2,
          status,
          ...(status === MemberStatus.DECEASED
            ? { deathDate: new Date('2025-01-01T00:00:00.000Z'), deathCalendar: CalendarType.SOLAR }
            : {}),
        },
      });
      if (accId) {
        await prisma.accountProfileLink.create({
          data: { accountId: accId, clanId: clan.id, profileId: profile.id },
        });
      }
      return profile;
    };

    const branches: string[] = [];
    for (let i = 0; i < opts.branchCount; i += 1) {
      const br = await prisma.branch.create({
        data: { clanId: clan.id, name: `Chi ${i + 1} (${tag})` },
      });
      branches.push(br.id);
    }

    const tech = await mkAcc('KTV');
    await prisma.roleAssignment.create({
      data: {
        accountId: tech.acc.id,
        clanId: clan.id,
        branchId: null,
        type: RoleType.TECH_SUPPORT,
      },
    });

    const oldHead = await mkAcc(
      'CH',
      opts.clanHeadIsDeceased ? AccountStatus.LOCKED : AccountStatus.ACTIVE,
      `old_head_${seq}@example.com`,
    );
    const oldHeadBranch =
      opts.clanHeadAlsoHeadsBranchIdx !== undefined
        ? branches[opts.clanHeadAlsoHeadsBranchIdx]
        : (branches[0] ?? null);
    const oldHeadProfile = await mkProfile(
      oldHead.acc.id,
      oldHeadBranch,
      'Trưởng Họ Cũ',
      opts.clanHeadIsDeceased ? MemberStatus.DECEASED : MemberStatus.ALIVE,
    );
    await prisma.roleAssignment.create({
      data: {
        accountId: oldHead.acc.id,
        clanId: clan.id,
        branchId: null,
        type: RoleType.CLAN_HEAD,
        validTo: opts.clanHeadIsDeceased ? new Date('2025-01-02T00:00:00.000Z') : null,
      },
    });
    if (opts.clanHeadAlsoHeadsBranchIdx !== undefined) {
      await prisma.roleAssignment.create({
        data: {
          accountId: oldHead.acc.id,
          clanId: clan.id,
          branchId: branches[opts.clanHeadAlsoHeadsBranchIdx],
          type: RoleType.BRANCH_HEAD,
          validTo: null,
        },
      });
    }

    const branchHeads: Array<{ branchId: string; acc: typeof oldHead.acc; token: string; profile: typeof oldHeadProfile }> = [];
    for (const idx of opts.activeHeadBranches ?? []) {
      const branchId = branches[idx];
      const bh = await mkAcc(`BH${idx}`, AccountStatus.ACTIVE, `bh_${seq}_${idx}@example.com`);
      const bhProfile = await mkProfile(bh.acc.id, branchId, `Trưởng Chi ${idx + 1}`);
      await prisma.roleAssignment.create({
        data: {
          accountId: bh.acc.id,
          clanId: clan.id,
          branchId,
          type: RoleType.BRANCH_HEAD,
        },
      });
      branchHeads.push({ branchId, acc: bh.acc, token: bh.token, profile: bhProfile });
    }

    const successor = await mkAcc('SC', AccountStatus.ACTIVE, `succ_${seq}@example.com`);
    const successorProfile = await mkProfile(
      successor.acc.id,
      branches[0] ?? null,
      'Người Kế Nhiệm',
    );

    return { clan, branches, tech, oldHead, oldHeadProfile, branchHeads, successor, successorProfile, mkAcc, mkProfile };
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
    mailTransportMock = { isConfigured: jest.fn(() => true), send: jest.fn(async () => undefined) };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'succession-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        NotificationsModule,
        GenealogyModule,
        EventsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(MailTransport)
      .useValue(mailTransportMock)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    jwt = moduleRef.get(JwtService);

    const bus = moduleRef.get<GenealogyDomainEventBus>(GENEALOGY_DOMAIN_EVENT_BUS);
    bus.onMemberDeceased((ev) => {
      deathEvents.push(ev);
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('T09-1, T09-2, T09-8: chặn Trưởng họ còn ALIVE (409), ứng viên chưa liên kết/bị khóa, KTV dòng họ khác (403)', async () => {
    const f = await createClanFixture({ branchCount: 2, activeHeadBranches: [0, 1] });
    const other = await createClanFixture({ branchCount: 1, activeHeadBranches: [0] });

    // T09-8: KTV dòng họ khác -> 403
    expect(
      (
        await call(other.tech.token, 'POST', `/clans/${f.clan.id}/transfer-clan-head`, {
          successorProfileId: f.successorProfile.id,
          agreedBranchIds: f.branches,
        })
      ).status,
    ).toBe(403);

    // T09-1: Trưởng họ cũ còn ALIVE -> 409
    expect(
      (
        await call(f.tech.token, 'POST', `/clans/${f.clan.id}/transfer-clan-head`, {
          successorProfileId: f.successorProfile.id,
          agreedBranchIds: f.branches,
        })
      ).status,
    ).toBe(409);

    // T09-2: ứng viên chưa liên kết tài khoản / bị khóa -> 400
    const fDead = await createClanFixture({
      branchCount: 2,
      activeHeadBranches: [0, 1],
      clanHeadIsDeceased: true,
    });
    const unlinkedProfile = await fDead.mkProfile(null, fDead.branches[0], 'Chưa có tài khoản');
    const lockedAcc = await fDead.mkAcc('LK', AccountStatus.LOCKED);
    const lockedProfile = await fDead.mkProfile(lockedAcc.acc.id, fDead.branches[0], 'Bị khóa');

    expect(
      (
        await call(fDead.tech.token, 'POST', `/clans/${fDead.clan.id}/transfer-clan-head`, {
          successorProfileId: unlinkedProfile.id,
          agreedBranchIds: fDead.branches,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(fDead.tech.token, 'POST', `/clans/${fDead.clan.id}/transfer-clan-head`, {
          successorProfileId: lockedProfile.id,
          agreedBranchIds: fDead.branches,
        })
      ).status,
    ).toBe(400);
  });

  it('T09-3, T09-4, T09-5, T09-9, T09-12: ngưỡng >50%, chi khuyết không tính mẫu số, khử trùng/chặn chi sai, gửi thông báo', async () => {
    // 4 chi đều có Trưởng chi -> 2/4 = 50% bị chặn (T09-3), 3/4 thành công (T09-4)
    const f4 = await createClanFixture({
      branchCount: 4,
      activeHeadBranches: [0, 1, 2, 3],
      clanHeadIsDeceased: true,
    });
    expect(
      (
        await call(f4.tech.token, 'POST', `/clans/${f4.clan.id}/transfer-clan-head`, {
          successorProfileId: f4.successorProfile.id,
          agreedBranchIds: [f4.branches[0], f4.branches[1]],
        })
      ).status,
    ).toBe(409);

    // T09-9: chi lặp lại chỉ tính 1 ý kiến (2 chi lặp lại thành 3 phần tử vẫn là 2/4 -> 409)
    expect(
      (
        await call(f4.tech.token, 'POST', `/clans/${f4.clan.id}/transfer-clan-head`, {
          successorProfileId: f4.successorProfile.id,
          agreedBranchIds: [f4.branches[0], f4.branches[0], f4.branches[1]],
        })
      ).status,
    ).toBe(409);

    // T09-9: chi của dòng họ khác -> 400, kể cả khi số chi hợp lệ đã quá nửa; vai trò không đổi
    const otherClan = await createClanFixture({ branchCount: 1, activeHeadBranches: [0] });
    const beforeForeignBranch = await snapshotClan(f4.clan.id);
    expect(
      (
        await call(f4.tech.token, 'POST', `/clans/${f4.clan.id}/transfer-clan-head`, {
          successorProfileId: f4.successorProfile.id,
          agreedBranchIds: [...f4.branches.slice(0, 3), otherClan.branches[0]],
        })
      ).status,
    ).toBe(400);
    expect(await snapshotClan(f4.clan.id)).toEqual(beforeForeignBranch);

    // T09-4 & T09-12: 3/4 thành công, có AuditLog và thông báo cho kế nhiệm + Trưởng chi
    const ok = await call(f4.tech.token, 'POST', `/clans/${f4.clan.id}/transfer-clan-head`, {
      successorProfileId: f4.successorProfile.id,
      agreedBranchIds: [f4.branches[0], f4.branches[1], f4.branches[2]],
      evidenceNote: 'Biên bản đồng thuận 3/4 chi',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.mode).toBe('BRANCH_HEAD_CONSENSUS');
    expect(ok.body.agreedBranchIds).toHaveLength(3);
    const transferAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: ok.body.newClanHeadRoleId, action: 'TRANSFER_CLAN_HEAD' },
    });
    expect(transferAudit).toMatchObject({
      actorId: f4.tech.acc.id,
      reason: 'Biên bản đồng thuận 3/4 chi',
      after: { denominator: 4, agreedBranchIds: f4.branches.slice(0, 3) },
    });

    const notifs = await prisma.notification.findMany({
      where: {
        refType: NOTIFICATION_REF_TYPES.ROLE_ASSIGNMENT,
        refId: ok.body.newClanHeadRoleId,
        type: NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED,
        channel: NotificationChannel.IN_APP,
      },
    });
    expect(notifs).toHaveLength(5); // 1 kế nhiệm + 4 Trưởng chi
    expect(notifs.every((n) => !n.content.includes('Biên bản đồng thuận'))).toBe(true);

    // T09-5 & T09-9: 5 chi nhưng chỉ 3 chi có Trưởng chi -> 2/3 thành công; truyền chi khuyết -> 400
    const f5 = await createClanFixture({
      branchCount: 5,
      activeHeadBranches: [0, 1, 2],
      clanHeadIsDeceased: true,
    });
    expect(
      (
        await call(f5.tech.token, 'POST', `/clans/${f5.clan.id}/transfer-clan-head`, {
          successorProfileId: f5.successorProfile.id,
          agreedBranchIds: [f5.branches[0], f5.branches[3]],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(f5.tech.token, 'POST', `/clans/${f5.clan.id}/transfer-clan-head`, {
          successorProfileId: f5.successorProfile.id,
          agreedBranchIds: [f5.branches[0], f5.branches[1]],
        })
      ).status,
    ).toBe(200);
  });

  it('T09-7 & T09-10: chuyển quyền đồng thời chỉ 1 thành công; người kế nhiệm là Trưởng chi được đóng BRANCH_HEAD', async () => {
    const f = await createClanFixture({
      branchCount: 2,
      activeHeadBranches: [0, 1],
      clanHeadIsDeceased: true,
    });
    await prisma.relationship.create({
      data: {
        type: RelationType.PARENT_CHILD,
        fromId: f.oldHeadProfile.id,
        toId: f.successorProfile.id,
      },
    });
    const before = await snapshotClan(f.clan.id);
    const [r1, r2] = await Promise.all([
      call(f.tech.token, 'POST', `/clans/${f.clan.id}/transfer-clan-head`, {
        successorProfileId: f.branchHeads[0].profile.id,
        agreedBranchIds: [f.branches[0], f.branches[1]],
      }),
      call(f.tech.token, 'POST', `/clans/${f.clan.id}/transfer-clan-head`, {
        successorProfileId: f.branchHeads[1].profile.id,
        agreedBranchIds: [f.branches[0], f.branches[1]],
      }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    const winner = r1.status === 200 ? r1.body : r2.body;
    expect(winner.denominator).toBe(2);
    expect(winner.closedSuccessorBranchHeadRoleIds).toHaveLength(1);

    const activeHeads = await prisma.roleAssignment.findMany({
      where: { clanId: f.clan.id, type: RoleType.CLAN_HEAD, validTo: null },
    });
    expect(activeHeads).toHaveLength(1);
    const after = await snapshotClan(f.clan.id);
    expect(after.profiles).toEqual(before.profiles);
    expect(after.relationships).toEqual(before.relationships);
  });

  it('T09-11, T09-13, T09-14: luồng UC-14 ghi nhận qua đời Trưởng họ (duyệt bởi Trưởng chi, chặn Trưởng chi duy nhất tự tạo, lọc thông báo ACTIVE)', async () => {
    // T09-13: chỉ có 1 Trưởng chi -> Trưởng chi tự tạo bị 409; thành viên khác tạo thì duyệt được
    const f1 = await createClanFixture({ branchCount: 1, activeHeadBranches: [0] });
    const member = await f1.mkAcc('MB');
    await f1.mkProfile(member.acc.id, f1.branches[0], 'Thành viên thường');

    expect(
      (
        await call(f1.branchHeads[0].token, 'POST', '/profile-update-requests/death-records', {
          profileId: f1.oldHeadProfile.id,
          deathDate: '2025-12-01',
          deathCalendar: CalendarType.SOLAR,
          reason: 'Thử tự tạo',
        })
      ).status,
    ).toBe(409);

    const createdReq = await call(member.token, 'POST', '/profile-update-requests/death-records', {
      profileId: f1.oldHeadProfile.id,
      deathDate: '2025-12-01',
      deathCalendar: CalendarType.SOLAR,
      reason: 'Báo tin Trưởng họ qua đời',
    });
    expect(createdReq.status).toBe(201);

    // T09-11: Trưởng chi duyệt -> hồ sơ DECEASED, tài khoản LOCKED, CLAN_HEAD đóng validTo -> UC-09 chạy được
    const approved = await call(
      f1.branchHeads[0].token,
      'POST',
      `/profile-update-requests/${createdReq.body.id}/approve`,
      { reason: 'Đã xác minh' },
    );
    expect(approved.status).toBe(200);
    const oldHeadAccAfter = await prisma.account.findUniqueOrThrow({
      where: { id: f1.oldHead.acc.id },
    });
    expect(oldHeadAccAfter.status).toBe(AccountStatus.LOCKED);
    const oldHeadRoleAfter = await prisma.roleAssignment.findFirstOrThrow({
      where: { clanId: f1.clan.id, accountId: f1.oldHead.acc.id, type: RoleType.CLAN_HEAD },
    });
    expect(oldHeadRoleAfter.validTo).not.toBeNull();

    const transferred = await call(
      f1.tech.token,
      'POST',
      `/clans/${f1.clan.id}/transfer-clan-head`,
      {
        successorProfileId: f1.successorProfile.id,
        agreedBranchIds: [f1.branches[0]],
      },
    );
    expect(transferred.status).toBe(200);

    // T09-14: nhiều Trưởng chi, 1 bị LOCKED -> chỉ Trưởng chi ACTIVE khác người tạo nhận thông báo
    const fMulti = await createClanFixture({ branchCount: 3, activeHeadBranches: [0, 1, 2] });
    await prisma.account.update({
      where: { id: fMulti.branchHeads[2].acc.id },
      data: { status: AccountStatus.LOCKED },
    });
    const multiReq = await call(
      fMulti.branchHeads[0].token,
      'POST',
      '/profile-update-requests/death-records',
      {
        profileId: fMulti.oldHeadProfile.id,
        deathDate: '2025-12-01',
        deathCalendar: CalendarType.SOLAR,
        reason: 'Báo tin',
      },
    );
    expect(multiReq.status).toBe(201);
    const notifiedBranchHeads = await prisma.notification.findMany({
      where: {
        refId: multiReq.body.id,
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
        channel: NotificationChannel.IN_APP,
      },
    });
    expect(notifiedBranchHeads.map((n) => n.accountId)).toEqual([fMulti.branchHeads[1].acc.id]);
  });

  it('T09-6, T09-15..T09-20: nhánh ngoại lệ fallbackNoBranchHeads (mẫu số = 0, ghi nhận qua đời, phát event 1 lần, lọc người nhận ALIVE + ACTIVE)', async () => {
    // T09-16: còn Trưởng chi -> không cho dùng fallback (400)
    const fWithHead = await createClanFixture({
      branchCount: 1,
      activeHeadBranches: [0],
      clanHeadIsDeceased: true,
    });
    expect(
      (
        await call(fWithHead.tech.token, 'POST', `/clans/${fWithHead.clan.id}/transfer-clan-head`, {
          successorProfileId: fWithHead.successorProfile.id,
          fallbackNoBranchHeads: true,
          evidenceNote: 'Biên bản',
        })
      ).status,
    ).toBe(400);

    // T09-6 & T09-18: mẫu số = 0 -> không gửi cờ trả 409 hướng dẫn nhánh ngoại lệ; thiếu evidenceNote/deathDate hoặc gửi kèm agreedBranchIds trả 400
    const f0 = await createClanFixture({
      branchCount: 1,
      activeHeadBranches: [],
      clanHeadAlsoHeadsBranchIdx: 0,
    });
    const noFlagRes = await call(
      f0.tech.token,
      'POST',
      `/clans/${f0.clan.id}/transfer-clan-head`,
      {
        successorProfileId: f0.successorProfile.id,
      },
    );
    expect(noFlagRes.status).toBe(409);
    expect(String(noFlagRes.body.message)).toContain('fallbackNoBranchHeads');
    expect(
      (
        await call(f0.tech.token, 'POST', `/clans/${f0.clan.id}/transfer-clan-head`, {
          successorProfileId: f0.successorProfile.id,
          fallbackNoBranchHeads: true,
          evidenceNote: 'Biên bản họp họ số 01',
          agreedBranchIds: [f0.branches[0]],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(f0.tech.token, 'POST', `/clans/${f0.clan.id}/transfer-clan-head`, {
          successorProfileId: f0.successorProfile.id,
          fallbackNoBranchHeads: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(f0.tech.token, 'POST', `/clans/${f0.clan.id}/transfer-clan-head`, {
          successorProfileId: f0.successorProfile.id,
          fallbackNoBranchHeads: true,
          evidenceNote: 'Biên bản họp họ số 01',
        })
      ).status,
    ).toBe(400);

    // Chuẩn bị tập người nhận T09-20
    const aliveMember = await f0.mkAcc('AM', AccountStatus.ACTIVE, `alive_${seq}@example.com`);
    await f0.mkProfile(aliveMember.acc.id, f0.branches[0], 'Thành viên sống', MemberStatus.ALIVE);
    const lockedMember = await f0.mkAcc('LM', AccountStatus.LOCKED, `locked_${seq}@example.com`);
    await f0.mkProfile(lockedMember.acc.id, f0.branches[0], 'Thành viên bị khóa', MemberStatus.ALIVE);
    const removedMember = await f0.mkAcc('RM', AccountStatus.ACTIVE, `removed_${seq}@example.com`);
    await f0.mkProfile(removedMember.acc.id, f0.branches[0], 'Thành viên đã xóa', MemberStatus.REMOVED);

    const eventsBefore = deathEvents.length;
    const okFallback = await call(
      f0.tech.token,
      'POST',
      `/clans/${f0.clan.id}/transfer-clan-head`,
      {
        successorProfileId: f0.successorProfile.id,
        fallbackNoBranchHeads: true,
        evidenceNote: 'BIEN_BAN_MAT_01',
        deathDate: '2025-12-01',
        deathCalendar: CalendarType.SOLAR,
      },
    );
    expect(okFallback.status).toBe(200);
    expect(okFallback.body).toMatchObject({
      mode: 'NO_ACTIVE_BRANCH_HEADS_FALLBACK',
      oldClanHeadMarkedDeceased: true,
    });
    // T09-17: phát đúng 1 sự kiện genealogy.member.deceased
    expect(deathEvents.length).toBe(eventsBefore + 1);

    // T09-19: cả CLAN_HEAD và BRANCH_HEAD của Trưởng họ cũ đều được đóng
    const oldRolesOpen = await prisma.roleAssignment.count({
      where: { clanId: f0.clan.id, accountId: f0.oldHead.acc.id, validTo: null },
    });
    expect(oldRolesOpen).toBe(0);

    // T09-20: chỉ thành viên ALIVE + ACTIVE (gồm successor), không gồm LOCKED, REMOVED, oldHead, KTV
    const inAppNotifs = await prisma.notification.findMany({
      where: {
        refId: okFallback.body.newClanHeadRoleId,
        type: NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED,
        channel: NotificationChannel.IN_APP,
      },
    });
    expect(inAppNotifs.map((n) => n.accountId).sort()).toEqual(
      [f0.successor.acc.id, aliveMember.acc.id].sort(),
    );
    expect(inAppNotifs.every((n) => !n.content.includes('BIEN_BAN_MAT_01'))).toBe(true);

    const emailNotifs = await prisma.notification.findMany({
      where: {
        refId: okFallback.body.newClanHeadRoleId,
        type: NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED,
        channel: NotificationChannel.EMAIL,
      },
    });
    expect(emailNotifs.map((n) => n.accountId).sort()).toEqual(
      [f0.successor.acc.id, aliveMember.acc.id].sort(),
    );

    // T09-15: hồ sơ Trưởng họ cũ đã DECEASED -> không phát lại genealogy.member.deceased
    const fDead0 = await createClanFixture({
      branchCount: 0,
      activeHeadBranches: [],
      clanHeadIsDeceased: true,
    });
    const eventsBeforeDead = deathEvents.length;
    const okDeadFallback = await call(
      fDead0.tech.token,
      'POST',
      `/clans/${fDead0.clan.id}/transfer-clan-head`,
      {
        successorProfileId: fDead0.successorProfile.id,
        fallbackNoBranchHeads: true,
        evidenceNote: 'Biên bản họp họ không có chi',
      },
    );
    expect(okDeadFallback.status).toBe(200);
    expect(okDeadFallback.body.oldClanHeadMarkedDeceased).toBe(false);
    expect(deathEvents.length).toBe(eventsBeforeDead);
    const fallbackAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: okDeadFallback.body.newClanHeadRoleId, action: 'TRANSFER_CLAN_HEAD' },
    });
    expect(fallbackAudit).toMatchObject({
      reason: 'Biên bản họp họ không có chi',
      after: { mode: 'NO_ACTIVE_BRANCH_HEADS_FALLBACK' },
    });

    // Dòng họ chỉ có 1 Trưởng chi nhưng tài khoản bị LOCKED -> mẫu số = 0, không bị bế tắc với UC-14
    const fLockedBh = await createClanFixture({
      branchCount: 1,
      activeHeadBranches: [0],
    });
    await prisma.account.update({
      where: { id: fLockedBh.branchHeads[0].acc.id },
      data: { status: AccountStatus.LOCKED },
    });
    const ctx = await call(
      fLockedBh.tech.token,
      'GET',
      `/clans/${fLockedBh.clan.id}/succession-context`,
    );
    expect(ctx.status).toBe(200);
    expect(ctx.body.activeBranchHeadCount).toBe(0);
    expect(ctx.body.requiresFallback).toBe(true);

    const okLockedFallback = await call(
      fLockedBh.tech.token,
      'POST',
      `/clans/${fLockedBh.clan.id}/transfer-clan-head`,
      {
        successorProfileId: fLockedBh.successorProfile.id,
        fallbackNoBranchHeads: true,
        evidenceNote: 'Biên bản họp họ khi Trưởng chi duy nhất bị khóa',
        deathDate: '2025-12-01',
        deathCalendar: CalendarType.SOLAR,
      },
    );
    expect(okLockedFallback.status).toBe(200);
    expect(okLockedFallback.body.mode).toBe('NO_ACTIVE_BRANCH_HEADS_FALLBACK');
    expect(okLockedFallback.body.oldClanHeadMarkedDeceased).toBe(true);
  });

  it('T09-12 & T09-17: lỗi trước khi commit thì hoàn tác hết, làm lại thì ghi nhận qua đời và có lịch giỗ', async () => {
    const consensus = await createClanFixture({
      branchCount: 1,
      activeHeadBranches: [0],
      clanHeadIsDeceased: true,
    });
    const fallback = await createClanFixture({ branchCount: 1, activeHeadBranches: [] });
    const cases = [
      { f: consensus, body: { agreedBranchIds: consensus.branches } },
      {
        f: fallback,
        body: {
          fallbackNoBranchHeads: true,
          evidenceNote: 'Biên bản họp họ',
          deathDate: '2025-12-01',
          deathCalendar: CalendarType.SOLAR,
        },
      },
    ];
    const eventsBefore = deathEvents.length;

    for (const { f, body } of cases) {
      const recipients = [f.successor, ...f.branchHeads].map(({ acc }) => acc.id);
      const url = `/clans/${f.clan.id}/transfer-clan-head`;
      const payload = { successorProfileId: f.successorProfile.id, ...body };
      const before = await snapshotClan(f.clan.id);

      const spy = failOnceAfterNotifying();
      try {
        expect((await call(f.tech.token, 'POST', url, payload)).status).toBe(500);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
      expect(await snapshotClan(f.clan.id)).toEqual(before);
      expect(await prisma.notification.count({ where: { accountId: { in: recipients } } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { actorId: f.tech.acc.id } })).toBe(0);
      expect(deathEvents.length).toBe(eventsBefore);
      const oldHeadStatus = async () =>
        (await prisma.account.findUniqueOrThrow({ where: { id: f.oldHead.acc.id } })).status;
      expect(await oldHeadStatus()).toBe(f.oldHead.acc.status);

      expect((await call(f.tech.token, 'POST', url, payload)).status).toBe(200);
      expect(await oldHeadStatus()).toBe(AccountStatus.LOCKED);
    }

    expect(deathEvents.length).toBe(eventsBefore + 1);
    expect(
      await prisma.memberProfile.findUniqueOrThrow({ where: { id: fallback.oldHeadProfile.id } }),
    ).toMatchObject({ status: MemberStatus.DECEASED });

    // Lịch giỗ được tạo sau khi transaction commit nên phải chờ
    const memorials = () =>
      prisma.event.count({ where: { sourceProfileId: fallback.oldHeadProfile.id } });
    for (let i = 0; i < 50 && (await memorials()) === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await memorials()).toBe(1);
  });

  it('PR #67 review: hộp duyệt Trưởng họ giữ yêu cầu báo mất toàn họ, chấp nhận hồ sơ REMOVED có deathDate, và chặn họ chưa từng có Trưởng họ', async () => {
    // 1. [P1] Hộp duyệt scope=inbox của Trưởng họ vẫn trả về yêu cầu báo mất cho thành viên chưa xếp chi (branchId = null)
    const fInbox = await createClanFixture({ branchCount: 1, activeHeadBranches: [0] });
    const unbranched = await fInbox.mkAcc('UB');
    const unbranchedProfile = await fInbox.mkProfile(unbranched.acc.id, null, 'Thành viên chưa xếp chi');
    const member = await fInbox.mkAcc('MB');
    await fInbox.mkProfile(member.acc.id, fInbox.branches[0], 'Thành viên báo tin');

    const regularReq = await call(member.token, 'POST', '/profile-update-requests/death-records', {
      profileId: unbranchedProfile.id,
      deathDate: '2025-12-01',
      deathCalendar: CalendarType.SOLAR,
      reason: 'Báo mất thành viên chưa xếp chi',
    });
    expect(regularReq.status).toBe(201);

    const headDeathReq = await call(member.token, 'POST', '/profile-update-requests/death-records', {
      profileId: fInbox.oldHeadProfile.id,
      deathDate: '2025-12-01',
      deathCalendar: CalendarType.SOLAR,
      reason: 'Báo mất Trưởng họ',
    });
    expect(headDeathReq.status).toBe(201);

    const clanHeadInbox = await call(
      fInbox.oldHead.token,
      'GET',
      '/profile-update-requests?scope=inbox',
    );
    expect(clanHeadInbox.status).toBe(200);
    const clanHeadInboxIds = clanHeadInbox.body.items.map((item: { id: string }) => item.id);
    expect(clanHeadInboxIds).toContain(regularReq.body.id);
    expect(clanHeadInboxIds).not.toContain(headDeathReq.body.id);

    const branchHeadInbox = await call(
      fInbox.branchHeads[0].token,
      'GET',
      '/profile-update-requests?scope=inbox',
    );
    expect(branchHeadInbox.status).toBe(200);
    expect(branchHeadInbox.body.items.map((item: { id: string }) => item.id)).toContain(
      headDeathReq.body.id,
    );

    // 2. [P2] Hồ sơ Trưởng họ cũ bị xóa mềm sau khi đã DECEASED (còn deathDate) vẫn chuyển quyền được
    const fRemoved = await createClanFixture({
      branchCount: 2,
      activeHeadBranches: [0, 1],
      clanHeadIsDeceased: true,
    });
    await prisma.memberProfile.update({
      where: { id: fRemoved.oldHeadProfile.id },
      data: { status: MemberStatus.REMOVED },
    });
    const removedCtx = await call(
      fRemoved.tech.token,
      'GET',
      `/clans/${fRemoved.clan.id}/succession-context`,
    );
    expect(removedCtx.status).toBe(200);
    expect(removedCtx.body.previousClanHead?.status).toBe(MemberStatus.REMOVED);
    expect(removedCtx.body.previousClanHead?.fullName).toBe(ANONYMOUS_PROFILE_NAME);

    const removedTransfer = await call(
      fRemoved.tech.token,
      'POST',
      `/clans/${fRemoved.clan.id}/transfer-clan-head`,
      {
        successorProfileId: fRemoved.successorProfile.id,
        agreedBranchIds: fRemoved.branches,
      },
    );
    expect(removedTransfer.status).toBe(200);

    // 3. [Cần chốt #5] Dòng họ chưa từng có bản ghi CLAN_HEAD -> 409 Conflict
    const fNoHead = await createClanFixture({
      branchCount: 1,
      activeHeadBranches: [0],
    });
    await prisma.roleAssignment.deleteMany({
      where: { clanId: fNoHead.clan.id, type: RoleType.CLAN_HEAD },
    });
    const noHeadTransfer = await call(
      fNoHead.tech.token,
      'POST',
      `/clans/${fNoHead.clan.id}/transfer-clan-head`,
      {
        successorProfileId: fNoHead.successorProfile.id,
        agreedBranchIds: fNoHead.branches,
      },
    );
    expect(noHeadTransfer.status).toBe(409);
  });
});
