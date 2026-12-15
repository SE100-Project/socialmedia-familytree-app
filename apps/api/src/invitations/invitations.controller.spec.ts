import {
  ConflictException,
  ForbiddenException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { RequestStatus, RoleType } from '@prisma/client';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CreateInvitationDto, ListInvitationsQueryDto, ListMyInvitationsQueryDto } from './dto';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

describe('InvitationsController HTTP & DTO Contract (UC-06 / NFR-08)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let currentUser: AuthUser;
  const mockService = {
    createInvitation: jest.fn(),
    listMyInvitations: jest.fn(),
    listInvitations: jest.fn(),
    acceptInvitation: jest.fn(),
    declineInvitation: jest.fn(),
    cancelInvitation: jest.fn(),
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
      controllers: [InvitationsController],
      providers: [{ provide: InvitationsService, useValue: mockService }],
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

  it('sinh đầy đủ đặc tả Swagger OpenAPI cho toàn bộ route /invitations/*', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Gia phả API').setVersion('0.1').addBearerAuth().build(),
    );

    expect(doc.paths['/invitations']?.post).toBeDefined();
    expect(doc.paths['/invitations/me']?.get).toBeDefined();
    expect(doc.paths['/invitations']?.get).toBeDefined();
    expect(doc.paths['/invitations/{id}/accept']?.post).toBeDefined();
    expect(doc.paths['/invitations/{id}/decline']?.post).toBeDefined();
    expect(doc.paths['/invitations/{id}/cancel']?.post).toBeDefined();
  });

  it('ValidationPipe xác thực đúng CreateInvitationDto, ListMyInvitationsQueryDto và ListInvitationsQueryDto', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const validCreate = await pipe.transform(
      {
        targetAccountCode: '  ACC00010  ',
        targetProfileId: ` ${nonV4Uuid} `,
        proposedRole: '  Thành viên Chi Trưởng  ',
      },
      { type: 'body', metatype: CreateInvitationDto },
    );
    expect(validCreate.targetAccountCode).toBe('ACC00010');
    expect(validCreate.targetProfileId).toBe(nonV4Uuid);
    expect(validCreate.proposedRole).toBe('Thành viên Chi Trưởng');

    await expect(
      pipe.transform(
        { targetAccountCode: '   ', targetProfileId: validUuid },
        { type: 'body', metatype: CreateInvitationDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { targetAccountCode: 'ACC00010', targetProfileId: 'not-a-uuid' },
        { type: 'body', metatype: CreateInvitationDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform({ cursor: 'invalid-cursor' }, { type: 'query', metatype: ListMyInvitationsQueryDto }),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { status: 'INVALID_STATUS' },
        { type: 'query', metatype: ListMyInvitationsQueryDto },
      ),
    ).rejects.toThrow();

    const validMyQuery = await pipe.transform(
      { status: RequestStatus.PENDING, limit: '15', cursor: ` ${nonV4Uuid} ` },
      { type: 'query', metatype: ListMyInvitationsQueryDto },
    );
    expect(validMyQuery.status).toBe(RequestStatus.PENDING);
    expect(validMyQuery.limit).toBe(15);
    expect(validMyQuery.cursor).toBe(nonV4Uuid);

    await expect(
      pipe.transform(
        { branchId: 'not-a-uuid' },
        { type: 'query', metatype: ListInvitationsQueryDto },
      ),
    ).rejects.toThrow();
  });

  it('trả đúng HTTP status code 201 / 200 / 400 / 403 / 409 và ParseUUIDPipe trên từng endpoint', async () => {
    // 1. POST /invitations hợp lệ -> 201
    mockService.createInvitation.mockResolvedValueOnce({
      message: 'OK',
      data: { id: validUuid, status: RequestStatus.PENDING },
    });
    const res201 = await fetch(`${baseUrl}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetAccountCode: 'ACC00010',
        targetProfileId: nonV4Uuid,
      }),
    });
    expect(res201.status).toBe(201);

    // 2. POST /invitations sai DTO (field lạ / UUID lỗi) -> 400
    const res400Body = await fetch(`${baseUrl}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetAccountCode: 'ACC00010',
        targetProfileId: 'bad-id',
        extraField: true,
      }),
    });
    expect(res400Body.status).toBe(400);

    // 3. GET /invitations/me với cursor không phải UUID -> 400; hợp lệ -> 200
    const resBadCursor = await fetch(`${baseUrl}/invitations/me?cursor=abc`);
    expect(resBadCursor.status).toBe(400);

    mockService.listMyInvitations.mockResolvedValueOnce({ items: [], nextCursor: null });
    const resMe200 = await fetch(`${baseUrl}/invitations/me?status=PENDING&limit=10`);
    expect(resMe200.status).toBe(200);
    expect(mockService.listMyInvitations).toHaveBeenCalledWith(
      currentUser,
      expect.objectContaining({ status: RequestStatus.PENDING, limit: 10 }),
    );

    // 4. POST /invitations/:id/accept với UUID sai -> 400 (ParseUUIDPipe)
    const resBadParam = await fetch(`${baseUrl}/invitations/not-a-uuid/accept`, {
      method: 'POST',
    });
    expect(resBadParam.status).toBe(400);

    // 5. POST /invitations/:id/accept thành công -> 200
    mockService.acceptInvitation.mockResolvedValueOnce({ success: true });
    const resAccept200 = await fetch(`${baseUrl}/invitations/${validUuid}/accept`, {
      method: 'POST',
    });
    expect(resAccept200.status).toBe(200);

    // 6. POST /invitations/:id/cancel không có quyền -> 403
    mockService.cancelInvitation.mockRejectedValueOnce(new ForbiddenException('Không có quyền'));
    const resCancel403 = await fetch(`${baseUrl}/invitations/${validUuid}/cancel`, {
      method: 'POST',
    });
    expect(resCancel403.status).toBe(403);

    // 7. POST /invitations/:id/decline khi đã xử lý -> 409
    mockService.declineInvitation.mockRejectedValueOnce(new ConflictException('Đã xử lý'));
    const resDecline409 = await fetch(`${baseUrl}/invitations/${validUuid}/decline`, {
      method: 'POST',
    });
    expect(resDecline409.status).toBe(409);
  });
});
