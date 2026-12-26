import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { ConflictException, INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AccountStatus, FundScope, PrismaClient, RoleType } from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { PolicyService } from '../auth/policy.service';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { CreatePostDto } from '../feed/dto';
import { FeedService } from '../feed/feed.service';
import { assertPortraitMediaValidInTx } from '../genealogy/profile.service';
import { assertNotVoucher, lockMediaForAttach } from '../media/media-lock';
import { MediaCleanupService } from '../media/media-cleanup.service';
import { MediaModule } from '../media/media.module';
import { StorageClient } from '../media/storage.client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { FundDomainEvent, FundDomainEventBus } from './fund.events';
import { FundsModule } from './funds.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;
const DAY = 86_400_000;
const dateKey = (offsetDays: number) =>
  new Date(Date.now() + 7 * 3_600_000 + offsetDays * DAY).toISOString().slice(0, 10);

/** Kho tệp trong bộ nhớ: đủ cho luồng presign → PUT → complete → đọc. */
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

type Who = 'clanHead' | 'headA' | 'headB' | 'memberA' | 'memberB' | 'tech';

describePg('Đóng góp trên PostgreSQL (B1-15 / UC-30, UC-31)', () => {
  const schema = `test_contrib_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const storage = new MemoryStorage();
  const events: FundDomainEvent[] = [];
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanFund: string;
  let branchFund: string;
  let clanCampaign: string;
  let branchCampaign: string;

  async function call(who: Who, method: string, url: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  async function upload(who: Who, content = '%PDF-1.7 biên lai', overrides: object = {}) {
    const bytes = Buffer.from(content);
    const presigned = await call(who, 'POST', '/media/presign-upload', {
      fileName: 'bien-lai.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      purpose: 'VOUCHER',
      ...overrides,
    });
    if (presigned.status !== 200) return { status: presigned.status, id: '' };
    storage.objects.set(presigned.body.storageKey, bytes);
    const id: string = presigned.body.mediaId;
    const done = await call(who, 'POST', `/media/${id}/complete`, { purpose: 'VOUCHER' });
    return { status: done.status, id };
  }

  async function submit(who: Who, campaignId: string, overrides: object = {}) {
    return call(who, 'POST', '/contributions', {
      campaignId,
      amount: 500_000,
      transferredDate: dateKey(0),
      transferContent: 'ung ho',
      receiptMediaIds: [(await upload(who)).id],
      ...overrides,
    });
  }

  const balance = async (fundId: string) =>
    (await call('clanHead', 'GET', `/funds/${fundId}`)).body.balance as number;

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
          load: [() => ({ JWT_ACCESS_SECRET: 'contrib-test-secret-1234567890' })],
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
    moduleRef.get(FundDomainEventBus).onEvent((event) => {
      events.push(event);
    });

    const clanId = (await prisma.clan.create({ data: { clanCode: 'CTA', name: 'Họ thử' } })).id;
    const branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    const branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;
    const jwt = moduleRef.get(JwtService);
    const people: Array<[Who, string | null, RoleType | null]> = [
      ['clanHead', null, RoleType.CLAN_HEAD],
      ['headA', branchA, RoleType.BRANCH_HEAD],
      ['headB', branchB, RoleType.BRANCH_HEAD],
      ['memberA', branchA, null],
      ['memberB', branchB, null],
      ['tech', null, RoleType.TECH_SUPPORT],
    ];
    for (const [index, [key, branchId, role]] of people.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `CT${index}`,
          phone: `091000000${index}`,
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
          fullName: `Tên ${key}`,
          gender: 'MALE',
          generation: 2,
          accountId: account.id,
        },
      });
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
    }

    const makeFund = async (code: string, branchId: string | null) =>
      (
        await prisma.fund.create({
          data: { clanId, branchId, code, name: code, scope: branchId ? FundScope.BRANCH : FundScope.CLAN },
        })
      ).id;
    clanFund = await makeFund('HO', null);
    branchFund = await makeFund('CHI-A', branchA);
    const makeCampaign = async (fundId: string) =>
      (
        await call('clanHead', 'POST', '/campaigns', {
          fundId,
          name: 'Đợt thử',
          targetAmount: 10_000_000,
          startDate: dateKey(-5),
          endDate: dateKey(5),
        })
      ).body.id as string;
    clanCampaign = await makeCampaign(clanFund);
    branchCampaign = await makeCampaign(branchFund);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
  });

  it('gửi yêu cầu: chờ duyệt, chưa cộng tiền, báo đúng người quản lý quỹ', async () => {
    const before = await balance(branchFund);
    const res = await submit('memberA', branchCampaign);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'PENDING',
      amount: 500_000,
      contributorName: 'Tên memberA',
      honorConsent: false,
      transferredDate: dateKey(0),
      transactionId: null,
      canReview: false,
    });
    expect(res.body.receipts).toEqual([
      expect.objectContaining({ fileName: 'bien-lai.pdf', mimeType: 'application/pdf' }),
    ]);
    expect(await balance(branchFund)).toBe(before);
    const notified = await prisma.notification.findMany({ where: { refId: res.body.id } });
    expect(notified.map((row) => row.accountId)).toEqual([ids.headA]);
  });

  it('từ chối dữ liệu sai: tiền, biên lai, ngày chuyển, tệp của người khác', async () => {
    const receiptOfB = (await upload('memberB')).id;
    const bad: object[] = [
      { amount: 0 },
      { amount: 1.5 },
      { transferContent: ' ' },
      { receiptMediaIds: [] },
      { receiptMediaIds: [receiptOfB] },
      { receiptMediaIds: [randomUUID()] },
      { transferredDate: dateKey(1) },
      { transferredDate: dateKey(-6) },
    ];
    for (const overrides of bad) {
      const res = await submit('memberA', clanCampaign, overrides);
      expect({ overrides, status: res.status }).toEqual({ overrides, status: 400 });
    }
    expect(await prisma.contributionRequest.count({ where: { campaignId: clanCampaign } })).toBe(0);
    expect((await submit('memberB', branchCampaign)).status).toBe(404);
  });

  it('tệp chứng từ: PDF giả, PDF dùng sai mục đích và video đều bị từ chối', async () => {
    expect((await upload('memberA', 'MZ không phải pdf')).status).toBe(400);
    expect((await upload('memberA', '%PDF-1', { purpose: 'POST_MEDIA' })).status).toBe(400);
    expect((await upload('memberA', 'x', { mimeType: 'video/mp4' })).status).toBe(400);
  });

  it('một biên lai không gửi được cho hai yêu cầu, kể cả gửi đồng thời', async () => {
    const receiptMediaIds = [(await upload('memberA')).id];
    const results = await Promise.all(
      [1, 2].map(() => submit('memberA', clanCampaign, { receiptMediaIds })),
    );
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it('chỉ người gửi và người quản lý quỹ xem được yêu cầu và biên lai', async () => {
    const { id, receipts } = (await submit('memberA', branchCampaign)).body;
    const mediaId = receipts[0].mediaId;
    for (const [who, allowed] of [
      ['memberA', true],
      ['headA', true],
      ['clanHead', true],
      ['headB', false],
      ['memberB', false],
      ['tech', false],
    ] as const) {
      expect([who, (await call(who, 'GET', `/contributions/${id}`)).status]).toEqual([
        who,
        allowed ? 200 : 404,
      ]);
      expect([who, (await call(who, 'GET', `/media/${mediaId}/url`)).status]).toEqual([
        who,
        allowed ? 200 : 403,
      ]);
    }
    const managed = await call('headA', 'GET', '/contributions?scope=managed&status=PENDING');
    expect(managed.body.items.find((item: { id: string }) => item.id === id).canReview).toBe(true);
    const headB = await call('headB', 'GET', '/contributions?scope=managed');
    expect(headB.body.items).toEqual([]);
    expect((await call('memberA', 'GET', '/contributions?scope=managed')).status).toBe(403);
    const mine = await call('memberA', 'GET', '/contributions?limit=100');
    expect(mine.body.items.map((item: { id: string }) => item.id)).toContain(id);
  });

  it('chứng từ khoản chi: ai xem được quỹ thì xem được, dùng lại được cho nhiều khoản chi', async () => {
    const expense = async (fundId: string, mediaAssetId: string) => {
      const { id } = await prisma.fundTransaction.create({
        data: {
          fundId,
          type: 'EXPENSE',
          amount: 1000,
          occurredAt: new Date(),
          description: 'Mua lễ vật',
          createdById: ids.clanHead,
        },
      });
      const voucher = {
        fundTransactionId: id,
        mediaAssetId,
        fileName: 'hoa-don.pdf',
        fileType: 'application/pdf',
        storageUrl: 'x',
      };
      await prisma.financialVoucher.create({ data: voucher });
      return voucher;
    };
    const status = async (who: Who, mediaId: string) =>
      (await call(who, 'GET', `/media/${mediaId}/url`)).status;

    const branchDoc = (await upload('headA')).id;
    // PDF chưa gắn vào đâu: chỉ người tải lên xem được
    expect(await status('headA', branchDoc)).toBe(200);
    expect(await status('clanHead', branchDoc)).toBe(403);
    const voucher = await expense(branchFund, branchDoc);
    await expense(branchFund, branchDoc);
    await expect(prisma.financialVoucher.create({ data: voucher })).rejects.toMatchObject({
      code: 'P2002',
    });
    for (const [who, expected] of [
      ['memberA', 200],
      ['clanHead', 200],
      ['memberB', 403],
      ['headB', 403],
      ['tech', 403],
    ] as const) {
      expect([who, await status(who, branchDoc)]).toEqual([who, expected]);
    }

    const clanDoc = (await upload('clanHead')).id;
    await expense(clanFund, clanDoc);
    expect(await status('memberB', clanDoc)).toBe(200);
    expect(await status('tech', clanDoc)).toBe(403);

    // Biên lai cá nhân dùng lại cho khoản chi vẫn không mở cho thành viên khác
    const receipt = (await submit('memberA', clanCampaign)).body.receipts[0].mediaId;
    await expense(clanFund, receipt);
    expect(await status('memberB', receipt)).toBe(403);
    expect(await status('clanHead', receipt)).toBe(200);
  });

  it('không nhận biên lai thuộc dòng họ khác hoặc đang dùng làm ảnh đại diện', async () => {
    const foreign = (await upload('memberA')).id;
    await prisma.mediaAsset.update({ where: { id: foreign }, data: { clanId: null } });
    const other = await submit('memberA', clanCampaign, { receiptMediaIds: [foreign] });
    expect(other.status).toBe(400);

    const avatar = (await upload('memberA')).id;
    await prisma.account.update({ where: { id: ids.memberA }, data: { avatarMediaId: avatar } });
    const used = await submit('memberA', clanCampaign, { receiptMediaIds: [avatar] });
    expect(used.status).toBe(409);
    await prisma.account.update({ where: { id: ids.memberA }, data: { avatarMediaId: null } });
  });

  it('sự kiện ghi nhận theo đúng lựa chọn hiện tên mới nhất', async () => {
    const { id } = (await submit('memberA', branchCampaign, { honorConsent: true })).body;
    const consent = (honorConsent: boolean) =>
      call('memberA', 'PATCH', `/contributions/${id}/honor-consent`, { honorConsent });
    const seen = () =>
      events
        .filter((event) => event.entityId === id)
        .map((event) => [event.eventType, 'honorConsent' in event && event.honorConsent]);

    // Rút đồng ý trong lúc người quản lý đang duyệt: giữ khóa dòng để lệnh duyệt phải chờ
    let approving!: ReturnType<typeof call>;
    await prisma.$transaction(async (tx) => {
      await tx.contributionRequest.update({ where: { id }, data: { honorConsent: false } });
      approving = call('headA', 'POST', `/contributions/${id}/approve`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect((await approving).status).toBe(200);
    expect(seen()).toEqual([['funds.contribution.approved', false]]);

    await consent(true);
    await consent(true);
    await consent(false);
    expect(seen().slice(1)).toEqual([
      ['funds.contribution.honor-changed', true],
      ['funds.contribution.honor-changed', false],
    ]);
  });

  it('Trưởng họ góp quỹ toàn họ: báo mọi Trưởng chi, một Trưởng chi xác nhận thay và có ghi vết', async () => {
    const before = await balance(clanFund);
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const { id, receipts } = (await submit('clanHead', clanCampaign)).body;
    const warnings = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();
    expect(warnings.filter((message) => message.includes(id))).toEqual([]);
    const receipt = `/media/${receipts[0].mediaId}/url`;
    const notified = await prisma.notification.findMany({
      where: { refId: id, type: 'CONTRIBUTION_CREATED' },
    });
    expect(notified.map((row) => row.accountId).sort()).toEqual([ids.headA, ids.headB].sort());

    // Người gửi không tự duyệt, thành viên thường không thấy
    expect((await call('clanHead', 'POST', `/contributions/${id}/approve`)).status).toBe(403);
    expect((await call('memberA', 'GET', `/contributions/${id}`)).status).toBe(404);
    expect((await call('memberA', 'POST', `/contributions/${id}/approve`)).status).toBe(403);
    expect((await call('memberA', 'GET', receipt)).status).toBe(403);

    for (const who of ['headA', 'headB'] as const) {
      expect((await call(who, 'GET', `/contributions/${id}`)).body.canReview).toBe(true);
      expect((await call(who, 'GET', receipt)).status).toBe(200);
      const list = (await call(who, 'GET', '/contributions?scope=managed&limit=100')).body.items;
      expect(list.map((item: { id: string }) => item.id)).toContain(id);
    }

    const results = await Promise.all([
      call('headA', 'POST', `/contributions/${id}/approve`),
      call('headB', 'POST', `/contributions/${id}/approve`),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await balance(clanFund)).toBe(before + 500_000);
    const [winner, loser] =
      results[0].status === 200 ? (['headA', 'headB'] as const) : (['headB', 'headA'] as const);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'APPROVE_CONTRIBUTION' },
    });
    expect(log.actorId).toBe(ids[winner]);
    expect(log.after).toMatchObject({ br10Exception: true });

    // Xử lý xong thì chỉ người đã xử lý còn xem được
    expect((await call(winner, 'GET', `/contributions/${id}`)).body.canReview).toBe(false);
    expect((await call(winner, 'GET', receipt)).status).toBe(200);
    expect((await call(loser, 'GET', `/contributions/${id}`)).status).toBe(404);
    expect((await call(loser, 'GET', receipt)).status).toBe(403);
    const list = (await call(loser, 'GET', '/contributions?scope=managed&limit=100')).body.items;
    expect(list.map((item: { id: string }) => item.id)).not.toContain(id);
  });

  it('ngoại lệ chỉ áp dụng cho yêu cầu của Trưởng họ chưa có ai khác duyệt được', async () => {
    // Thành viên góp quỹ toàn họ, Trưởng họ góp quỹ của chi khác: quy tắc cũ giữ nguyên
    const byMember = (await submit('memberA', clanCampaign)).body.id;
    expect((await call('headA', 'GET', `/contributions/${byMember}`)).status).toBe(404);
    expect((await call('headA', 'POST', `/contributions/${byMember}/approve`)).status).toBe(403);
    const toBranch = (await submit('clanHead', branchCampaign)).body.id;
    expect((await call('headB', 'GET', `/contributions/${toBranch}`)).status).toBe(404);
    expect((await call('headA', 'POST', `/contributions/${toBranch}/approve`)).status).toBe(200);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: toBranch, action: 'APPROVE_CONTRIBUTION' },
    });
    expect(log.after).not.toHaveProperty('br10Exception');
  });

  it('Trưởng họ góp quỹ của chi chưa có Trưởng chi: Trưởng chi khác xử lý thay', async () => {
    const roles = { type: RoleType.BRANCH_HEAD, accountId: ids.headA };
    await prisma.roleAssignment.updateMany({ where: roles, data: { validTo: new Date() } });
    try {
      const before = await balance(branchFund);
      const { id, receipts } = (await submit('clanHead', branchCampaign)).body;
      const notified = await prisma.notification.findMany({ where: { refId: id } });
      expect(notified.map((row) => row.accountId)).toEqual([ids.headB]);
      expect((await call('headB', 'GET', `/contributions/${id}`)).body.canReview).toBe(true);
      expect((await call('headB', 'GET', `/media/${receipts[0].mediaId}/url`)).status).toBe(200);
      const list = (await call('headB', 'GET', '/contributions?scope=managed&limit=100')).body.items;
      expect(list.map((item: { id: string }) => item.id)).toContain(id);
      expect((await call('headB', 'POST', `/contributions/${id}/approve`)).status).toBe(200);
      expect(await balance(branchFund)).toBe(before + 500_000);
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: id, action: 'APPROVE_CONTRIBUTION' },
      });
      expect(log.after).toMatchObject({ br10Exception: true });

      // Khoản của thành viên vẫn do Trưởng họ duyệt, Trưởng chi khác không thấy
      const byMember = (await submit('memberA', branchCampaign)).body.id;
      expect((await call('headB', 'GET', `/contributions/${byMember}`)).status).toBe(404);
      expect((await call('clanHead', 'POST', `/contributions/${byMember}/approve`)).status).toBe(200);
    } finally {
      await prisma.roleAssignment.updateMany({ where: roles, data: { validTo: null } });
    }
  });

  it('có Trưởng họ mới thì Trưởng chi không xử lý thay nữa', async () => {
    const { id } = (await submit('clanHead', clanCampaign)).body;
    const role = await prisma.roleAssignment.findFirstOrThrow({
      where: { accountId: ids.clanHead, type: RoleType.CLAN_HEAD },
    });
    await prisma.roleAssignment.update({ where: { id: role.id }, data: { validTo: new Date() } });
    const successor = await prisma.roleAssignment.create({
      data: { accountId: ids.memberB, clanId: role.clanId, type: RoleType.CLAN_HEAD },
    });
    try {
      expect((await call('headA', 'GET', `/contributions/${id}`)).status).toBe(404);
      expect((await call('headA', 'POST', `/contributions/${id}/approve`)).status).toBe(403);
      const res = await call('memberB', 'POST', `/contributions/${id}/reject`, { reason: 'Sai' });
      expect(res.status).toBe(200);
    } finally {
      await prisma.roleAssignment.delete({ where: { id: successor.id } });
      await prisma.roleAssignment.update({ where: { id: role.id }, data: { validTo: null } });
    }
  });

  it.each(['approve', 'reject'])(
    'đổi Trưởng họ xong trong lúc Trưởng chi đang xử lý (%s): bị từ chối và không ghi gì',
    async (action) => {
      const { id } = (await submit('clanHead', clanCampaign)).body;
      const before = await balance(clanFund);
      const denied = { actorId: ids.headA, action: 'FUND_ACCESS_DENIED', entityId: clanFund };
      const deniedBefore = await prisma.auditLog.count({ where: denied });
      const role = await prisma.roleAssignment.findFirstOrThrow({
        where: { accountId: ids.clanHead, type: RoleType.CLAN_HEAD },
      });
      let successorId: string | undefined;
      try {
        let pending!: ReturnType<typeof call>;
        await prisma.$transaction(
          async (tx) => {
            await tx.roleAssignment.update({
              where: { id: role.id },
              data: { validTo: new Date() },
            });
            const successor = await tx.roleAssignment.create({
              data: { accountId: ids.memberB, clanId: role.clanId, type: RoleType.CLAN_HEAD },
            });
            successorId = successor.id;
            pending = call('headA', 'POST', `/contributions/${id}/${action}`, { reason: 'Sai' });
            // Chỉ commit khi thao tác duyệt đã qua bước kiểm quyền đầu và đang đợi khóa vai trò
            for (let i = 0, waiting = 0; waiting === 0; i += 1) {
              if (i > 100) throw new Error('Thao tác duyệt không đợi khóa vai trò');
              await new Promise((resolve) => setTimeout(resolve, 30));
              const [row] = await tx.$queryRaw<Array<{ count: number }>>`
                SELECT COUNT(*)::int AS "count" FROM pg_stat_activity
                WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
              waiting = row.count;
            }
          },
          { timeout: 10_000 },
        );
        expect((await pending).status).toBe(403);
        const row = await prisma.contributionRequest.findUniqueOrThrow({
          where: { id },
          include: { decision: true, transaction: true },
        });
        expect(row).toMatchObject({ status: 'PENDING', decision: null, transaction: null });
        expect(await balance(clanFund)).toBe(before);
        expect(await prisma.auditLog.count({ where: denied })).toBe(deniedBefore + 1);
      } finally {
        if (successorId) await prisma.roleAssignment.deleteMany({ where: { id: successorId } });
        await prisma.roleAssignment.update({ where: { id: role.id }, data: { validTo: null } });
      }
    },
  );

  it('dòng họ chưa có Trưởng chi: yêu cầu chờ, bổ nhiệm xong thì xử lý được', async () => {
    const roles = { type: RoleType.BRANCH_HEAD, accountId: { in: [ids.headA, ids.headB] } };
    await prisma.roleAssignment.updateMany({ where: roles, data: { validTo: new Date() } });
    let id: string;
    try {
      const res = await submit('clanHead', clanCampaign);
      expect(res.status).toBe(201);
      id = res.body.id;
      expect(await prisma.notification.count({ where: { refId: id } })).toBe(0);
      expect((await call('headA', 'POST', `/contributions/${id}/approve`)).status).toBe(403);
    } finally {
      await prisma.roleAssignment.updateMany({ where: roles, data: { validTo: null } });
    }
    const res = await call('headB', 'POST', `/contributions/${id}/reject`, { reason: 'Trùng' });
    expect(res.status).toBe(200);
    expect(res.body.decision).toMatchObject({ approved: false, decidedByName: 'Tên headB' });
  });

  it('biên lai không dùng lại được làm ảnh đại diện, chân dung hoặc ảnh bài viết', async () => {
    const { receipts } = (await submit('memberA', clanCampaign)).body;
    const user = { id: ids.memberA, clanId: null, profileLinks: [], roles: [] };
    await prisma.$transaction(async (tx) => {
      const used = await lockMediaForAttach(tx, receipts[0].mediaId);
      expect(() => assertNotVoucher(used)).toThrow(ConflictException);
      const fresh = await lockMediaForAttach(tx, (await upload('memberA')).id);
      expect(() => assertNotVoucher(fresh)).not.toThrow();
    });

    // Cả ba luồng gắn ảnh đều chặn, kể cả khi biên lai là tệp ảnh
    await prisma.mediaAsset.update({
      where: { id: receipts[0].mediaId },
      data: { kind: 'IMAGE', mimeType: 'image/png' },
    });
    const service = prisma as unknown as PrismaService;
    const link = await prisma.accountProfileLink.findFirstOrThrow({
      where: { accountId: ids.memberA },
    });
    await expect(
      prisma.$transaction((tx) =>
        assertPortraitMediaValidInTx(tx, link.clanId, receipts[0].mediaId, {
          uploaderId: ids.memberA,
        }),
      ),
    ).rejects.toThrow(ConflictException);
    const jwt = app.get(JwtService);
    const auth = new AuthService(service, jwt, app.get(ConfigService), app.get(AuditService));
    await expect(auth.updateAvatar(ids.memberA, { mediaId: receipts[0].mediaId })).rejects.toThrow(
      ConflictException,
    );
    const feed = new FeedService(service, new PolicyService(), app.get(AuditService));
    await expect(
      feed.createPost(
        {
          ...user,
          clanId: link.clanId,
          profileId: link.profileId,
          profileLinks: [{ clanId: link.clanId, profileId: link.profileId }],
        },
        { content: 'x', mediaItems: [{ mediaId: receipts[0].mediaId }] } as CreatePostDto,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('gắn cùng một tệp làm biên lai và ảnh đại diện cùng lúc: luồng sau phải đợi và bị từ chối', async () => {
    const contributionRequestId = (await submit('memberA', clanCampaign)).body.id;
    const media = await upload('memberA');
    await prisma.mediaAsset.update({
      where: { id: media.id },
      data: { kind: 'IMAGE', mimeType: 'image/png' },
    });
    const auth = new AuthService(
      prisma as unknown as PrismaService,
      app.get(JwtService),
      app.get(ConfigService),
      app.get(AuditService),
    );
    let avatar!: Promise<unknown>;
    await prisma.$transaction(async (tx) => {
      await lockMediaForAttach(tx, media.id);
      avatar = auth.updateAvatar(ids.memberA, { mediaId: media.id }).catch((err) => err);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.financialVoucher.create({
        data: {
          contributionRequestId,
          mediaAssetId: media.id,
          fileName: 'a.png',
          fileType: 'image/png',
          fileSize: 1,
          storageUrl: 'a',
        },
      });
    });
    expect(await avatar).toBeInstanceOf(ConflictException);
  });

  it('giữ thứ tự biên lai; không đổi lựa chọn hiện tên sau khi bị từ chối', async () => {
    const receiptMediaIds = [];
    for (let i = 0; i < 4; i += 1) receiptMediaIds.push((await upload('memberA')).id);
    const { id, receipts } = (await submit('memberA', branchCampaign, { receiptMediaIds })).body;
    expect(receipts.map((r: { mediaId: string }) => r.mediaId)).toEqual(receiptMediaIds);

    await call('headA', 'POST', `/contributions/${id}/reject`, { reason: 'Sai số tiền' });
    const res = await call('memberA', 'PATCH', `/contributions/${id}/honor-consent`, {
      honorConsent: true,
    });
    expect(res.status).toBe(409);
  });

  it('phân trang: con trỏ sai hoặc ngoài phạm vi trả 400, các trang không trùng không sót', async () => {
    const own = (await submit('memberB', clanCampaign)).body.id;
    for (const cursor of ['khong-hop-le', randomUUID(), own]) {
      expect((await call('memberA', 'GET', `/contributions?cursor=${cursor}`)).status).toBe(400);
    }
    // `own` cùng quỹ nhưng còn chờ duyệt, không nằm trong danh sách ghi nhận
    for (const cursor of ['khong-hop-le', randomUUID(), own]) {
      expect((await call('memberA', 'GET', `/contributions/honors?cursor=${cursor}`)).status).toBe(
        400,
      );
    }
    const all = (await call('memberA', 'GET', '/contributions?limit=100')).body.items;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { items: { id: string }[]; nextCursor: string | null } } = await call(
        'memberA',
        'GET',
        `/contributions?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.body.items.map((item) => item.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((item: { id: string }) => item.id));
  });

  it('tài khoản cũ chỉ liên kết qua hồ sơ vẫn hiện đúng tên', async () => {
    const { id } = (await submit('memberA', branchCampaign)).body;
    const link = await prisma.accountProfileLink.findFirstOrThrow({
      where: { accountId: ids.memberA },
    });
    await prisma.accountProfileLink.delete({ where: { id: link.id } });
    try {
      const view = await call('headA', 'GET', `/contributions/${id}`);
      expect(view.body.contributorName).toBe('Tên memberA');
    } finally {
      await prisma.accountProfileLink.create({ data: link });
    }
  });

  it('biên lai đang dùng không bị xóa tay hay bị lượt dọn tệp mồ côi xóa', async () => {
    const mediaId = (await submit('memberA', clanCampaign)).body.receipts[0].mediaId;
    expect((await call('memberA', 'DELETE', `/media/${mediaId}`)).status).toBe(409);
    await app.get(MediaCleanupService).cleanupOrphans(new Date(Date.now() + 3 * DAY));
    const asset = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: mediaId } });
    expect(asset.status).toBe('READY');
  });

  it('duyệt đồng thời nhiều lần chỉ ghi một khoản thu và cộng tiền một lần', async () => {
    const before = await balance(branchFund);
    const { id } = (await submit('memberA', branchCampaign)).body;
    const results = await Promise.all(
      (['headA', 'clanHead', 'headA', 'clanHead'] as const).map((who) =>
        call(who, 'POST', `/contributions/${id}/approve`),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 409, 409, 409]);
    expect(await balance(branchFund)).toBe(before + 500_000);
    expect(await prisma.fundTransaction.count({ where: { contributionRequestId: id } })).toBe(1);
    expect(await prisma.approvalDecision.count({ where: { contributionRequestId: id } })).toBe(1);
    expect(
      await prisma.notification.count({ where: { refId: id, type: 'CONTRIBUTION_APPROVED' } }),
    ).toBe(1);
    expect(events.filter((event) => event.entityId === id)).toEqual([
      expect.objectContaining({ eventType: 'funds.contribution.approved', honorConsent: false }),
    ]);
    const rejected = await call('headA', 'POST', `/contributions/${id}/reject`, { reason: 'x' });
    expect(rejected.status).toBe(409);
  });

  it('duyệt và từ chối cùng lúc chỉ một kết quả thắng', async () => {
    const before = await balance(branchFund);
    const { id } = (await submit('memberA', branchCampaign)).body;
    const [approve, reject] = await Promise.all([
      call('headA', 'POST', `/contributions/${id}/approve`),
      call('clanHead', 'POST', `/contributions/${id}/reject`, { reason: 'x' }),
    ]);
    expect([approve.status, reject.status].sort()).toEqual([200, 409]);
    expect(await balance(branchFund)).toBe(before + (approve.status === 200 ? 500_000 : 0));
  });

  it('từ chối phải có lý do, không cộng tiền', async () => {
    const before = await balance(clanFund);
    const { id } = (await submit('memberB', clanCampaign)).body;
    expect((await call('clanHead', 'POST', `/contributions/${id}/reject`, {})).status).toBe(400);
    const res = await call('clanHead', 'POST', `/contributions/${id}/reject`, {
      reason: 'Không khớp sao kê',
    });
    expect(res.body).toMatchObject({
      status: 'REJECTED',
      transactionId: null,
      decision: { approved: false, reason: 'Không khớp sao kê', decidedByName: 'Tên clanHead' },
    });
    expect(await balance(clanFund)).toBe(before);
  });

  it('không tự duyệt; ngoài phạm vi bị từ chối và ghi vết', async () => {
    const own = (await submit('headA', branchCampaign)).body.id;
    expect((await call('headA', 'POST', `/contributions/${own}/approve`)).status).toBe(403);
    expect((await call('clanHead', 'POST', `/contributions/${own}/approve`)).status).toBe(200);

    const clanWide = (await submit('memberA', clanCampaign)).body.id;
    const inBranchA = (await submit('memberA', branchCampaign)).body.id;
    expect((await call('headA', 'POST', `/contributions/${clanWide}/approve`)).status).toBe(403);
    expect((await call('headB', 'POST', `/contributions/${inBranchA}/approve`)).status).toBe(404);
    expect((await call('tech', 'POST', `/contributions/${clanWide}/approve`)).status).toBe(403);
    expect(
      await prisma.auditLog.count({
        where: { action: 'FUND_ACCESS_DENIED', actorId: ids.headB, entityId: branchFund },
      }),
    ).toBe(1);
    expect(
      await prisma.fundTransaction.count({
        where: { contributionRequestId: { in: [clanWide, inBranchA] } },
      }),
    ).toBe(0);
  });

  it('đợt đã đóng không nhận thêm, yêu cầu gửi trước đó vẫn duyệt được', async () => {
    const campaign = (
      await call('clanHead', 'POST', '/campaigns', {
        fundId: clanFund,
        name: 'Đợt sẽ đóng',
        targetAmount: 1000,
        startDate: dateKey(0),
        endDate: dateKey(1),
      })
    ).body.id;
    const { id } = (await submit('memberA', campaign)).body;
    await call('clanHead', 'POST', `/campaigns/${campaign}/close`, { reason: 'đủ' });
    expect((await submit('memberA', campaign)).status).toBe(409);
    expect((await call('clanHead', 'POST', `/contributions/${id}/approve`)).status).toBe(200);
  });

  it('danh sách ghi nhận chỉ có người đồng ý, đã duyệt, chưa bị đảo và không lộ số tiền', async () => {
    const honors = async (who: Who = 'memberB') =>
      (await call(who, 'GET', `/contributions/honors?campaignId=${clanCampaign}`)).body.items;
    const agreed = (await submit('memberA', clanCampaign, { honorConsent: true })).body.id;
    const silent = (await submit('memberB', clanCampaign)).body.id;
    expect(await honors()).toEqual([]);
    for (const id of [agreed, silent]) await call('clanHead', 'POST', `/contributions/${id}/approve`);
    expect(await honors()).toEqual([
      {
        contributionId: agreed,
        contributorName: 'Tên memberA',
        campaignId: clanCampaign,
        campaignName: 'Đợt thử',
        transferredDate: dateKey(0),
      },
    ]);

    const consent = (who: Who, id: string, honorConsent: boolean) =>
      call(who, 'PATCH', `/contributions/${id}/honor-consent`, { honorConsent });
    expect((await consent('memberB', agreed, false)).status).toBe(404);
    expect((await consent('memberA', agreed, false)).status).toBe(200);
    expect(await honors()).toEqual([]);

    await consent('memberB', silent, true);
    expect(await honors()).toHaveLength(1);
    const income = await prisma.fundTransaction.findUniqueOrThrow({
      where: { contributionRequestId: silent },
    });
    await prisma.fundTransaction.create({
      data: {
        fundId: clanFund,
        type: 'EXPENSE',
        amount: income.amount,
        occurredAt: new Date(),
        description: 'đảo',
        reversesId: income.id,
        createdById: ids.clanHead,
      },
    });
    expect(await honors()).toEqual([]);
  });
});
