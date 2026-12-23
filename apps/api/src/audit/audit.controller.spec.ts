import {
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { RoleType } from '@prisma/client';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { AuditController } from './audit.controller';
import { AuditQueryService } from './audit-query.service';
import { ListAuditLogsQueryDto } from './dto';
import { PrismaService } from '../prisma/prisma.service';

describe('AuditController HTTP & DTO Contract (UC-40 / NFR-08)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let currentUser: AuthUser;
  const mockQueryService = {
    listAuditLogs: jest.fn(),
    getAuditLogById: jest.fn(),
  };

  const validUuid = '40be3e41-4758-473e-84a8-665ccabeb24f';
  const nonV4Uuid = '11111111-1111-1111-8111-111111111111';

  beforeAll(async () => {
    currentUser = {
      id: validUuid,
      accountCode: 'ACC00001',
      profileId: nonV4Uuid,
      clanId: nonV4Uuid,
      profileLinks: [{ clanId: nonV4Uuid, profileId: nonV4Uuid }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: nonV4Uuid, branchId: null }],
    };

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      controllers: [AuditController],
      providers: [{ provide: AuditQueryService, useValue: mockQueryService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => { user?: AuthUser } } }) => {
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('sinh đầy đủ đặc tả Swagger OpenAPI cho /audit-logs và /audit-logs/{id}', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Gia phả API').setVersion('0.1').addBearerAuth().build(),
    );

    expect(doc.paths['/audit-logs']?.get).toBeDefined();
    expect(doc.paths['/audit-logs/{id}']?.get).toBeDefined();
  });

  it('ValidationPipe xác thực đúng cursor, actorId, branchId (@IsUUID all) và mốc thời gian from/to', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const ok = await pipe.transform(
      {
        cursor: ` ${nonV4Uuid} `,
        actorId: ` ${nonV4Uuid} `,
        branchId: ` ${validUuid} `,
        from: '2026-12-01',
        to: '2026-12-14',
        limit: '25',
      },
      { type: 'query', metatype: ListAuditLogsQueryDto },
    );
    expect(ok.cursor).toBe(nonV4Uuid);
    expect(ok.actorId).toBe(nonV4Uuid);
    expect(ok.branchId).toBe(validUuid);
    expect(ok.limit).toBe(25);

    // cursor không phải UUID -> 400
    await expect(
      pipe.transform({ cursor: 'abc' }, { type: 'query', metatype: ListAuditLogsQueryDto }),
    ).rejects.toThrow();

    // actorId / branchId không phải UUID -> 400
    await expect(
      pipe.transform({ actorId: 'not-uuid' }, { type: 'query', metatype: ListAuditLogsQueryDto }),
    ).rejects.toThrow();
    await expect(
      pipe.transform({ branchId: 'not-uuid' }, { type: 'query', metatype: ListAuditLogsQueryDto }),
    ).rejects.toThrow();
  });

  it('trả đúng HTTP 200 / 400 / 403 / 404 qua AuditController với ParseUUIDPipe và ValidationPipe', async () => {
    // cursor sai định dạng -> 400 (không 500)
    const badCursorRes = await fetch(`${baseUrl}/audit-logs?cursor=abc`);
    expect(badCursorRes.status).toBe(400);

    // hợp lệ -> 200
    mockQueryService.listAuditLogs.mockResolvedValueOnce({ items: [], nextCursor: null });
    const okListRes = await fetch(
      `${baseUrl}/audit-logs?cursor=${nonV4Uuid}&branchId=${nonV4Uuid}&to=2026-12-14`,
    );
    expect(okListRes.status).toBe(200);

    // :id sai UUID -> 400
    const badIdRes = await fetch(`${baseUrl}/audit-logs/invalid-id`);
    expect(badIdRes.status).toBe(400);

    // 403 & 404
    mockQueryService.getAuditLogById.mockRejectedValueOnce(new ForbiddenException('Ngoài phạm vi'));
    const forbiddenRes = await fetch(`${baseUrl}/audit-logs/${validUuid}`);
    expect(forbiddenRes.status).toBe(403);

    mockQueryService.getAuditLogById.mockRejectedValueOnce(new NotFoundException('Không tồn tại'));
    const notFoundRes = await fetch(`${baseUrl}/audit-logs/${validUuid}`);
    expect(notFoundRes.status).toBe(404);
  });

  it('AuditQueryService bao gồm nhánh SQL PRIVACY_SETTING cho cả Trưởng họ (CLAN_HEAD) và Trưởng chi (BRANCH_HEAD)', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const prismaMock = {
      $queryRaw: queryRaw,
      account: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const svc = new AuditQueryService(prismaMock);

    const clanHead: AuthUser = {
      id: validUuid,
      clanId: nonV4Uuid,
      profileId: nonV4Uuid,
      profileLinks: [{ clanId: nonV4Uuid, profileId: nonV4Uuid }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: nonV4Uuid, branchId: null }],
    };
    await svc.listAuditLogs(clanHead, { entityType: 'PRIVACY_SETTING' });
    const clanSqlObj = queryRaw.mock.calls[0][0] as { strings?: readonly string[] };
    const clanSqlText = (clanSqlObj.strings ?? []).join(' ');
    expect(clanSqlText).toContain(`"entityType" = 'PRIVACY_SETTING'`);
    expect(clanSqlText).toContain(`FROM "PrivacySetting" ps`);
    expect(clanSqlText).toContain(`mp."clanId"`);

    queryRaw.mockClear();

    const branchHead: AuthUser = {
      id: validUuid,
      clanId: nonV4Uuid,
      profileId: nonV4Uuid,
      profileLinks: [{ clanId: nonV4Uuid, profileId: nonV4Uuid }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: nonV4Uuid, branchId: validUuid }],
    };
    await svc.listAuditLogs(branchHead, { entityType: 'PRIVACY_SETTING' });
    const branchSqlObj = queryRaw.mock.calls[0][0] as { strings?: readonly string[] };
    const branchSqlText = (branchSqlObj.strings ?? []).join(' ');
    expect(branchSqlText).toContain(`"entityType" = 'PRIVACY_SETTING'`);
    expect(branchSqlText).toContain(`FROM "PrivacySetting" ps`);
    expect(branchSqlText).toContain(`mp."branchId"`);
  });
});
