import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  AccountStatus,
  ContentStatus,
  FundScope,
  MemberStatus,
  PostEmbedType,
  Prisma,
  PrismaClient,
  RequestStatus,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { CAMPAIGN_CREATED } from '../funds/fund.events';
import { PrismaService } from '../prisma/prisma.service';
import { FeedFundCardService } from './feed-fund-card.service';
import { FeedService } from './feed.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('FeedFundCardService trên PostgreSQL (B3-17b / FR-36 / BR-13)', () => {
  const schema = `test_fund_card_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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

  it('partial unique index chặn trùng thẻ hệ thống FUNDRAISING nhưng cho phép nhiều bài thủ công và hydrate live sau đảo bút toán / xóa mềm REMOVED', async () => {
    const clan = await prisma.clan.create({ data: { clanCode: 'FC1', name: 'Họ Thử' } });
    const branch = await prisma.branch.create({ data: { clanId: clan.id, name: 'Chi Trưởng' } });

    const headAcc = await prisma.account.create({
      data: {
        accountCode: 'FCH1',
        phone: '0930000001',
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

    const donorAcc = await prisma.account.create({
      data: {
        accountCode: 'FCD1',
        phone: '0930000002',
        passwordHash: 'x',
        status: AccountStatus.ACTIVE,
      },
    });
    const donorProfile = await prisma.memberProfile.create({
      data: {
        clanId: clan.id,
        branchId: branch.id,
        accountId: donorAcc.id,
        fullName: 'Nguyễn Minh Tâm',
        gender: 'MALE',
        generation: 4,
      },
    });
    await prisma.accountProfileLink.create({
      data: { accountId: donorAcc.id, clanId: clan.id, profileId: donorProfile.id },
    });

    const fund = await prisma.fund.create({
      data: { clanId: clan.id, code: 'KH', name: 'Quỹ Khuyến Học', scope: FundScope.CLAN },
    });
    const campaign = await prisma.campaign.create({
      data: {
        fundId: fund.id,
        name: 'Học bổng 2027',
        targetAmount: new Prisma.Decimal(10_000_000),
      },
    });

    // 1) Partial unique index chặn 2 bài systemGenerated=true cho cùng (clanId, campaignId)
    await prisma.post.create({
      data: {
        clanId: clan.id,
        branchId: null,
        authorId: headAcc.id,
        category: 'KHUYEN_HOC_THANH_TICH',
        content: 'Thẻ 1',
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: { systemGenerated: true, campaignId: campaign.id },
        status: ContentStatus.PUBLISHED,
      },
    });
    await expect(
      prisma.post.create({
        data: {
          clanId: clan.id,
          branchId: null,
          authorId: headAcc.id,
          category: 'KHUYEN_HOC_THANH_TICH',
          content: 'Thẻ trùng',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { systemGenerated: true, campaignId: campaign.id },
          status: ContentStatus.PUBLISHED,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Cho phép nhiều bài thủ công cùng nhúng campaignId đó
    await prisma.post.createMany({
      data: [
        {
          clanId: clan.id,
          branchId: null,
          authorId: donorAcc.id,
          category: 'KHUYEN_HOC_THANH_TICH',
          content: 'Bài thủ công 1',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: campaign.id },
          status: ContentStatus.PUBLISHED,
        },
        {
          clanId: clan.id,
          branchId: null,
          authorId: donorAcc.id,
          category: 'KHUYEN_HOC_THANH_TICH',
          content: 'Bài thủ công 2',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: campaign.id },
          status: ContentStatus.PUBLISHED,
        },
      ],
    });

    // 2) Live hydration sau khi duyệt, xóa mềm REMOVED và đảo bút toán
    const contrib = await prisma.contributionRequest.create({
      data: {
        campaignId: campaign.id,
        requesterId: donorAcc.id,
        amount: 2_000_000,
        transferredAt: new Date('2027-01-05T00:00:00.000+07:00'),
        status: RequestStatus.APPROVED,
        honorConsent: true,
      },
    });
    const incomeTx = await prisma.fundTransaction.create({
      data: {
        fundId: fund.id,
        type: TransactionType.INCOME,
        amount: 2_000_000,
        occurredAt: new Date('2027-01-05T00:00:00.000+07:00'),
        description: 'Đóng góp',
        contributionRequestId: contrib.id,
        createdById: headAcc.id,
      },
    });

    const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
    const feedService = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
    );
    const cardService = new FeedFundCardService(prisma as unknown as PrismaService, audit);
    const viewer: AuthUser = {
      id: headAcc.id,
      profileId: headProfile.id,
      clanId: clan.id,
      profileLinks: [{ clanId: clan.id, profileId: headProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan.id, branchId: null }],
    };

    // Event cho đợt đã có thẻ -> SKIPPED
    const skipped = await cardService.handleFundEvent({
      eventType: CAMPAIGN_CREATED,
      eventId: 'pg-evt-dup',
      entityId: campaign.id,
      clanId: clan.id,
      branchId: null,
      fundId: fund.id,
      fundName: fund.name,
      name: campaign.name,
      purpose: null,
      targetAmount: 10_000_000,
      startDate: null,
      endDate: null,
      closedAt: null,
      actorId: headAcc.id,
      occurredAt: '2027-01-01T00:00:00.000Z',
    });
    expect(skipped.action).toBe('SKIPPED');

    const beforeRemove = await feedService.listPosts(viewer, {});
    expect(beforeRemove.items[0].embedPayload).toMatchObject({
      raisedAmount: 2_000_000,
      contributionCount: 1,
      honoredContributors: ['Nguyễn Minh Tâm'],
    });

    await prisma.memberProfile.update({
      where: { id: donorProfile.id },
      data: { status: MemberStatus.REMOVED },
    });
    const afterRemove = await feedService.listPosts(viewer, {});
    expect(afterRemove.items[0].embedPayload).toMatchObject({
      raisedAmount: 2_000_000,
      contributionCount: 1,
      honoredContributors: [],
    });

    await prisma.fundTransaction.create({
      data: {
        fundId: fund.id,
        type: TransactionType.EXPENSE,
        amount: 2_000_000,
        occurredAt: new Date('2027-01-06T00:00:00.000+07:00'),
        description: 'Đảo bút toán đóng góp',
        reversesId: incomeTx.id,
        createdById: headAcc.id,
      },
    });
    const afterReverse = await feedService.listPosts(viewer, {});
    expect(afterReverse.items[0].embedPayload).toMatchObject({
      raisedAmount: 0,
      contributionCount: 0,
      honoredContributors: [],
    });
  });
});
