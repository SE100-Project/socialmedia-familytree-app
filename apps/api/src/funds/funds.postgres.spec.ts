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
  FundScope,
  Prisma,
  PrismaClient,
  RequestStatus,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { resolveCampaignStatus } from './campaign.service';
import { FundDomainEvent, FundDomainEventBus } from './fund.events';
import { FundsModule } from './funds.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;
const DAY = 86_400_000;
const dateKey = (offsetDays: number) =>
  new Date(Date.now() + 7 * 3_600_000 + offsetDays * DAY).toISOString().slice(0, 10);

describe('resolveCampaignStatus: ranh giới ngày theo giờ Việt Nam', () => {
  const campaign = {
    startAt: new Date('2027-01-01T00:00:00.000+07:00'),
    endAt: new Date('2027-01-31T23:59:59.999+07:00'),
    closedAt: null,
  };
  it.each([
    ['2026-12-31T16:59:59.999Z', 'UPCOMING'],
    ['2026-12-31T17:00:00.000Z', 'OPEN'],
    ['2027-01-31T16:59:59.999Z', 'OPEN'],
    ['2027-01-31T17:00:00.000Z', 'ENDED'],
  ])('%s -> %s', (now, expected) => {
    expect(resolveCampaignStatus(campaign, new Date(now))).toBe(expected);
  });
  it('đợt đã đóng luôn là CLOSED', () => {
    expect(resolveCampaignStatus({ ...campaign, closedAt: new Date() })).toBe('CLOSED');
  });
});

describePg('Quỹ và đợt huy động trên PostgreSQL (B1-14 / UC-28, UC-29)', () => {
  const schema = `test_funds_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const events: FundDomainEvent[] = [];
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;
  let branchB: string;
  const tokens: Record<'clanHead' | 'headA' | 'memberA' | 'memberB' | 'outsider' | 'otherClan', string> =
    {} as never;
  const ids: Record<string, string> = {};

  async function call(who: keyof typeof tokens, method: string, url: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokens[who]}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  async function createFund(who: keyof typeof tokens, overrides: object = {}) {
    const res = await call(who, 'POST', '/funds', {
      code: `Q-${randomUUID().slice(0, 8)}`,
      name: 'Quỹ thử',
      purpose: 'Kiểm thử',
      scope: FundScope.CLAN,
      ...overrides,
    });
    expect(res.status).toBe(201);
    return res.body as { id: string; version: number; balance: number; code: string };
  }

  const campaignBody = (fundId: string, overrides: object = {}) => ({
    fundId,
    name: 'Đợt thử',
    targetAmount: 1_000_000,
    startDate: dateKey(0),
    endDate: dateKey(10),
    ...overrides,
  });

  const addTransaction = (
    fundId: string,
    type: TransactionType,
    amount: number,
    extra: Partial<Prisma.FundTransactionUncheckedCreateInput> = {},
  ) =>
    prisma.fundTransaction.create({
      data: {
        fundId,
        type,
        amount,
        occurredAt: new Date(),
        description: 'thử',
        createdById: ids.clanHead,
        ...extra,
      },
    });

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
          load: [() => ({ JWT_ACCESS_SECRET: 'funds-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        NotificationsModule,
        FundsModule,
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
    moduleRef.get(FundDomainEventBus).onEvent((event) => {
      events.push(event);
    });

    const clan = await prisma.clan.create({ data: { clanCode: 'FDA', name: 'Họ thử' } });
    const otherClan = await prisma.clan.create({ data: { clanCode: 'FDB', name: 'Họ khác' } });
    clanId = clan.id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;

    const jwt = moduleRef.get(JwtService);
    let sequence = 0;
    const account = async (
      key: keyof typeof tokens,
      link: { clanId: string; branchId: string | null } | null,
      role?: { type: RoleType; branchId: string | null },
    ) => {
      sequence += 1;
      const row = await prisma.account.create({
        data: {
          accountCode: `FD${sequence}`,
          phone: `09000000${String(sequence).padStart(2, '0')}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      ids[key] = row.id;
      tokens[key] = await jwt.signAsync({ sub: row.id });
      if (link) {
        const profile = await prisma.memberProfile.create({
          data: {
            clanId: link.clanId,
            branchId: link.branchId,
            fullName: key,
            gender: 'MALE',
            generation: 2,
            accountId: row.id,
          },
        });
        await prisma.accountProfileLink.create({
          data: { accountId: row.id, clanId: link.clanId, profileId: profile.id },
        });
        if (role) {
          await prisma.roleAssignment.create({
            data: { accountId: row.id, clanId: link.clanId, ...role },
          });
        }
      }
    };
    await account('clanHead', { clanId, branchId: null }, { type: RoleType.CLAN_HEAD, branchId: null });
    await account('headA', { clanId, branchId: branchA }, { type: RoleType.BRANCH_HEAD, branchId: branchA });
    await account('memberA', { clanId, branchId: branchA });
    await account('memberB', { clanId, branchId: branchB });
    await account('outsider', null);
    await account(
      'otherClan',
      { clanId: otherClan.id, branchId: null },
      { type: RoleType.CLAN_HEAD, branchId: null },
    );
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('quỹ mới có số dư 0 và không nhận số dư nhập tay', async () => {
    const fund = await createFund('clanHead');
    expect(fund).toMatchObject({ balance: 0, openingBalance: 0, currency: 'VND', canManage: true });
    const rejected = await call('clanHead', 'POST', '/funds', {
      code: 'NHAP-TAY',
      name: 'x',
      purpose: 'x',
      scope: 'CLAN',
      openingBalance: 5,
    });
    expect(rejected.status).toBe(400);
    const patched = await call('clanHead', 'PATCH', `/funds/${fund.id}`, {
      expectedVersion: 1,
      balance: 5,
    });
    expect(patched.status).toBe(400);
  });

  it('chỉ tạo được quỹ trong phạm vi quản lý; thao tác ngoài phạm vi bị ghi vết', async () => {
    const body = { code: 'PV', name: 'x', purpose: 'x' };
    await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    const denied = [
      await call('headA', 'POST', '/funds', { ...body, scope: 'CLAN' }),
      await call('headA', 'POST', '/funds', { ...body, scope: 'BRANCH', branchId: branchB }),
      await call('memberA', 'POST', '/funds', { ...body, scope: 'BRANCH', branchId: branchA }),
      await call('outsider', 'POST', '/funds', { ...body, scope: 'CLAN' }),
    ];
    expect(denied.map((res) => res.status)).toEqual([403, 403, 403, 403]);
    expect(await prisma.fund.count({ where: { code: 'PV' } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { action: 'FUND_ACCESS_DENIED', actorId: ids.headA } }),
    ).toBe(2);

    const invalid = [
      await call('clanHead', 'POST', '/funds', { ...body, scope: 'CLAN', branchId: branchA }),
      await call('clanHead', 'POST', '/funds', { ...body, scope: 'BRANCH' }),
      await call('clanHead', 'POST', '/funds', { ...body, scope: 'BRANCH', branchId: randomUUID() }),
    ];
    expect(invalid.map((res) => res.status)).toEqual([400, 400, 400]);
  });

  it('quỹ chi chỉ hiện với chi đó và Trưởng họ, kể cả đợt huy động của quỹ', async () => {
    const fund = await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    const campaign = await call('headA', 'POST', '/campaigns', campaignBody(fund.id));
    expect(campaign.status).toBe(201);

    for (const [who, visible] of [
      ['clanHead', true],
      ['headA', true],
      ['memberA', true],
      ['memberB', false],
      ['otherClan', false],
    ] as const) {
      const status = visible ? 200 : 404;
      expect((await call(who, 'GET', `/funds/${fund.id}`)).status).toBe(status);
      expect((await call(who, 'GET', `/campaigns/${campaign.body.id}`)).status).toBe(status);
      const funds = await call(who, 'GET', '/funds?limit=100');
      const campaigns = await call(who, 'GET', `/campaigns?fundId=${fund.id}`);
      expect(funds.body.items.some((f: { id: string }) => f.id === fund.id)).toBe(visible);
      expect(campaigns.body.items).toHaveLength(visible ? 1 : 0);
    }
    const asMember = await call('memberA', 'GET', `/funds/${fund.id}`);
    expect(asMember.body.canManage).toBe(false);
    expect((await call('memberA', 'POST', '/campaigns', campaignBody(fund.id))).status).toBe(403);
    expect((await call('memberB', 'POST', '/campaigns', campaignBody(fund.id))).status).toBe(404);
    expect((await call('otherClan', 'POST', '/campaigns', campaignBody(fund.id))).status).toBe(404);
    const denials = await prisma.auditLog.findMany({
      where: { action: 'FUND_ACCESS_DENIED', entityId: fund.id },
    });
    expect(denials.map((row) => row.actorId).sort()).toEqual([ids.memberA, ids.memberB].sort());
  });

  it('mã quỹ không trùng trong một dòng họ, không phân biệt hoa thường', async () => {
    await createFund('clanHead', { code: 'gio-to' });
    const body = { code: 'GIO-TO', name: 'x', purpose: 'x', scope: 'CLAN' };
    expect((await call('clanHead', 'POST', '/funds', body)).status).toBe(409);
    expect((await call('otherClan', 'POST', '/funds', body)).status).toBe(201);
    const other = await createFund('clanHead');
    const renamed = await call('clanHead', 'PATCH', `/funds/${other.id}`, {
      code: 'gio-to',
      expectedVersion: 1,
    });
    expect(renamed.status).toBe(409);
  });

  it('hai phiên cùng sửa một quỹ: một phiên lưu được, phiên kia nhận 409', async () => {
    const fund = await createFund('clanHead');
    const results = await Promise.all(
      ['Tên 1', 'Tên 2'].map((name) =>
        call('clanHead', 'PATCH', `/funds/${fund.id}`, { name, expectedVersion: 1 }),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect((await prisma.fund.findUniqueOrThrow({ where: { id: fund.id } })).version).toBe(2);
  });

  it('số dư và tiến độ tính từ sổ: bỏ khoản chờ, bù trừ khoản đảo', async () => {
    const fund = await createFund('clanHead');
    const campaign = (await call('clanHead', 'POST', '/campaigns', campaignBody(fund.id))).body;
    const contribution = (amount: number, status: RequestStatus = RequestStatus.APPROVED) =>
      prisma.contributionRequest.create({
        data: {
          campaignId: campaign.id,
          requesterId: ids.memberA,
          amount,
          status,
          transferredAt: new Date(),
        },
      });
    const [kept, reversed] = [await contribution(300_000), await contribution(200_000)];
    const pendingWithTx = await contribution(150_000, RequestStatus.PENDING);
    await contribution(999_000, RequestStatus.PENDING); // còn chờ duyệt, chưa có giao dịch

    await addTransaction(fund.id, 'INCOME', 300_000, { contributionRequestId: kept.id });
    const wrong = await addTransaction(fund.id, 'INCOME', 200_000, {
      contributionRequestId: reversed.id,
    });
    await addTransaction(fund.id, 'EXPENSE', 200_000, { reversesId: wrong.id });
    // Phòng thủ: giao dịch gắn vào yêu cầu chưa APPROVED không được tính vào tiến độ đợt
    await addTransaction(fund.id, 'INCOME', 150_000, { contributionRequestId: pendingWithTx.id });
    await addTransaction(fund.id, 'EXPENSE', 50_000, { beneficiaryName: 'Cửa hàng sách' });

    expect((await call('memberB', 'GET', `/funds/${fund.id}`)).body).toMatchObject({
      balance: 400_000,
      totalIncome: 650_000,
      totalExpense: 250_000,
    });
    expect((await call('memberB', 'GET', `/campaigns/${campaign.id}`)).body).toMatchObject({
      raisedAmount: 300_000,
      contributionCount: 1,
      targetAmount: 1_000_000,
    });
  });

  it('từ chối mục tiêu và ngày không hợp lệ', async () => {
    const fund = await createFund('clanHead');
    const bad = [
      { targetAmount: 0 },
      { targetAmount: 1.5 },
      { targetAmount: 1e15 },
      { startDate: dateKey(5), endDate: dateKey(4) },
      { startDate: dateKey(-10), endDate: dateKey(-1) },
      { startDate: '2027-02-30', endDate: '2027-03-30' },
      { endDate: '31/12/2027' },
    ];
    for (const overrides of bad) {
      const res = await call('clanHead', 'POST', '/campaigns', campaignBody(fund.id, overrides));
      expect({ overrides, status: res.status }).toEqual({ overrides, status: 400 });
    }
    const oneDay = await call(
      'clanHead',
      'POST',
      '/campaigns',
      campaignBody(fund.id, { endDate: dateKey(0) }),
    );
    expect(oneDay.status).toBe(201);
    expect(oneDay.body).toMatchObject({
      status: 'OPEN',
      startDate: dateKey(0),
      endDate: dateKey(0),
    });
  });

  it('sửa đợt có kiểm version; đợt đã hết hạn vẫn gia hạn được', async () => {
    const fund = await createFund('clanHead');
    const ended = await prisma.campaign.create({
      data: {
        fundId: fund.id,
        name: 'Đã hết hạn',
        purpose: 'cũ',
        startAt: new Date(Date.now() - 10 * DAY),
        endAt: new Date(Date.now() - DAY),
      },
    });
    const byStatus = async (status: string) =>
      (await call('clanHead', 'GET', `/campaigns?fundId=${fund.id}&status=${status}`)).body.items;
    expect(await byStatus('ENDED')).toHaveLength(1);
    expect(await byStatus('OPEN')).toHaveLength(0);

    const extended = await call('clanHead', 'PATCH', `/campaigns/${ended.id}`, {
      endDate: dateKey(3),
      purpose: null,
      expectedVersion: 1,
    });
    expect(extended.body).toMatchObject({ status: 'OPEN', purpose: null, version: 2 });
    expect(await byStatus('OPEN')).toHaveLength(1);

    const stale = await call('clanHead', 'PATCH', `/campaigns/${ended.id}`, {
      name: 'cũ',
      expectedVersion: 1,
    });
    expect(stale.status).toBe(409);
  });

  it('đóng đợt: đóng sớm cần lý do, đóng đồng thời chỉ một lần, đóng rồi không sửa được', async () => {
    const fund = await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    const { id } = (await call('headA', 'POST', '/campaigns', campaignBody(fund.id))).body;
    expect((await call('headA', 'POST', `/campaigns/${id}/close`, {})).status).toBe(400);
    expect((await call('memberA', 'POST', `/campaigns/${id}/close`, { reason: 'x' })).status).toBe(403);

    const results = await Promise.all(
      [1, 2].map(() => call('headA', 'POST', `/campaigns/${id}/close`, { reason: 'Đủ mục tiêu' })),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(
      (await call('headA', 'PATCH', `/campaigns/${id}`, { name: 'x', expectedVersion: 2 })).status,
    ).toBe(409);

    const mine = events.filter((event) => event.entityId === id);
    expect(mine.map((event) => event.eventType)).toEqual([
      'funds.campaign.created',
      'funds.campaign.closed',
    ]);
    expect(mine[1]).toMatchObject({ clanId, branchId: branchA, closedAt: expect.any(String) });
    const audit = await prisma.auditLog.findMany({
      where: { entityId: id, action: 'CLOSE_CAMPAIGN' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0].reason).toBe('Đủ mục tiêu');
  });

  it('đóng đợt đồng thời với gia hạn: đọc lại trạng thái trong transaction, giữ đúng lý do và AuditLog.before', async () => {
    const fund = await createFund('clanHead');
    const ended = await prisma.campaign.create({
      data: {
        fundId: fund.id,
        name: 'Đợt vừa hết hạn',
        startAt: new Date(Date.now() - 10 * DAY),
        endAt: new Date(Date.now() - DAY),
      },
    });

    const [updateRes, closeRes] = await Promise.all([
      call('clanHead', 'PATCH', `/campaigns/${ended.id}`, {
        endDate: dateKey(5),
        expectedVersion: 1,
      }),
      call('clanHead', 'POST', `/campaigns/${ended.id}/close`, {}),
    ]);

    // Hoặc đóng trước khi gia hạn (close 200 + update 409), hoặc gia hạn trước khi đóng (update 200 + close 400 vì thiếu lý do)
    expect([
      [409, 200],
      [200, 400],
    ]).toContainEqual([updateRes.status, closeRes.status]);

    // Nếu gia hạn thắng (đợt đang OPEN, version = 2) rồi đóng có lý do -> AuditLog.before phải là version 2
    if (updateRes.status === 200) {
      const closedWithReason = await call('clanHead', 'POST', `/campaigns/${ended.id}/close`, {
        reason: 'Đóng sau khi gia hạn',
      });
      expect(closedWithReason.status).toBe(200);
      const closeAudit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: ended.id, action: 'CLOSE_CAMPAIGN' },
      });
      expect((closeAudit.before as { version: number }).version).toBe(2);
      expect((closeAudit.after as { version: number }).version).toBe(3);
    }
  });

  it('phân trang không lặp, không sót và từ chối con trỏ không hợp lệ hoặc ngoài phạm vi', async () => {
    for (let i = 0; i < 3; i += 1) await createFund('otherClan');
    const total = (await call('otherClan', 'GET', '/funds?limit=100')).body.items.length;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await call('otherClan', 'GET', `/funds?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.body.items.map((fund: { id: string }) => fund.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);

    // Con trỏ rác hoặc thuộc chi/dòng họ khác phải trả 400 (không âm thầm trả rỗng)
    const branchAFund = await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    const branchACampaign = (await call('headA', 'POST', '/campaigns', campaignBody(branchAFund.id)))
      .body;
    expect((await call('memberB', 'GET', `/funds?cursor=${branchAFund.id}`)).status).toBe(400);
    expect((await call('memberB', 'GET', '/funds?cursor=khong-ton-tai')).status).toBe(400);
    expect((await call('memberB', 'GET', `/campaigns?cursor=${branchACampaign.id}`)).status).toBe(400);
    expect((await call('memberB', 'GET', '/campaigns?cursor=khong-ton-tai')).status).toBe(400);

    // Phân trang đợt huy động đi qua đầy đủ các trang bằng keyset (createdAt, id)
    for (let i = 0; i < 2; i += 1) {
      expect((await call('headA', 'POST', '/campaigns', campaignBody(branchAFund.id))).status).toBe(
        201,
      );
    }
    const seenCampaigns: string[] = [];
    let campaignCursor: string | null = null;
    do {
      const page = await call(
        'headA',
        'GET',
        `/campaigns?fundId=${branchAFund.id}&limit=2${campaignCursor ? `&cursor=${campaignCursor}` : ''}`,
      );
      expect(page.status).toBe(200);
      seenCampaigns.push(...page.body.items.map((c: { id: string }) => c.id));
      campaignCursor = page.body.nextCursor;
    } while (campaignCursor);
    expect(seenCampaigns).toHaveLength(3);
    expect(new Set(seenCampaigns).size).toBe(3);
  });

  it('CSDL chặn sửa/xóa giao dịch, đảo hai lần, số tiền không dương và xóa chi còn quỹ', async () => {
    const fund = await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    const original = await addTransaction(fund.id, 'INCOME', 1000);
    await expect(
      prisma.fundTransaction.update({ where: { id: original.id }, data: { amount: 1 } }),
    ).rejects.toThrow();
    await expect(
      prisma.fundTransaction.delete({ where: { id: original.id } }),
    ).rejects.toThrow();
    await addTransaction(fund.id, 'EXPENSE', 1000, { reversesId: original.id });
    await expect(
      addTransaction(fund.id, 'EXPENSE', 1000, { reversesId: original.id }),
    ).rejects.toThrow();
    await expect(addTransaction(fund.id, 'INCOME', 0)).rejects.toThrow();
    await expect(
      prisma.fund.update({ where: { id: fund.id }, data: { branchId: null } }),
    ).rejects.toThrow();
    await expect(prisma.branch.delete({ where: { id: branchA } })).rejects.toThrow();
    expect((await call('headA', 'GET', `/funds/${fund.id}`)).body.balance).toBe(0);
  });

  it('GET /funds/summary tổng hợp KPI đúng phạm vi hiển thị và bộ lọc scope/branchId (PR 3B)', async () => {
    const clanFund = await createFund('clanHead', { scope: 'CLAN' });
    const branchAFund = await createFund('headA', { scope: 'BRANCH', branchId: branchA });
    await addTransaction(clanFund.id, 'INCOME', 1_000_000);
    await addTransaction(clanFund.id, 'EXPENSE', 200_000);
    await addTransaction(branchAFund.id, 'INCOME', 500_000);

    const headSummary = await call('clanHead', 'GET', '/funds/summary');
    expect(headSummary.status).toBe(200);
    expect(headSummary.body).toMatchObject({
      currency: 'VND',
      totalIncome: expect.any(Number),
      totalExpense: expect.any(Number),
      balance: expect.any(Number),
    });

    const filteredBranchA = await call(
      'clanHead',
      'GET',
      `/funds/summary?scope=BRANCH&branchId=${branchA}`,
    );
    expect(filteredBranchA.status).toBe(200);
    expect(filteredBranchA.body.totalIncome).toBeGreaterThanOrEqual(500_000);

    const memberBBranchA = await call(
      'memberB',
      'GET',
      `/funds/summary?scope=BRANCH&branchId=${branchA}`,
    );
    expect(memberBBranchA.status).toBe(200);
    expect(memberBBranchA.body).toEqual({
      fundCount: 0,
      currency: 'VND',
      openingBalance: 0,
      totalIncome: 0,
      totalExpense: 0,
      balance: 0,
    });
  });
});
