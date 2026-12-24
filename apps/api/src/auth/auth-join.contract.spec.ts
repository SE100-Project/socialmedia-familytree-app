import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { AuditModule } from '../audit/audit.module';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { JoinController } from '../join/join.controller';
import { JoinModule } from '../join/join.module';
import {
  ApproveJoinRequestDto,
  CreateJoinRequestDto,
  RejectJoinRequestDto,
} from '../join/dto';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthModule } from './auth.module';
import { LoginDto, PersonalInfoDto, RegisterDto } from './dto';

describe('BE-1 Modules Swagger & DTO Validation Contract (B1-04, B1-05, B1-06..08)', () => {
  it('sinh đầy đủ đặc tả Swagger OpenAPI cho /auth/* và /join-requests/* cùng schema DTO', async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-key';

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        AuthModule,
        GenealogyModule,
        JoinModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $connect: jest.fn(),
        $disconnect: jest.fn(),
      })
      .compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    expect(moduleRef.get(AuthController)).toBeDefined();
    expect(moduleRef.get(JoinController)).toBeDefined();

    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Gia phả API').setVersion('0.1').addBearerAuth().build(),
    );

    // Kiểm tra các endpoint Auth & Join
    expect(doc.paths['/auth/register']?.post).toBeDefined();
    expect(doc.paths['/auth/login']?.post).toBeDefined();
    expect(doc.paths['/auth/logout']?.post).toBeDefined();
    expect(doc.paths['/auth/me']?.get).toBeDefined();
    expect(doc.paths['/join-requests']?.post).toBeDefined();
    expect(doc.paths['/join-requests']?.get).toBeDefined();
    expect(doc.paths['/join-requests/me']?.get).toBeDefined();
    expect(doc.paths['/join-requests/{id}/approve']?.post).toBeDefined();
    expect(doc.paths['/join-requests/{id}/reject']?.post).toBeDefined();
    expect(doc.paths['/join-requests/{id}/escalate']?.post).toBeDefined();
    expect(doc.paths['/join-requests/{id}/cancel']?.post).toBeDefined();

    // Kiểm tra Swagger schemas đã có đủ thuộc tính (không bị rỗng {})
    const schemas = doc.components?.schemas as Record<
      string,
      { properties?: Record<string, unknown>; required?: string[] }
    >;
    expect(Object.keys(schemas?.RegisterDto?.properties ?? {})).toEqual(
      expect.arrayContaining(['phone', 'email', 'password']),
    );
    expect(Object.keys(schemas?.LoginDto?.properties ?? {})).toEqual(
      expect.arrayContaining(['identifier', 'phone', 'password']),
    );
    expect(Object.keys(schemas?.CreateJoinRequestDto?.properties ?? {})).toEqual(
      expect.arrayContaining([
        'kind',
        'referenceCode',
        'declaredRelation',
        'relationKind',
        'relativeName',
      ]),
    );
    expect(schemas?.CreateJoinRequestDto?.required).toEqual(
      expect.arrayContaining(['kind', 'referenceCode']),
    );
    expect(Object.keys(schemas?.ApproveJoinRequestDto?.properties ?? {})).toEqual(
      expect.arrayContaining(['profileId', 'newProfileData', 'placement', 'reason']),
    );
    expect(Object.keys(schemas?.RejectJoinRequestDto?.properties ?? {})).toEqual(
      expect.arrayContaining(['reason']),
    );

    await app.close();
  });

  it('ValidationPipe (NFR-08) kiểm tra đúng RegisterDto, LoginDto và các DTO JoinRequest', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    // FR-01: email rỗng/khoảng trắng được chuyển thành undefined và hợp lệ
    const regOk = await pipe.transform(
      {
        phone: ' 0901234567 ',
        email: '   ',
        password: 'Password123!',
        displayName: '  Nguyễn Thảo Vy ',
        gender: 'FEMALE',
        birthDate: '',
      },
      { type: 'body', metatype: RegisterDto },
    );
    expect(regOk.phone).toBe('0901234567');
    expect(regOk.email).toBeUndefined();
    expect(regOk.displayName).toBe('Nguyễn Thảo Vy');
    expect(regOk.birthDate).toBeUndefined();

    // Họ tên / giới tính tùy chọn ở tầng API (bắt buộc trên giao diện), nhưng giới tính sai bị từ chối
    const regMinimal = await pipe.transform(
      { phone: '0901234567', password: 'Password123!' },
      { type: 'body', metatype: RegisterDto },
    );
    expect(regMinimal.displayName).toBeUndefined();
    await expect(
      pipe.transform(
        { phone: '0901234567', password: 'Password123!', gender: 'UNKNOWN' },
        { type: 'body', metatype: RegisterDto },
      ),
    ).rejects.toThrow();

    // PersonalInfoDto (cập nhật thông tin cá nhân): bắt buộc họ tên và giới tính
    await expect(
      pipe.transform({ displayName: ' ' }, { type: 'body', metatype: PersonalInfoDto }),
    ).rejects.toThrow();

    // Ngày sinh sai định dạng bị từ chối
    await expect(
      pipe.transform(
        {
          phone: '0901234567',
          password: 'Password123!',
          displayName: 'Nguyễn Thảo Vy',
          gender: 'FEMALE',
          birthDate: '20/05/1998',
        },
        { type: 'body', metatype: RegisterDto },
      ),
    ).rejects.toThrow();

    // Email sai định dạng bị từ chối
    await expect(
      pipe.transform(
        {
          phone: '0901234567',
          email: 'sai-dinh-dang',
          password: 'Password123!',
          displayName: 'Nguyễn Thảo Vy',
          gender: 'FEMALE',
        },
        { type: 'body', metatype: RegisterDto },
      ),
    ).rejects.toThrow();

    // LoginDto thiếu mật khẩu bị từ chối
    await expect(
      pipe.transform({ identifier: '0901000001', password: '' }, { type: 'body', metatype: LoginDto }),
    ).rejects.toThrow();

    // CreateJoinRequestDto chỉ có khoảng trắng ở referenceCode bị từ chối
    await expect(
      pipe.transform(
        { kind: 'BY_CLAN_CODE', referenceCode: '   ', declaredRelation: 'Cháu đời 5' },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();

    // FR-05: CreateJoinRequestDto (BY_CLAN_CODE) thiếu hoặc chỉ khoảng trắng ở declaredRelation bị từ chối
    await expect(
      pipe.transform(
        { kind: 'BY_CLAN_CODE', referenceCode: 'CLAN-NGUYEN-DG' },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();
    await expect(
      pipe.transform(
        { kind: 'BY_CLAN_CODE', referenceCode: 'CLAN-NGUYEN-DG', declaredRelation: '   ' },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();

    // FR-04: CreateJoinRequestDto (BY_ACCOUNT_CODE) thiếu hoặc chỉ khoảng trắng ở declaredRelation bị từ chối
    await expect(
      pipe.transform(
        { kind: 'BY_ACCOUNT_CODE', referenceCode: 'ACC00003' },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();
    await expect(
      pipe.transform(
        { kind: 'BY_ACCOUNT_CODE', referenceCode: 'ACC00003', declaredRelation: '   ' },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();

    // CreateJoinRequestDto hợp lệ: cắt khoảng trắng ở referenceCode và declaredRelation
    const joinOk = await pipe.transform(
      {
        kind: 'BY_ACCOUNT_CODE',
        referenceCode: ' ACC00003 ',
        declaredRelation: '  Con trai ông Bình  ',
      },
      { type: 'body', metatype: CreateJoinRequestDto },
    );
    expect(joinOk.referenceCode).toBe('ACC00003');
    expect(joinOk.declaredRelation).toBe('Con trai ông Bình');

    // ApproveJoinRequestDto: generation âm hoặc fullName chỉ khoảng trắng bị từ chối
    await expect(
      pipe.transform(
        {
          newProfileData: { fullName: 'Nguyễn Văn A', gender: 'MALE', generation: -2 },
        },
        { type: 'body', metatype: ApproveJoinRequestDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        {
          newProfileData: { fullName: '   ', gender: 'MALE', generation: 4 },
        },
        { type: 'body', metatype: ApproveJoinRequestDto },
      ),
    ).rejects.toThrow();

    // RejectJoinRequestDto: lý do toàn khoảng trắng bị từ chối ngay tại pipe
    await expect(
      pipe.transform({ reason: '    ' }, { type: 'body', metatype: RejectJoinRequestDto }),
    ).rejects.toThrow();

    // UC-04 (1.3): quan hệ có cấu trúc CHILD_OF với BY_CLAN_CODE bắt buộc relativeName, không bắt buộc declaredRelation
    const structuredClanOk = await pipe.transform(
      {
        kind: 'BY_CLAN_CODE',
        referenceCode: 'CLAN-NGUYEN-DG',
        relationKind: 'CHILD_OF',
        relativeName: '  Nguyễn Văn An  ',
      },
      { type: 'body', metatype: CreateJoinRequestDto },
    );
    expect(structuredClanOk.relativeName).toBe('Nguyễn Văn An');
    expect(structuredClanOk.declaredRelation).toBeUndefined();

    await expect(
      pipe.transform(
        {
          kind: 'BY_CLAN_CODE',
          referenceCode: 'CLAN-NGUYEN-DG',
          relationKind: 'CHILD_OF',
        },
        { type: 'body', metatype: CreateJoinRequestDto },
      ),
    ).rejects.toThrow();

    // UC-04 (1.3): quan hệ có cấu trúc với BY_ACCOUNT_CODE không bắt buộc relativeName hay declaredRelation
    const structuredAccOk = await pipe.transform(
      {
        kind: 'BY_ACCOUNT_CODE',
        referenceCode: 'ACC00003',
        relationKind: 'SPOUSE_OF',
      },
      { type: 'body', metatype: CreateJoinRequestDto },
    );
    expect(structuredAccOk.relationKind).toBe('SPOUSE_OF');

    // UC-05 (1.4): ApproveJoinRequestDto validate placement CONNECT & UNDETERMINED
    const approveConnectOk = await pipe.transform(
      {
        newProfileData: { fullName: 'Nguyễn Văn Mới', gender: 'MALE' },
        placement: {
          mode: 'CONNECT',
          relation: 'CHILD_OF',
          relativeProfileId: '550e8400-e29b-41d4-a716-446655440001',
        },
      },
      { type: 'body', metatype: ApproveJoinRequestDto },
    );
    expect(approveConnectOk.placement?.mode).toBe('CONNECT');

    await expect(
      pipe.transform(
        {
          newProfileData: { fullName: 'Nguyễn Văn Mới', gender: 'MALE' },
          placement: { mode: 'CONNECT', relation: 'CHILD_OF' },
        },
        { type: 'body', metatype: ApproveJoinRequestDto },
      ),
    ).rejects.toThrow();
  });
});
