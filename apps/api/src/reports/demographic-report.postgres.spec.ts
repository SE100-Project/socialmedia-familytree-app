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
  CalendarType,
  Gender,
  MemberStatus,
  PrismaClient,
  ProfileRequestType,
  RelationType,
  RequestStatus,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { StorageClient } from '../media/storage.client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { ReportsModule } from './reports.module';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

type Who = 'clanHead' | 'headA' | 'headB' | 'memberA' | 'tech';

describePg('Báo cáo nhân khẩu và biến động trên PostgreSQL (B2-13 / UC-36)', () => {
  const schema = `test_demo_reports_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who, string>;
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let clanId: string;
  let branchA: string;
  let branchB: string;
  let branchEmpty: string;

  async function request(who: Who, url: string) {
    return fetch(`${baseUrl}/api${url}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokens[who]}` },
    });
  }

  async function get(who: Who, url: string) {
    const res = await request(who, url);
    return { status: res.status, body: await res.json() };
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
          load: [() => ({ JWT_ACCESS_SECRET: 'demographic-reports-secret-1234567890' })],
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

    clanId = (await prisma.clan.create({ data: { clanCode: 'NKTEST', name: 'Họ Nhân Khẩu' } })).id;
    branchA = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
    branchB = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;
    branchEmpty = (await prisma.branch.create({ data: { clanId, name: 'Chi Trống' } })).id;

    const jwt = moduleRef.get(JwtService);
    const accounts: Array<[Who, string | null, RoleType | null, string, Gender]> = [
      ['clanHead', null, RoleType.CLAN_HEAD, 'Trưởng Họ', Gender.MALE],
      ['headA', branchA, RoleType.BRANCH_HEAD, 'Trưởng Chi A', Gender.MALE],
      ['headB', branchB, RoleType.BRANCH_HEAD, 'Trưởng Chi B', Gender.FEMALE],
      ['memberA', branchA, null, 'Thành Viên A', Gender.MALE],
      ['tech', null, RoleType.TECH_SUPPORT, '', Gender.OTHER],
    ];

    const profileIds: Record<string, string> = {};
    for (const [idx, [key, branchId, role, fullName, gender]] of accounts.entries()) {
      const account = await prisma.account.create({
        data: {
          accountCode: `NK${idx}`,
          phone: `093000000${idx}`,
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
          accountId: key === 'memberA' ? null : account.id,
          fullName,
          gender,
          generation: 2,
          birthDate: key === 'memberA' ? new Date('1995-05-05T00:00:00.000Z') : null,
          status: MemberStatus.ALIVE,
        },
      });
      profileIds[key] = profile.id;
      await prisma.accountProfileLink.create({
        data: { accountId: account.id, clanId, profileId: profile.id },
      });
    }

    // Hồ sơ chưa có tài khoản, sinh trong năm 2026
    const babyA = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchA,
        fullName: 'Bé An',
        gender: Gender.FEMALE,
        generation: 3,
        birthDate: new Date('2026-03-15T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
      },
    });
    // Hồ sơ đã mất ở Chi B, không rõ thế hệ
    await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchB,
        fullName: 'Cụ B',
        gender: Gender.MALE,
        generation: null,
        birthDate: new Date('1930-01-01T00:00:00.000Z'),
        deathDate: new Date('2026-07-01T00:00:00.000Z'),
        status: MemberStatus.DECEASED,
      },
    });
    // Cụ Thủy tổ mất âm lịch năm 1750 -> không được lỗi 400 khi truy vấn năm 2026
    await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchB,
        fullName: 'Cụ Thủy Tổ',
        gender: Gender.MALE,
        generation: 1,
        deathDate: new Date('1750-05-15T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
        status: MemberStatus.DECEASED,
      },
    });
    // Hồ sơ mất 20/12 âm lịch 2025 -> rơi vào 07/02/2026 dương lịch
    await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchB,
        fullName: 'Cụ Âm Lịch',
        gender: Gender.FEMALE,
        generation: 1,
        deathDate: new Date('2025-12-20T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
        status: MemberStatus.DECEASED,
      },
    });
    // Hồ sơ đặt birthDateScope = PRIVATE (sinh năm 2026) để kiểm chứng ẩn với Trưởng chi
    const privateBirthA = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchA,
        fullName: 'Bé Riêng Tư',
        gender: Gender.MALE,
        generation: 3,
        birthDate: new Date('2026-11-05T00:00:00.000Z'),
        status: MemberStatus.ALIVE,
      },
    });
    await prisma.privacySetting.create({
      data: {
        profileId: privateBirthA.id,
        birthDateScope: VisibilityScope.PRIVATE,
      },
    });
    // Hồ sơ REMOVED (BR-13)
    const removedA = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchA,
        fullName: 'Tên Nhạy Cảm',
        gender: Gender.FEMALE,
        generation: 3,
        birthDate: new Date('2026-01-10T00:00:00.000Z'),
        status: MemberStatus.REMOVED,
      },
    });

    // Quan hệ kết hôn liên chi năm 2026
    await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: profileIds.headA,
        toId: profileIds.headB,
        startDate: new Date('2026-06-20T00:00:00.000Z'),
        active: true,
      },
    });
    // Quan hệ kết hôn với người REMOVED năm 2026 -> phải che tên
    await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: profileIds.memberA,
        toId: removedA.id,
        startDate: new Date('2026-08-08T00:00:00.000Z'),
        active: true,
      },
    });
    // Quan hệ kết hôn thiếu ngày
    await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: profileIds.clanHead,
        toId: babyA.id,
        startDate: null,
        active: true,
      },
    });
    // Quan hệ kết hôn đã hủy (active = false)
    await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: profileIds.clanHead,
        toId: profileIds.headB,
        startDate: new Date('2026-09-09T00:00:00.000Z'),
        active: false,
      },
    });

    // Yêu cầu cập nhật PENDING -> KHÔNG được tính vào báo cáo nhân khẩu
    await prisma.profileUpdateRequest.create({
      data: {
        clanId,
        branchId: branchA,
        requesterId: ids.memberA,
        type: ProfileRequestType.ADD_CHILD,
        proposed: { fullName: 'Hồ Sơ Chờ Duyệt', gender: 'MALE' },
        status: RequestStatus.PENDING,
      },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }).catch(async () => {
        await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      });
      await prisma.$disconnect();
    }
  });

  it('tổng hợp chính xác trên Postgres thật, tách tài khoản/hồ sơ, bỏ yêu cầu PENDING và che BR-13', async () => {
    const { status, body } = await get('clanHead', '/reports/demographics?year=2026');
    expect(status).toBe(200);
    expect(body.summary).toMatchObject({
      totalProfiles: 9, // clanHead, headA, headB, memberA, babyA, privateBirthA, cụ B, cụ Thủy Tổ, cụ Âm Lịch (bỏ removedA và PENDING)
      aliveCount: 6,
      deceasedCount: 3,
      removedCount: 1,
      linkedAccountCount: 4,
      unlinkedProfileCount: 5,
      branchCount: 3,
      unknownGenerationCount: 1,
    });
    expect(body.byBranch.map((b: any) => [b.branchName, b.count])).toEqual([
      ['Chi A', 4],
      ['Chi B', 4],
      ['Chi Trống', 0],
      ['Chưa phân chi', 1],
    ]);
    expect(body.changes.birthCount).toBe(2);
    expect(body.changes.hiddenBirthCount).toBe(0);
    expect(body.changes.deathCount).toBe(2); // Cụ B (dương 2026) + Cụ Âm Lịch (20/12 Ất Tỵ -> 07/02/2026)
    expect(body.changes.marriageCount).toBe(2);
    expect(body.changes.missingMarriageDateCount).toBe(1);
    expect(JSON.stringify(body)).not.toContain('Tên Nhạy Cảm');
    expect(JSON.stringify(body)).not.toContain('Hồ Sơ Chờ Duyệt');

    // Trưởng chi không thấy Bé Riêng Tư trong cả births lẫn byMonth
    const headARes = await get('headA', '/reports/demographics?year=2026');
    expect(headARes.status).toBe(200);
    expect(headARes.body.changes.birthCount).toBe(2);
    expect(headARes.body.changes.hiddenBirthCount).toBe(1);
    expect(headARes.body.changes.births.map((b: any) => b.fullName)).toEqual(['Bé An']);
    expect(headARes.body.changes.byMonth.reduce((s: number, m: any) => s + m.birthCount, 0)).toBe(1);
    expect(headARes.body.changes.byMonth[10].birthCount).toBe(0); // tháng 11 bị ẩn

    // Năm 2025 không cộng nhầm Cụ Âm Lịch
    const year2025 = await get('clanHead', '/reports/demographics?year=2025');
    expect(year2025.status).toBe(200);
    expect(year2025.body.changes.deathCount).toBe(0);

    const emptyBranch = await get('clanHead', `/reports/demographics?branchId=${branchEmpty}&year=2026`);
    expect(emptyBranch.status).toBe(200);
    expect(emptyBranch.body.summary.totalProfiles).toBe(0);
    expect(emptyBranch.body.changes.marriages).toEqual([]);
  });

  it('phân quyền báo cáo & AuditLog EXPORT_DEMOGRAPHIC_REPORT đúng phạm vi (UC-40 / NFR-01)', async () => {
    expect((await get('memberA', '/reports/demographics')).status).toBe(403);
    expect((await get('tech', '/reports/demographics')).status).toBe(403);
    expect((await get('headA', `/reports/demographics?branchId=${branchB}`)).status).toBe(403);
    expect((await get('headA', '/reports/demographics?scope=CLAN')).status).toBe(403);

    const exportA = await request('headA', '/reports/demographics/export?year=2026');
    expect(exportA.status).toBe(200);
    expect(exportA.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(exportA.headers.get('cache-control')).toBe('no-store');
    expect(exportA.headers.get('x-content-type-options')).toBe('nosniff');
    expect(exportA.headers.get('content-disposition')).toBe(
      'attachment; filename="bao-cao-nhan-khau_2026.csv"',
    );
    const bytes = Buffer.from(await exportA.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = bytes.toString('utf8');
    expect(csv).not.toContain('Tên Nhạy Cảm');
    expect(csv).not.toContain('Bé Riêng Tư');

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'EXPORT_DEMOGRAPHIC_REPORT', actorId: ids.headA },
    });
    const sees = async (who: Who) =>
      (await get(who, '/audit-logs?limit=100')).body.items.some((item: any) => item.id === log.id);

    expect(await sees('clanHead')).toBe(true);
    expect(await sees('headA')).toBe(true);
    expect(await sees('headB')).toBe(false);
    expect(await sees('tech')).toBe(false);
    expect((await get('tech', `/audit-logs/${log.id}`)).status).toBe(403);
  });
});
