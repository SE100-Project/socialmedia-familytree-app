import { ConfigModule } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  BranchesController,
  ClansController,
  ProfilesController,
  RelationshipsController,
} from './genealogy.controller';
import { GenealogyModule } from './genealogy.module';
import { ProfileUpdateRequestsController } from './profile-update-request.controller';

describe('GenealogyModule & Swagger Contract', () => {
  it('khởi tạo đầy đủ controller/provider, sinh Swagger cho UC-07/08/10/12/13 và bỏ lối ghi trực tiếp (BR-01)', async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-key';

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        GenealogyModule,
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

    expect(moduleRef.get(ClansController)).toBeDefined();
    expect(moduleRef.get(BranchesController)).toBeDefined();
    expect(moduleRef.get(ProfilesController)).toBeDefined();
    expect(moduleRef.get(RelationshipsController)).toBeDefined();
    expect(moduleRef.get(ProfileUpdateRequestsController)).toBeDefined();

    const config = new DocumentBuilder()
      .setTitle('Test API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const doc = SwaggerModule.createDocument(app, config);

    expect(doc.paths['/clans/init-status']?.get).toBeDefined();
    expect(doc.paths['/clans']?.post).toBeDefined();
    expect(doc.paths['/clans/current']?.get).toBeDefined();
    expect(doc.paths['/branches']?.get).toBeDefined();
    expect(doc.paths['/branches']?.post).toBeDefined();
    expect(doc.paths['/branches/{id}']?.patch).toBeDefined();
    expect(doc.paths['/profiles']?.get).toBeDefined();
    expect(doc.paths['/profiles/duplicates']?.get).toBeDefined();
    expect(doc.paths['/profiles/me']?.patch).toBeDefined();
    expect(doc.paths['/profiles/me/privacy']?.get).toBeDefined();
    expect(doc.paths['/profiles/me/privacy']?.put).toBeDefined();
    expect(doc.paths['/profiles/{id}/detail']?.get).toBeDefined();
    expect(doc.paths['/profiles/{id}']?.get).toBeDefined();
    expect(doc.paths['/relationships']?.get).toBeDefined();
    expect(doc.paths['/relationships/place']?.post).toBeDefined();

    // B2-07 / BR-01: Temporary direct-write routes must no longer be exposed over HTTP.
    expect(doc.paths['/profiles']?.post).toBeUndefined();
    expect(doc.paths['/profiles/{id}']?.patch).toBeUndefined();
    expect(doc.paths['/profiles/{id}']?.delete).toBeUndefined();
    expect(doc.paths['/relationships']?.post).toBeUndefined();
    expect(doc.paths['/relationships/{id}']?.delete).toBeUndefined();

    // B2-07: Profile Update Request & Approval workflow routes
    expect(doc.paths['/profile-update-requests']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests']?.get).toBeDefined();
    expect(doc.paths['/profile-update-requests/death-records']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests/death-records']?.get).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}']?.get).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}/messages']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}/cancel']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}/escalate']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}/approve']?.post).toBeDefined();
    expect(doc.paths['/profile-update-requests/{id}/reject']?.post).toBeDefined();

    const listProfilesParams = (doc.paths['/profiles']?.get?.parameters ?? []) as Array<{
      name?: string;
    }>;
    expect(listProfilesParams.some((p) => p.name === 'unlinkedOnly')).toBe(true);

    await app.close();
  });
});
