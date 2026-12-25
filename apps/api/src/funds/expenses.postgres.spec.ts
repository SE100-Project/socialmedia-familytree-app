import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AccountStatus, FundScope, PrismaClient, RoleType } from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { MediaModule } from '../media/media.module';
import { StorageClient } from '../media/storage.client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { FundsModule } from './funds.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;
const DAY = 86_400_000;
const dateKey = (offsetDays: number) =>
  new Date(Date.now() + 7 * 3_600_000 + offsetDays * DAY).toISOString().slice(0, 10);

class MemoryStorage {
  readonly objects = new Map<string, Buffer>();
  presignPutObject = async ({ key }: { key: string }) => `memory://${key}`;
  presignGetObject = async ({ key }: { key: string }) => `memory://${key}`;
  headObject = async (key: string) => {
    const body = this.objects.get(key);
    return body ? { contentLength: body.length } : null;
  };
  getObjectRange = async (key: string, start: number, end: number) =>
    this.objects.get(key)!.subarray(start, end + 1);
  getObjectBuffer = async (key: string) => this.objects.get(key)!;
  deleteObject = async (key: string) => {
    this.objects.delete(key);
  };
}

type Who = 'clanHead' | 'headA' | 'memberA' | 'memberB' | 'otherClan';

describePg('Khoản chi, bút toán đảo và điều chỉnh trên PostgreSQL (B2-11 / UC-32)', () => {
  const schema = `test_expenses_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const storage = new MemoryStorage();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;
  let branchB: string;

  async function call(
    who: Who,
    method: string,
    url: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokens[who]}`,
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  async function uploadVoucher(who: Who, content = '%PDF-1.7 hoa don') {
    const bytes = Buffer.from(`${content}-${randomUUID()}`);
    const presigned = await call(who, 'POST', '/media/presign-upload', {
      fileName: 'hoa-don.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      purpose: 'VOUCHER',
    });
    expect(presigned.status).toBe(200);
    storage.objects.set(presigned.body.storageKey, bytes);
    const id: string = presigned.body.mediaId;
    const done = await call(who, 'POST', `/media/${id}/complete`, { purpose: 'VOUCHER' });
    expect(done.status).toBe(200);
    return id;
  }

  async function createFundWithBalance(
    openingBalance: number,
    scope: FundScope = FundScope.CLAN,
    branchId: string | null = null,
  ) {
    const fund = await prisma.fund.create({
      data: {
        clanId,
        branchId,
        scope,
        code: `EX-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Quỹ kiểm thử chi',
        purpose: 'Kiểm thử UC-32',
        openingBalance,
      },
    });
    return fund;
  }

  const getBalance = async (who: Who, fundId: string) =>
    (await call(who, 'GET', `/funds/${fundId}`)).body.balance as number;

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
          load: [() => ({ JWT_ACCESS_SECRET: 'expenses-test-secret-1234567890' })],
        }),
        PrismaModule,
        AuditModule,
        MediaModule,
        FundsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(StorageClient)
      .useValue(storage)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

    clanId = (await prisma.clan.create({ data: { clanCode: 'EXA', name: 'Họ Chi' } })).id;
    const otherClanId = (await prisma.clan.create({ data: { clanCode: 'EXB', name: 'Họ Khác' } }))
      .id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;

    const jwt = moduleRef.get(JwtService);
    const people: Array<[Who, string, string | null, RoleType | null]> = [
      ['clanHead', clanId, null, RoleType.CLAN_HEAD],
      ['headA', clanId, branchA, RoleType.BRANCH_HEAD],
      ['memberA', clanId, branchA, null],
      ['memberB', clanId, branchB, null],
      ['otherClan', otherClanId, null, RoleType.CLAN_HEAD],
    ];

    for (const [idx, [key, targetClan, targetBranch, role]] of people.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `EX${idx}`,
          phone: `092000000${idx}`,
          passwordHash: 'x',
          status: AccountStatus.ACTIVE,
        },
      });
      ids[key] = account.id;
      tokens[key] = await jwt.signAsync({ sub: account.id });
      const profile = await prisma.memberProfile.create({
        data: {
          clanId: targetClan,
          branchId: targetBranch,
          accountId: account.id,
          fullName: key,
          gender: 'MALE',
          generation: 2,
        },
      });
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId: targetClan, profileId: profile.id },
      });
      if (role) {
        await prisma.roleAssignment.create({
          data: { accountId: account.id, clanId: targetClan, branchId: targetBranch, type: role },
        });
      }
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('T32-1 & T32-2: chi đúng bằng số dư về 0; chi vượt số dư trả 409', async () => {
    const fund = await createFundWithBalance(500_000);
    const v1 = await uploadVoucher('clanHead');
    const over = await call('clanHead', 'POST', '/fund-transactions/expenses', {
      fundId: fund.id,
      amount: 600_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Nhà sách A',
      description: 'Vượt số dư',
      voucherMediaIds: [v1],
    });
    expect(over.status).toBe(409);

    const exact = await call('clanHead', 'POST', '/fund-transactions/expenses', {
      fundId: fund.id,
      amount: 500_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Nhà sách A',
      description: 'Chi hết quỹ',
      voucherMediaIds: [v1],
    });
    expect(exact.status).toBe(201);
    expect(exact.body).toMatchObject({
      type: 'EXPENSE',
      amount: 500_000,
      beneficiaryName: 'Nhà sách A',
      balanceAfter: 0,
    });
    expect(await getBalance('clanHead', fund.id)).toBe(0);
  });

  it('T32-3: hai khoản chi đồng thời tổng vượt số dư -> chỉ 1 thành công, 1 trả 409, số dư không âm', async () => {
    const fund = await createFundWithBalance(1_000_000);
    const [v1, v2] = await Promise.all([uploadVoucher('clanHead'), uploadVoucher('clanHead')]);
    const results = await Promise.all([
      call('clanHead', 'POST', '/fund-transactions/expenses', {
        fundId: fund.id,
        amount: 600_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Đơn vị 1',
        description: 'Chi 1',
        voucherMediaIds: [v1],
      }),
      call('clanHead', 'POST', '/fund-transactions/expenses', {
        fundId: fund.id,
        amount: 600_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Đơn vị 2',
        description: 'Chi 2',
        voucherMediaIds: [v2],
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await getBalance('clanHead', fund.id)).toBe(400_000);
  });

  it('T32-4, T32-6, T32-7, T32-8: bút toán đảo bắt buộc lý do, chống đảo 2 lần/đồng thời, cấm đảo bút toán đảo', async () => {
    const fund = await createFundWithBalance(1_000_000);
    const v1 = await uploadVoucher('clanHead');
    const created = (
      await call('clanHead', 'POST', '/fund-transactions/expenses', {
        fundId: fund.id,
        amount: 300_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Cửa hàng hoa',
        description: 'Mua hoa lễ giỗ',
        voucherMediaIds: [v1],
      })
    ).body;

    // T32-6: thiếu lý do -> 400
    expect(
      (await call('clanHead', 'POST', `/fund-transactions/${created.id}/reverse`, {})).status,
    ).toBe(400);

    // T32-4 & T32-7: đảo đồng thời -> chỉ 1 thành công, 1 trả 409
    const reverses = await Promise.all(
      [1, 2].map(() =>
        call('clanHead', 'POST', `/fund-transactions/${created.id}/reverse`, {
          reason: 'Ghi nhầm chứng từ',
        }),
      ),
    );
    expect(reverses.map((r) => r.status).sort()).toEqual([200, 409]);
    const reversal = reverses.find((r) => r.status === 200)!.body;
    expect(reversal).toMatchObject({
      type: 'INCOME',
      amount: 300_000,
      reversesId: created.id,
      balanceAfter: 1_000_000,
    });

    // Giao dịch gốc không bị xóa/sửa
    const originalAfter = await prisma.fundTransaction.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(Number(originalAfter.amount)).toBe(300_000);

    // AuditLog lưu lý do đảo
    const revAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: reversal.id, action: 'REVERSE_FUND_TRANSACTION' },
    });
    expect(revAudit.reason).toBe('Ghi nhầm chứng từ');

    // T32-8: cấm đảo một bút toán đảo -> 400
    expect(
      (
        await call('clanHead', 'POST', `/fund-transactions/${reversal.id}/reverse`, {
          reason: 'Thử đảo lại bút toán đảo',
        })
      ).status,
    ).toBe(400);

    // Giao dịch bị đảo đơn thuần không còn giao dịch thay thế hiệu lực -> currentTransactionId: null
    const historyAfterReverse = await call(
      'clanHead',
      'GET',
      `/fund-transactions/${created.id}/history`,
    );
    expect(historyAfterReverse.status).toBe(200);
    expect(historyAfterReverse.body.rootTransactionId).toBe(created.id);
    expect(historyAfterReverse.body.currentTransactionId).toBeNull();
  });

  it('T32-5: đảo khoản thu làm số dư âm -> trả 409', async () => {
    const fund = await createFundWithBalance(0);
    const income = await prisma.fundTransaction.create({
      data: {
        fundId: fund.id,
        type: 'INCOME',
        amount: 500_000,
        occurredAt: new Date(),
        description: 'Thu đầu kỳ',
        createdById: ids.clanHead,
      },
    });
    const v1 = await uploadVoucher('clanHead');
    await call('clanHead', 'POST', '/fund-transactions/expenses', {
      fundId: fund.id,
      amount: 300_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Bên A',
      description: 'Chi 300k',
      voucherMediaIds: [v1],
    });
    // Còn 200k nên đảo khoản thu 500k sẽ làm âm -> 409
    const denied = await call('clanHead', 'POST', `/fund-transactions/${income.id}/reverse`, {
      reason: 'Nhập sai khoản thu',
    });
    expect(denied.status).toBe(409);
    expect(await getBalance('clanHead', fund.id)).toBe(200_000);
  });

  it('T32-9 & T32-13: bắt buộc chứng từ và người thụ hưởng hợp lệ (<= 150 ký tự)', async () => {
    const fund = await createFundWithBalance(500_000);
    const v1 = await uploadVoucher('clanHead');

    // T32-9: thiếu chứng từ
    expect(
      (
        await call('clanHead', 'POST', '/fund-transactions/expenses', {
          fundId: fund.id,
          amount: 100_000,
          occurredDate: dateKey(0),
          beneficiaryName: 'Nhà sách',
          description: 'Thiếu chứng từ',
          voucherMediaIds: [],
        })
      ).status,
    ).toBe(400);

    // T32-13: người thụ hưởng trống hoặc quá 150 ký tự
    for (const beneficiaryName of ['', '   ', 'A'.repeat(151)]) {
      expect(
        (
          await call('clanHead', 'POST', '/fund-transactions/expenses', {
            fundId: fund.id,
            amount: 100_000,
            occurredDate: dateKey(0),
            beneficiaryName,
            description: 'Sai người thụ hưởng',
            voucherMediaIds: [v1],
          })
        ).status,
      ).toBe(400);
    }
  });

  it('T32-10, T32-11 & T32-14: điều chỉnh một bước, kiểm số dư cuối và duyệt chuỗi lịch sử nhiều cấp', async () => {
    const fund = await createFundWithBalance(1_000_000);
    const v1 = await uploadVoucher('clanHead');
    const original = (
      await call('clanHead', 'POST', '/fund-transactions/expenses', {
        fundId: fund.id,
        amount: 300_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Người A',
        description: 'Khoản gốc',
        voucherMediaIds: [v1],
      })
    ).body;

    // T32-11: số tiền mới vượt số dư sau khi hoàn lại gốc (1_000_000) -> 409, không tạo gì
    const tooLarge = await call('clanHead', 'POST', `/fund-transactions/${original.id}/adjust`, {
      reason: 'Điều chỉnh quá lớn',
      amount: 1_200_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Người B',
      description: 'Quá hạn mức',
      voucherMediaIds: [v1],
    });
    expect(tooLarge.status).toBe(409);
    expect(await prisma.fundTransaction.count({ where: { fundId: fund.id } })).toBe(1);

    // T32-10: điều chỉnh lần 1 (300k -> 400k, tái sử dụng cùng chứng từ quỹ)
    const adj1 = await call('clanHead', 'POST', `/fund-transactions/${original.id}/adjust`, {
      reason: 'Sửa hóa đơn lần 1',
      amount: 400_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Người B',
      description: 'Thay thế 1',
      voucherMediaIds: [v1],
    });
    expect(adj1.status).toBe(200);
    expect(adj1.body.fundBalance).toBe(600_000);
    const rep1Id: string = adj1.body.replacementTransaction.id;
    expect(adj1.body.reversalTransaction.reversesId).toBe(original.id);
    expect(adj1.body.replacementTransaction.adjustmentOfId).toBe(original.id);

    // T32-14: điều chỉnh tiếp replacement 1 (400k -> 250k)
    const v2 = await uploadVoucher('clanHead');
    const adj2 = await call('clanHead', 'POST', `/fund-transactions/${rep1Id}/adjust`, {
      reason: 'Sửa hóa đơn lần 2',
      amount: 250_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Người C',
      description: 'Thay thế 2',
      voucherMediaIds: [v2],
    });
    expect(adj2.status).toBe(200);
    expect(adj2.body.fundBalance).toBe(750_000);
    const rep2Id: string = adj2.body.replacementTransaction.id;

    // Điều chỉnh lại gốc đã bị đảo -> 409
    const reAdjustOriginal = await call(
      'clanHead',
      'POST',
      `/fund-transactions/${original.id}/adjust`,
      {
        reason: 'Thử điều chỉnh lại gốc',
        amount: 200_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Người D',
        description: 'Không hợp lệ',
        voucherMediaIds: [v2],
      },
    );
    expect(reAdjustOriginal.status).toBe(409);

    // History trả đủ cả chuỗi từ bất kỳ node nào trong chuỗi
    const history = await call('memberA', 'GET', `/fund-transactions/${rep2Id}/history`);
    expect(history.status).toBe(200);
    expect(history.body.rootTransactionId).toBe(original.id);
    expect(history.body.currentTransactionId).toBe(rep2Id);
    expect(history.body.entries.map((e: { stepType: string }) => e.stepType)).toEqual([
      'ORIGINAL',
      'REVERSAL',
      'REPLACEMENT',
      'REVERSAL',
      'REPLACEMENT',
    ]);
  });

  it('T32-12: duyệt đóng góp và ghi chi đồng thời trên cùng quỹ được tuần tự hóa đúng số dư', async () => {
    const fund = await createFundWithBalance(400_000);
    const campaign = (
      await call('clanHead', 'POST', '/campaigns', {
        fundId: fund.id,
        name: 'Đợt song song',
        targetAmount: 1_000_000,
        startDate: dateKey(0),
        endDate: dateKey(5),
      })
    ).body;
    const contribVoucher = await uploadVoucher('memberA');
    const contrib = (
      await call('memberA', 'POST', '/contributions', {
        campaignId: campaign.id,
        amount: 300_000,
        transferredDate: dateKey(0),
        transferContent: 'ung ho',
        receiptMediaIds: [contribVoucher],
      })
    ).body;

    const expVoucher = await uploadVoucher('clanHead');
    // Chặn dùng lại biên lai đóng góp làm chứng từ khoản chi (409)
    const reuseReceipt = await call('clanHead', 'POST', '/fund-transactions/expenses', {
      fundId: fund.id,
      amount: 100_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Bên X',
      description: 'Thử dùng biên lai',
      voucherMediaIds: [contribVoucher],
    });
    expect(reuseReceipt.status).toBe(409);

    const [approveRes, expenseRes] = await Promise.all([
      call('clanHead', 'POST', `/contributions/${contrib.id}/approve`),
      call('clanHead', 'POST', '/fund-transactions/expenses', {
        fundId: fund.id,
        amount: 350_000,
        occurredDate: dateKey(0),
        beneficiaryName: 'Bên Y',
        description: 'Chi song song',
        voucherMediaIds: [expVoucher],
      }),
    ]);
    expect(approveRes.status).toBe(200);
    expect(expenseRes.status).toBe(201);
    expect(await getBalance('clanHead', fund.id)).toBe(350_000);
  });

  it('Chống trừ tiền hai lần khi retry bằng Idempotency-Key & kiểm soát quyền BR-10', async () => {
    const branchFund = await createFundWithBalance(1_000_000, FundScope.BRANCH, branchA);
    const clanFund = await createFundWithBalance(1_000_000, FundScope.CLAN, null);
    const [v1, v2] = await Promise.all([uploadVoucher('headA'), uploadVoucher('headA')]);
    const idemKey = `retry-${randomUUID()}`;
    const payload = {
      fundId: branchFund.id,
      amount: 200_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Nhà in',
      description: 'In gia phả',
      voucherMediaIds: [v1, v2],
    };

    const [r1, r2] = await Promise.all([
      call('headA', 'POST', '/fund-transactions/expenses', payload, { 'Idempotency-Key': idemKey }),
      call('headA', 'POST', '/fund-transactions/expenses', payload, { 'Idempotency-Key': idemKey }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.id).toBe(r2.body.id);
    expect(r1.body.balanceAfter).toBe(800_000);
    expect(r2.body.balanceAfter).toBe(800_000);
    expect(await getBalance('headA', branchFund.id)).toBe(800_000);

    // Thực hiện thêm khoản chi khác làm thay đổi số dư hiện tại, rồi replay đảo thứ tự chứng từ:
    // vẫn khớp id gốc và trả balanceAfter tại thời điểm tạo giao dịch gốc (800_000).
    const v3 = await uploadVoucher('headA');
    const laterExpense = await call('headA', 'POST', '/fund-transactions/expenses', {
      fundId: branchFund.id,
      amount: 100_000,
      occurredDate: dateKey(0),
      beneficiaryName: 'Văn phòng phẩm',
      description: 'Chi sau',
      voucherMediaIds: [v3],
    });
    expect(laterExpense.status).toBe(201);
    expect(await getBalance('headA', branchFund.id)).toBe(700_000);

    const replayReordered = await call(
      'headA',
      'POST',
      '/fund-transactions/expenses',
      { ...payload, voucherMediaIds: [v2, v1] },
      { 'Idempotency-Key': idemKey },
    );
    expect(replayReordered.status).toBe(201);
    expect(replayReordered.body.id).toBe(r1.body.id);
    expect(replayReordered.body.balanceAfter).toBe(800_000);

    // Cùng Idempotency-Key gửi đồng thời trên 2 quỹ khác nhau -> chỉ 1 thành công, 1 trả 409
    const [vc1, vc2] = await Promise.all([uploadVoucher('clanHead'), uploadVoucher('clanHead')]);
    const crossFundKey = `cross-${randomUUID()}`;
    const [cross1, cross2] = await Promise.all([
      call(
        'clanHead',
        'POST',
        '/fund-transactions/expenses',
        { ...payload, fundId: clanFund.id, voucherMediaIds: [vc1] },
        { 'Idempotency-Key': crossFundKey },
      ),
      call(
        'clanHead',
        'POST',
        '/fund-transactions/expenses',
        { ...payload, fundId: branchFund.id, voucherMediaIds: [vc2] },
        { 'Idempotency-Key': crossFundKey },
      ),
    ]);
    expect([cross1.status, cross2.status].sort()).toEqual([201, 409]);

    // Cùng Idempotency-Key nhưng payload khác -> 409
    const conflictRetry = await call(
      'headA',
      'POST',
      '/fund-transactions/expenses',
      { ...payload, amount: 250_000 },
      { 'Idempotency-Key': idemKey },
    );
    expect(conflictRetry.status).toBe(409);

    // BR-10: thành viên cùng chi bị 403 + audit, thành viên chi khác bị 404 + audit
    expect(
      (await call('memberA', 'POST', '/fund-transactions/expenses', payload)).status,
    ).toBe(403);
    expect(
      (await call('memberB', 'POST', '/fund-transactions/expenses', payload)).status,
    ).toBe(404);
    expect((await call('memberB', 'GET', `/fund-transactions/${r1.body.id}`)).status).toBe(404);
    expect((await call('memberA', 'GET', `/fund-transactions/${r1.body.id}`)).status).toBe(200);
    const denials = await prisma.auditLog.findMany({
      where: { action: 'FUND_ACCESS_DENIED', entityId: branchFund.id },
    });
    expect(denials.map((d) => d.actorId).sort()).toEqual([ids.memberA, ids.memberB].sort());
  });
});
