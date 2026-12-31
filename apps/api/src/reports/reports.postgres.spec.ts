import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { AddressInfo } from 'node:net';
import path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  AccountStatus,
  ContentStatus,
  FundScope,
  MemberStatus,
  PrismaClient,
  RequestStatus,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { PolicyService } from '../auth/policy.service';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { StorageClient } from '../media/storage.client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { EngagementReportService } from './engagement-report.service';
import { ReportsModule } from './reports.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;
const FEBRUARY = 'from=2026-02-01&to=2026-02-28';
const SINCE_MARCH = 'from=2026-03-01&to=2099-12-31';

type Who =
  | 'clanHead'
  | 'headA'
  | 'headB'
  | 'memberA'
  | 'memberB'
  | 'removed'
  | 'legacy'
  | 'tech';

/** 00:00 giờ Việt Nam, như cách API đóng góp và khoản chi ghi sổ. */
const vnDay = (key: string) => new Date(`${key}T00:00:00.000+07:00`);

describePg('Báo cáo tài chính và đóng góp trên PostgreSQL (B1-16 / UC-34, UC-35)', () => {
  const schema = `test_reports_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;
  let branchB: string;
  let clanFund: string;
  let fundA: string;
  let clanCampaign: string;
  let campaignA: string;

  async function request(who: Who, url: string, body?: unknown) {
    return fetch(`${baseUrl}/api${url}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function get(who: Who, url: string) {
    const res = await request(who, url);
    return { status: res.status, body: await res.json() };
  }

  async function contribute(
    who: Who,
    campaignId: string,
    amount: number,
    day: string,
    status: RequestStatus = RequestStatus.APPROVED,
  ) {
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    const row = await prisma.contributionRequest.create({
      data: { campaignId, requesterId: ids[who], amount, transferredAt: vnDay(day), status },
    });
    if (status !== RequestStatus.APPROVED) return null;
    return prisma.fundTransaction.create({
      data: {
        fundId: campaign.fundId,
        type: TransactionType.INCOME,
        amount,
        occurredAt: vnDay(day),
        description: 'Đóng góp',
        contributionRequestId: row.id,
        createdById: ids.clanHead,
      },
    });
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
          load: [() => ({ JWT_ACCESS_SECRET: 'reports-test-secret-1234567890' })],
        }),
        PrismaModule,
        ReportsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(StorageClient)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    clanId = (await prisma.clan.create({ data: { clanCode: 'BCA', name: 'Họ thử' } })).id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;
    const jwt = moduleRef.get(JwtService);
    const people: Array<[Who, string | null, RoleType | null, string]> = [
      ['clanHead', null, RoleType.CLAN_HEAD, 'Trưởng họ'],
      ['headA', branchA, RoleType.BRANCH_HEAD, 'Trưởng chi A'],
      ['headB', branchB, RoleType.BRANCH_HEAD, 'Trưởng chi B'],
      ['memberA', branchA, null, 'An'],
      ['memberB', branchB, null, 'Bình'],
      ['removed', branchA, null, 'Tên cần ẩn'],
      ['legacy', branchA, null, '=HYPERLINK("x")'],
      ['tech', null, RoleType.TECH_SUPPORT, ''],
    ];
    for (const [index, [key, branchId, role, fullName]] of people.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `BC${index}`,
          phone: `092000000${index}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      ids[key] = account.id;
      tokens[key] = await jwt.signAsync({ sub: account.id });
      if (role) {
        await prisma.roleAssignment.create({
          data: { accountId: account.id, clanId, branchId, type: role },
        });
      }
      if (role === RoleType.TECH_SUPPORT) continue;
      const profile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId,
          fullName,
          gender: 'MALE',
          generation: 3,
          accountId: account.id,
          status: key === 'removed' ? MemberStatus.REMOVED : MemberStatus.ALIVE,
        },
      });
      if (key === 'legacy') continue;
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
    }

    const makeFund = async (code: string, branchId: string | null, openingBalance = 0) =>
      (
        await prisma.fund.create({
          data: {
            clanId,
            branchId,
            code,
            name: `Quỹ ${code}`,
            scope: branchId ? FundScope.BRANCH : FundScope.CLAN,
            openingBalance,
          },
        })
      ).id;
    clanFund = await makeFund('HO', null, 1_000_000);
    fundA = await makeFund('CHI-A', branchA);
    await makeFund('CHI-B', branchB);
    const makeCampaign = async (fundId: string, name: string) =>
      (await prisma.campaign.create({ data: { fundId, name } })).id;
    clanCampaign = await makeCampaign(clanFund, 'Tu bổ từ đường');
    campaignA = await makeCampaign(fundA, 'Khuyến học');

    await contribute('memberA', clanCampaign, 500_000, '2026-02-01');
    await contribute('memberA', clanCampaign, 300_000, '2026-02-28');
    await contribute('memberA', campaignA, 400_000, '2026-02-10');
    await contribute('removed', clanCampaign, 50_000, '2026-02-05');
    await contribute('legacy', clanCampaign, 60_000, '2026-02-06');
    await contribute('memberB', clanCampaign, 200_000, '2026-03-01');
    await contribute('memberB', clanCampaign, 900_000, '2026-02-15', RequestStatus.PENDING);
    await contribute('memberB', clanCampaign, 700_000, '2026-02-15', RequestStatus.REJECTED);
    const wrongIncome = await contribute('memberB', clanCampaign, 150_000, '2026-02-15');
    const expense = await prisma.fundTransaction.create({
      data: {
        fundId: clanFund,
        type: TransactionType.EXPENSE,
        amount: 250_000,
        occurredAt: vnDay('2026-02-20'),
        description: 'Mua vật tư',
        beneficiaryName: 'Cửa hàng',
        createdById: ids.clanHead,
      },
    });
    // Đảo bằng API thật để báo cáo được kiểm trên đúng dạng bút toán mà hệ thống sinh ra
    for (const id of [wrongIncome!.id, expense.id]) {
      const res = await request('clanHead', `/fund-transactions/${id}/reverse`, {
        reason: 'Ghi nhầm khoản',
      });
      expect(res.status).toBe(200);
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  describe('UC-34', () => {
    it('tính đúng số dư đầu kỳ, tổng thu, tổng chi và số dư cuối kỳ, gồm cả ngày đầu và ngày cuối', async () => {
      const { status, body } = await get(
        'clanHead',
        `/reports/financial?fundId=${clanFund}&${FEBRUARY}`,
      );
      expect(status).toBe(200);
      expect(body).toMatchObject({ from: '2026-02-01', to: '2026-02-28', currency: 'VND' });
      expect(body.funds).toEqual([
        {
          fundId: clanFund,
          code: 'HO',
          name: 'Quỹ HO',
          scope: 'CLAN',
          branchName: null,
          openingBalance: 1_000_000,
          totalIncome: 1_060_000,
          incomeFromReversals: 0,
          totalExpense: 250_000,
          expenseFromReversals: 0,
          closingBalance: 1_810_000,
          transactionCount: 6,
        },
      ]);
    });

    it('kỳ sau nối tiếp số dư kỳ trước, tách bút toán đảo và khớp số dư hiện tại của quỹ', async () => {
      const { body } = await get(
        'clanHead',
        `/reports/financial?fundId=${clanFund}&${SINCE_MARCH}`,
      );
      expect(body.funds[0]).toMatchObject({
        openingBalance: 1_810_000,
        totalIncome: 450_000,
        incomeFromReversals: 250_000,
        totalExpense: 150_000,
        expenseFromReversals: 150_000,
        closingBalance: 2_110_000,
      });
      const fund = await get('clanHead', `/funds/${clanFund}`);
      expect(body.funds[0].closingBalance).toBe(fund.body.balance);
    });

    it('kỳ không có giao dịch trả 0, không báo lỗi', async () => {
      const { status, body } = await get(
        'clanHead',
        `/reports/financial?fundId=${clanFund}&from=2026-01-01&to=2026-01-31`,
      );
      expect(status).toBe(200);
      expect(body.funds[0]).toMatchObject({
        openingBalance: 1_000_000,
        totalIncome: 0,
        totalExpense: 0,
        closingBalance: 1_000_000,
        transactionCount: 0,
      });
    });

    it('kỳ một ngày lấy từ 00:00:00.000 đến 23:59:59.999 giờ Việt Nam', async () => {
      const { id: fundId } = await prisma.fund.findFirstOrThrow({ where: { code: 'CHI-B' } });
      for (const [occurredAt, amount] of [
        ['2026-05-09T23:59:59.999+07:00', 1_000],
        ['2026-05-10T00:00:00.000+07:00', 20_000],
        ['2026-05-10T23:59:59.999+07:00', 300_000],
        ['2026-05-11T00:00:00.000+07:00', 4_000_000],
      ] as const) {
        await prisma.fundTransaction.create({
          data: {
            fundId,
            type: TransactionType.EXPENSE,
            amount,
            occurredAt: new Date(occurredAt),
            description: 'Mốc đầu và cuối ngày',
            beneficiaryName: 'Cửa hàng',
            createdById: ids.headB,
          },
        });
      }
      const { body } = await get(
        'headB',
        `/reports/financial?fundId=${fundId}&from=2026-05-10&to=2026-05-10`,
      );
      expect(body.funds[0]).toMatchObject({
        openingBalance: -1_000,
        totalExpense: 320_000,
        closingBalance: -321_000,
        transactionCount: 2,
      });
    });

    it('không chọn quỹ thì trả riêng từng quỹ người xem quản lý', async () => {
      const codes = async (who: Who) =>
        (await get(who, `/reports/financial?${FEBRUARY}`)).body.funds.map(
          (fund: { code: string }) => fund.code,
        );
      expect(await codes('clanHead')).toEqual(['HO', 'CHI-A', 'CHI-B']);
      expect(await codes('headA')).toEqual(['CHI-A']);
    });

    it('từ chối kỳ sai hoặc thiếu', async () => {
      for (const query of [
        'from=2026-02-01',
        'from=2026-02-30&to=2026-03-01',
        'from=2026-03-01&to=2026-02-01',
        'from=01/02/2026&to=2026-02-28',
      ]) {
        const { status } = await get('clanHead', `/reports/financial?${query}`);
        expect({ query, status }).toEqual({ query, status: 400 });
      }
    });

    it('xuất CSV ghi rõ kỳ và quỹ, cùng số liệu trên màn hình, có ghi vết', async () => {
      const res = await request(
        'clanHead',
        `/reports/financial/export?fundId=${clanFund}&${FEBRUARY}`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-disposition')).toBe(
        'attachment; filename="bao-cao-tai-chinh_2026-02-01_2026-02-28.csv"',
      );
      const bytes = Buffer.from(await res.arrayBuffer());
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const lines = bytes.toString('utf8').split('\r\n');
      expect(lines).toContain('Kỳ báo cáo,01/02/2026 - 28/02/2026');
      expect(lines).toContain('Quỹ,Quỹ HO');
      expect(lines).toContain('HO,Quỹ HO,Toàn họ,1000000,1060000,0,250000,0,1810000,6');
      expect(
        await prisma.auditLog.count({
          where: { action: 'EXPORT_FINANCIAL_REPORT', actorId: ids.clanHead },
        }),
      ).toBe(1);
    });
  });

  describe('UC-35', () => {
    it('T35-1, T35-2, T35-3, T35-5: chỉ cộng khoản đã xác nhận và chưa bị đảo; hồ sơ đã gỡ hiện Khuyết danh', async () => {
      const { status, body } = await get('clanHead', `/reports/contributions?${FEBRUARY}`);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        groupBy: 'person',
        totalAmount: 1_310_000,
        contributionCount: 5,
      });
      const byId = new Map(
        body.contributors.map((row: { contributorId: string }) => [row.contributorId, row]),
      );
      expect(byId.size).toBe(3);
      expect(byId.get(ids.memberA)).toEqual({
        contributorId: ids.memberA,
        contributorName: 'An',
        branchName: 'Chi A',
        generation: 3,
        totalAmount: 1_200_000,
        contributionCount: 3,
      });
      expect(byId.get(ids.removed)).toMatchObject({
        contributorName: 'Khuyết danh',
        branchName: null,
        generation: null,
        totalAmount: 50_000,
      });
      expect(byId.get(ids.legacy)).toMatchObject({ contributorName: '=HYPERLINK("x")' });
      expect(JSON.stringify(body)).not.toContain('Tên cần ẩn');
    });

    it('chi tiết từng khoản qua phân trang cộng lại đúng bằng tổng', async () => {
      const items: Array<{ amount: number; contributionId: string; transactionId: string }> = [];
      let cursor: string | null = null;
      do {
        const { status, body } = await get(
          'clanHead',
          `/reports/contributions/items?${FEBRUARY}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(status).toBe(200);
        items.push(...body.items);
        cursor = body.nextCursor;
      } while (cursor);
      expect(new Set(items.map((item) => item.contributionId)).size).toBe(5);
      expect(items.reduce((sum, item) => sum + item.amount, 0)).toBe(1_310_000);
      const transactions = await prisma.fundTransaction.findMany({
        where: { id: { in: items.map((item) => item.transactionId) } },
      });
      expect(transactions).toHaveLength(5);
      for (const invalid of [randomUUID(), 'not-a-uuid']) {
        const { status } = await get('clanHead', `/reports/contributions/items?cursor=${invalid}`);
        expect({ invalid, status }).toEqual({ invalid, status: 400 });
      }
    });

    it('lọc theo quỹ, đợt và người đóng góp', async () => {
      const total = async (query: string) =>
        (await get('clanHead', `/reports/contributions?${query}`)).body.totalAmount;
      expect(await total(`fundId=${fundA}`)).toBe(400_000);
      expect(await total(`campaignId=${clanCampaign}`)).toBe(1_110_000);
      expect(await total(`contributorId=${ids.memberB}`)).toBe(200_000);
      expect(await total(`contributorId=${ids.memberB}&${FEBRUARY}`)).toBe(0);
      expect(
        (await get('clanHead', `/reports/contributions?fundId=${fundA}&campaignId=${clanCampaign}`))
          .status,
      ).toBe(400);
    });

    it('T35-4: từ chối báo cáo theo hộ gia đình và định dạng chưa hỗ trợ', async () => {
      const household = await get('clanHead', '/reports/contributions?groupBy=household');
      expect(household.status).toBe(400);
      expect(JSON.stringify(household.body)).toContain('hộ gia đình chưa được hỗ trợ');
      expect((await get('clanHead', '/reports/contributions/export?format=xlsx')).status).toBe(400);
    });

    it('xuất CSV có bộ lọc, tổng, chi tiết và vô hiệu hóa công thức trong tên', async () => {
      const res = await request(
        'clanHead',
        `/reports/contributions/export?campaignId=${clanCampaign}&${FEBRUARY}`,
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      const lines = text.split('\r\n');
      expect(lines).toContain('Đợt huy động,Tu bổ từ đường');
      expect(lines).toContain('Từ ngày,01/02/2026');
      expect(lines).toContain('An,Chi A,3,2,800000');
      expect(lines).toContain('Tổng cộng,,,4,910000');
      expect(lines.filter((line) => line.includes(',Tu bổ từ đường,'))).toHaveLength(4);
      expect(text).toContain(`"'=HYPERLINK(""x"")"`);
      expect(text).not.toContain('Tên cần ẩn');
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EXPORT_CONTRIBUTION_REPORT' },
      });
      expect(log.after).toMatchObject({ campaignId: clanCampaign, contributionCount: 4 });
    });

    it('xuất CSV lọc theo người: không lộ tên người không góp vào quỹ mình quản lý', async () => {
      const header = async (who: Who, contributor: Who) => {
        const url = `/reports/contributions/export?contributorId=${ids[contributor]}`;
        const res = await request(who, url);
        expect(res.status).toBe(200);
        const text = await res.text();
        const line = text.split('\r\n').find((row) => row.startsWith('Người đóng góp,'));
        return { text, line };
      };
      expect((await header('headA', 'memberA')).line).toBe('Người đóng góp,An');
      expect((await header('clanHead', 'memberB')).line).toBe('Người đóng góp,Bình');
      expect((await header('clanHead', 'removed')).line).toBe('Người đóng góp,Khuyết danh');

      const outside = await header('headA', 'memberB');
      expect(outside.line).toBe(`Người đóng góp,Không có khoản phù hợp (mã ${ids.memberB})`);
      expect(outside.text).not.toContain('Bình');
      expect(outside.text).toContain('Tổng cộng,,,0,0');
    });
  });

  it('nhật ký xuất báo cáo: Trưởng họ thấy hết, Trưởng chi thấy của chi mình, Kỹ thuật viên không thấy', async () => {
    const exports: Array<[Who, string]> = [
      ['headA', `/reports/financial/export?${FEBRUARY}`],
      ['clanHead', `/reports/financial/export?${FEBRUARY}&fundId=${fundA}`],
      ['clanHead', `/reports/financial/export?${FEBRUARY}`],
      ['headA', '/reports/contributions/export'],
      ['clanHead', `/reports/contributions/export?campaignId=${campaignA}`],
      ['clanHead', '/reports/contributions/export'],
    ];
    const before = new Set((await prisma.auditLog.findMany()).map((row) => row.id));
    const logIds: string[] = [];
    for (const [who, url] of exports) {
      expect((await request(who, url)).status).toBe(200);
      const added = (await prisma.auditLog.findMany()).filter((row) => !before.has(row.id));
      expect(added).toHaveLength(1);
      before.add(added[0].id);
      logIds.push(added[0].id);
    }
    const visible = async (who: Who) => {
      const { status, body } = await get(who, '/audit-logs?limit=100');
      expect(status).toBe(200);
      const seen = new Set(body.items.map((item: { id: string }) => item.id));
      return logIds.map((id) => seen.has(id));
    };
    expect(await visible('clanHead')).toEqual([true, true, true, true, true, true]);
    expect(await visible('headA')).toEqual([true, true, false, true, true, false]);
    expect(await visible('headB')).toEqual(Array(6).fill(false));
    expect(await visible('tech')).toEqual(Array(6).fill(false));
    expect((await get('tech', `/audit-logs/${logIds[0]}`)).status).toBe(403);
  });

  it('Trưởng chi của hai chi: báo cáo gộp cả hai quỹ, nhật ký xuất gộp chỉ Trưởng họ thấy', async () => {
    const { clanId } = await prisma.fund.findUniqueOrThrow({ where: { id: fundA } });
    const branch = await prisma.branch.create({ data: { clanId, name: 'Chi D' } });
    const fund = await prisma.fund.create({
      data: { clanId, branchId: branch.id, code: 'CHI-D', name: 'Quỹ CHI-D', scope: FundScope.BRANCH },
    });
    const role = await prisma.roleAssignment.create({
      data: { accountId: ids.headA, clanId, branchId: branch.id, type: RoleType.BRANCH_HEAD },
    });
    try {
      const { body } = await get('headA', `/reports/financial?${FEBRUARY}`);
      expect(body.funds.map((row: { code: string }) => row.code)).toEqual(['CHI-A', 'CHI-D']);

      const exportedLog = async (query: string) => {
        const res = await request('headA', `/reports/financial/export?${FEBRUARY}${query}`);
        expect(res.status).toBe(200);
        return prisma.auditLog.findFirstOrThrow({
          where: { action: 'EXPORT_FINANCIAL_REPORT', actorId: ids.headA },
          orderBy: { at: 'desc' },
        });
      };
      const sees = async (who: Who, logId: string) =>
        (await get(who, '/audit-logs?limit=100')).body.items.some(
          (item: { id: string }) => item.id === logId,
        );
      const combined = await exportedLog('');
      expect(combined.after).toMatchObject({ clanId, branchId: null });
      expect(await sees('clanHead', combined.id)).toBe(true);
      expect(await sees('headA', combined.id)).toBe(false);
      const single = await exportedLog(`&fundId=${fund.id}`);
      expect(single.after).toMatchObject({ clanId, branchId: branch.id });
      expect(await sees('headA', single.id)).toBe(true);
    } finally {
      await prisma.roleAssignment.delete({ where: { id: role.id } });
      await prisma.fund.delete({ where: { id: fund.id } });
      await prisma.branch.delete({ where: { id: branch.id } });
    }
  });

  it('Trưởng chi của chi chưa có quỹ nhận báo cáo rỗng', async () => {
    const { clanId } = await prisma.fund.findUniqueOrThrow({ where: { id: fundA } });
    const branch = await prisma.branch.create({ data: { clanId, name: 'Chi C' } });
    const role = await prisma.roleAssignment.create({
      data: { accountId: ids.memberB, clanId, branchId: branch.id, type: RoleType.BRANCH_HEAD },
    });
    try {
      const financial = await get('memberB', `/reports/financial?${FEBRUARY}`);
      expect(financial).toMatchObject({ status: 200, body: { funds: [] } });
      const contributions = await get('memberB', '/reports/contributions');
      expect(contributions.body).toMatchObject({ totalAmount: 0, contributors: [] });
      expect((await request('memberB', '/reports/contributions/export')).status).toBe(200);
    } finally {
      await prisma.roleAssignment.delete({ where: { id: role.id } });
      await prisma.branch.delete({ where: { id: branch.id } });
    }
  });

  it('chỉ người quản lý quỹ xem được báo cáo; quỹ không xem được trả 404', async () => {
    const reports = [
      (query: string) => `/reports/financial?${FEBRUARY}&${query}`,
      (query: string) => `/reports/financial/export?${FEBRUARY}&${query}`,
      (query: string) => `/reports/contributions?${query}`,
      (query: string) => `/reports/contributions/items?${query}`,
      (query: string) => `/reports/contributions/export?${query}`,
    ];
    const cases: Array<[Who, string, number]> = [
      ['memberA', '', 403],
      ['memberA', `fundId=${fundA}`, 403],
      ['memberB', `fundId=${fundA}`, 404],
      ['headA', `fundId=${clanFund}`, 403],
      ['headB', `fundId=${fundA}`, 404],
      ['clanHead', `fundId=${randomUUID()}`, 404],
      ['tech', '', 403],
    ];
    for (const url of reports) {
      for (const [who, query, expected] of cases) {
        const { status } = await get(who, url(query));
        expect({ who, url: url(query), status }).toEqual({ who, url: url(query), status: expected });
      }
    }
    expect((await get('headB', `/reports/contributions?campaignId=${campaignA}`)).status).toBe(404);
    expect((await get('headA', '/reports/contributions')).body.totalAmount).toBe(400_000);
    expect(
      await prisma.auditLog.count({
        where: { action: 'FUND_ACCESS_DENIED', actorId: ids.headB },
      }),
    ).toBe(reports.length + 1);
  });

  it('UC-38: thống kê tương tác chạy SQL CTE thật trên PostgreSQL (không tích Descartes, loại HIDDEN/DELETED, lọc ANY(...::text[]), biên giờ VN và phân quyền)', async () => {
    // p1: Toàn họ, 23:30 31/01/2026 giờ VN (= 16:30 UTC), 3 cmt PUBLISHED + 1 HIDDEN + 1 DELETED + 2 reaction
    const p1 = await prisma.post.create({
      data: {
        clanId,
        branchId: null,
        authorId: ids.clanHead,
        category: 'BAO_HY',
        content: 'Bài toàn họ tháng 01',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-01-31T23:30:00.000+07:00'),
      },
    });
    await prisma.comment.createMany({
      data: [
        { postId: p1.id, authorId: ids.memberA, content: 'c1', status: ContentStatus.PUBLISHED },
        { postId: p1.id, authorId: ids.memberB, content: 'c2', status: ContentStatus.PUBLISHED },
        { postId: p1.id, authorId: ids.clanHead, content: 'c3', status: ContentStatus.PUBLISHED },
        { postId: p1.id, authorId: ids.memberA, content: 'hidden', status: ContentStatus.HIDDEN },
        { postId: p1.id, authorId: ids.memberA, content: 'deleted', status: ContentStatus.DELETED },
      ],
    });
    await prisma.reaction.createMany({
      data: [
        { postId: p1.id, accountId: ids.memberA, kind: 'LIKE' },
        { postId: p1.id, accountId: ids.memberB, kind: 'LOVE' },
      ],
    });

    // p2: Chi A, 00:15 01/03/2026 giờ VN (= 28/02 17:15 UTC), 2 cmt PUBLISHED + 1 reaction
    const p2 = await prisma.post.create({
      data: {
        clanId,
        branchId: branchA,
        authorId: ids.headA,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài Chi A đầu tháng 03',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-03-01T00:15:00.000+07:00'),
      },
    });
    await prisma.comment.createMany({
      data: [
        { postId: p2.id, authorId: ids.memberA, content: 'c4', status: ContentStatus.PUBLISHED },
        { postId: p2.id, authorId: ids.headA, content: 'c5', status: ContentStatus.PUBLISHED },
      ],
    });
    await prisma.reaction.create({
      data: { postId: p2.id, accountId: ids.memberA, kind: 'LIKE' },
    });

    // p3: Chi B, category legacy 'Báo hỷ' phải gộp vào 'BAO_HY'
    const p3 = await prisma.post.create({
      data: {
        clanId,
        branchId: branchB,
        authorId: ids.headB,
        category: 'Báo hỷ',
        content: 'Bài Chi B tháng 03',
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-03-10T10:00:00.000+07:00'),
      },
    });
    await prisma.comment.create({
      data: { postId: p3.id, authorId: ids.memberB, content: 'c6', status: ContentStatus.PUBLISHED },
    });
    await prisma.reaction.create({
      data: { postId: p3.id, accountId: ids.memberB, kind: 'JOY' },
    });

    // p4 (HIDDEN) & p5 (DELETED): phải bị loại hoàn toàn kể cả comment/reaction bên trong
    const p4 = await prisma.post.create({
      data: {
        clanId,
        branchId: null,
        authorId: ids.clanHead,
        category: 'TIN_BUON',
        content: 'Bài bị ẩn',
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-01-15T10:00:00.000+07:00'),
      },
    });
    await prisma.comment.create({
      data: { postId: p4.id, authorId: ids.memberA, content: 'skip', status: ContentStatus.PUBLISHED },
    });
    await prisma.reaction.create({
      data: { postId: p4.id, accountId: ids.memberA, kind: 'CARE' },
    });

    const p5 = await prisma.post.create({
      data: {
        clanId,
        branchId: branchA,
        authorId: ids.headA,
        category: 'GOC_HOAI_NIEM',
        content: 'Bài đã xóa',
        status: ContentStatus.DELETED,
        createdAt: new Date('2026-01-20T10:00:00.000+07:00'),
      },
    });
    await prisma.comment.create({
      data: { postId: p5.id, authorId: ids.memberA, content: 'skip', status: ContentStatus.PUBLISHED },
    });
    await prisma.reaction.create({
      data: { postId: p5.id, accountId: ids.memberA, kind: 'LIKE' },
    });

    // 1) Trưởng họ xem 2026-01..2026-03
    const headRes = await get('clanHead', '/reports/engagement?fromMonth=2026-01&toMonth=2026-03');
    expect(headRes.status).toBe(200);
    expect(headRes.body.totals).toEqual({
      postCount: 3,
      commentCount: 6,
      reactionCount: 4,
      totalInteractions: 10,
    });
    expect(headRes.body.months).toEqual([
      {
        month: '2026-01',
        label: '01/2026',
        postCount: 1,
        commentCount: 3,
        reactionCount: 2,
        totalInteractions: 5,
      },
      {
        month: '2026-02',
        label: '02/2026',
        postCount: 0,
        commentCount: 0,
        reactionCount: 0,
        totalInteractions: 0,
      },
      {
        month: '2026-03',
        label: '03/2026',
        postCount: 2,
        commentCount: 3,
        reactionCount: 2,
        totalInteractions: 5,
      },
    ]);
    expect(headRes.body.byCategory).toEqual([
      {
        category: 'BAO_HY',
        categoryLabel: 'Báo hỷ',
        postCount: 2,
        commentCount: 4,
        reactionCount: 3,
        totalInteractions: 7,
      },
      {
        category: 'KY_NIEM_GIA_DINH',
        categoryLabel: 'Kỷ niệm gia đình',
        postCount: 1,
        commentCount: 2,
        reactionCount: 1,
        totalInteractions: 3,
      },
    ]);

    // 2) Trưởng chi A lọc bằng ANY(...::text[]) -> chỉ thấy Chi A; chặn TOAN_HO và Chi B
    const headARes = await get('headA', '/reports/engagement?fromMonth=2026-01&toMonth=2026-03');
    expect(headARes.status).toBe(200);
    expect(headARes.body.scope).toBe('TRONG_CHI');
    expect(headARes.body.totals).toEqual({
      postCount: 1,
      commentCount: 2,
      reactionCount: 1,
      totalInteractions: 3,
    });
    expect((await get('headA', '/reports/engagement?scope=TOAN_HO')).status).toBe(403);
    expect((await get('headA', `/reports/engagement?branchId=${branchB}`)).status).toBe(403);

    // 3) Thành viên thường và KTV -> 403
    expect((await get('memberA', '/reports/engagement')).status).toBe(403);
    expect((await get('tech', '/reports/engagement')).status).toBe(403);

    // 4) Năm ngoài miền 1900..2200 -> 400 (không 500)
    expect(
      (await get('clanHead', '/reports/engagement?fromMonth=0000-01&toMonth=0000-01')).status,
    ).toBe(400);
    expect(
      (await get('clanHead', '/reports/engagement?fromMonth=9999-12&toMonth=9999-12')).status,
    ).toBe(400);

    // 5) Kiểm chứng độc lập múi giờ phiên Postgres (SET TIME ZONE 'Asia/Ho_Chi_Minh')
    const tzUrl = new URL(process.env.DATABASE_URL!);
    tzUrl.searchParams.set('schema', schema);
    tzUrl.searchParams.set('connection_limit', '1');
    const tzPrisma = new PrismaClient({ datasources: { db: { url: tzUrl.toString() } } });
    await tzPrisma.$connect();
    try {
      await tzPrisma.$executeRawUnsafe("SET TIME ZONE 'Asia/Ho_Chi_Minh'");
      const tzService = new EngagementReportService(
        tzPrisma as unknown as PrismaService,
        new PolicyService(),
      );
      const tzReport = await tzService.getEngagementReport(
        {
          id: ids.clanHead,
          profileId: 'unused',
          clanId,
          profileLinks: [{ clanId, profileId: 'unused' }],
          roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
        },
        { fromMonth: '2026-01', toMonth: '2026-03' },
      );
      expect(tzReport.months).toEqual(headRes.body.months);
      expect(tzReport.totals).toEqual(headRes.body.totals);
    } finally {
      await tzPrisma.$disconnect();
    }
  });
});
