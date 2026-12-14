import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccountStatus, RoleType } from '@prisma/client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { AuditModule } from './audit.module';
import { AuditQueryService } from './audit-query.service';
import { AuditService } from './audit.service';

describe('AuditQueryService Integration Test (UC-40 / FR-46: Tra cứu nhật ký thay đổi)', () => {
  let moduleRef: TestingModule;
  let queryService: AuditQueryService;
  let auditService: AuditService;
  let prisma: PrismaService;

  let clanId: string;
  let branchTruongId: string;
  let branchThuId: string;

  let clanHeadUser: AuthUser;
  let branchHeadUser: AuthUser;
  let memberUser: AuthUser;
  let techSupportUser: AuthUser;

  const createdAuditIds: string[] = [];
  let logBranch1Id: string;
  let logBranch2Id: string;
  let logTechRoleId: string;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-uc40';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        AuthModule,
      ],
    }).compile();

    queryService = moduleRef.get<AuditQueryService>(AuditQueryService);
    auditService = moduleRef.get<AuditService>(AuditService);
    prisma = moduleRef.get<PrismaService>(PrismaService);

    const clan = await prisma.clan.findUniqueOrThrow({
      where: { clanCode: 'CLAN-NGUYEN-DG' },
      include: { branches: true },
    });
    clanId = clan.id;
    branchTruongId = clan.branches.find((b) => b.name === 'Chi Trưởng')!.id;
    branchThuId = clan.branches.find((b) => b.name === 'Chi Thứ')!.id;

    const loadAuthUser = async (phone: string): Promise<AuthUser> => {
      const acc = await prisma.account.findUniqueOrThrow({
        where: { phone },
        include: {
          profile: { select: { id: true, clanId: true } },
          accountProfileLinks: { select: { clanId: true, profileId: true } },
          roles: { where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] } },
        },
      });
      return {
        id: acc.id,
        accountCode: acc.accountCode,
        phone: acc.phone,
        email: acc.email,
        status: acc.status,
        profileId: acc.profile?.id ?? acc.accountProfileLinks[0]?.profileId ?? null,
        clanId: acc.profile?.clanId ?? acc.accountProfileLinks[0]?.clanId ?? acc.roles[0]?.clanId ?? null,
        profileLinks: acc.accountProfileLinks.map((l) => ({
          clanId: l.clanId,
          profileId: l.profileId,
        })),
        roles: acc.roles.map((r) => ({ type: r.type, clanId: r.clanId, branchId: r.branchId })),
      };
    };

    clanHeadUser = await loadAuthUser('0901000001');
    branchHeadUser = await loadAuthUser('0901000002');
    memberUser = await loadAuthUser('0901000003');
    techSupportUser = {
      id: '00000000-0000-4000-8000-000000000099',
      accountCode: 'TECH99999',
      phone: '0901000099',
      email: 'tech@example.com',
      status: AccountStatus.ACTIVE,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
    };

    const tag = `UC40_${Date.now()}`;

    // 1. Nhật ký thuộc Chi Trưởng
    await auditService.log({
      actorId: branchHeadUser.id,
      action: `UPDATE_${tag}`,
      entityType: 'JOIN_REQUEST',
      entityId: `${tag}-branch1`,
      before: { status: 'PENDING', clanId, branchId: branchTruongId },
      after: { status: 'APPROVED', clanId, branchId: branchTruongId },
    });
    const row1 = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: `${tag}-branch1` },
    });
    logBranch1Id = row1.id;
    createdAuditIds.push(row1.id);

    // 2. Nhật ký thuộc Chi Thứ
    await auditService.log({
      actorId: clanHeadUser.id,
      action: `UPDATE_${tag}`,
      entityType: 'JOIN_REQUEST',
      entityId: `${tag}-branch2`,
      before: { status: 'PENDING', clanId, branchId: branchThuId },
      after: { status: 'APPROVED', clanId, branchId: branchThuId },
    });
    const row2 = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: `${tag}-branch2` },
    });
    logBranch2Id = row2.id;
    createdAuditIds.push(row2.id);

    // 3. Nhật ký kỹ thuật / phân quyền (ROLE_ASSIGNMENT)
    await auditService.log({
      actorId: clanHeadUser.id,
      action: `CHANGE_ROLE_${tag}`,
      entityType: 'ROLE_ASSIGNMENT',
      entityId: `${tag}-role`,
      after: { clanId, role: 'BRANCH_HEAD' },
    });
    const row3 = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: `${tag}-role` },
    });
    logTechRoleId = row3.id;
    createdAuditIds.push(row3.id);
  });

  afterAll(async () => {
    if (createdAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { id: { in: createdAuditIds } },
      });
    }
    await moduleRef.close();
  });

  it('chặn thành viên thường không có quyền tra cứu nhật ký (403)', async () => {
    await expect(queryService.listAuditLogs(memberUser, {})).rejects.toThrow(ForbiddenException);
    await expect(queryService.getAuditLogById(memberUser, logBranch1Id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('Trưởng họ tra cứu toàn họ, lọc theo branchId / actorId / action / thời gian và phân trang cursor', async () => {
    const all = await queryService.listAuditLogs(clanHeadUser, { limit: 100 });
    expect(all.items.some((i) => i.id === logBranch1Id)).toBe(true);
    expect(all.items.some((i) => i.id === logBranch2Id)).toBe(true);
    expect(all.items.some((i) => i.id === logTechRoleId)).toBe(true);

    // Kiểm tra actor được nạp kèm
    const log1 = all.items.find((i) => i.id === logBranch1Id);
    expect(log1?.actor?.id).toBe(branchHeadUser.id);
    expect(log1?.actor?.accountCode).toBe(branchHeadUser.accountCode);

    // Lọc theo branchId = Chi Thứ -> chỉ thấy logBranch2
    const onlyBranch2 = await queryService.listAuditLogs(clanHeadUser, {
      branchId: branchThuId,
      limit: 50,
    });
    expect(onlyBranch2.items.some((i) => i.id === logBranch2Id)).toBe(true);
    expect(onlyBranch2.items.some((i) => i.id === logBranch1Id)).toBe(false);

    // Phân trang cursor với limit=1
    const page1 = await queryService.listAuditLogs(clanHeadUser, { limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await queryService.listAuditLogs(clanHeadUser, {
      limit: 1,
      cursor: page1.nextCursor!,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);

    // from > to -> 400 BadRequest
    await expect(
      queryService.listAuditLogs(clanHeadUser, {
        from: '2026-12-31T00:00:00.000Z',
        to: '2026-01-01T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('Trưởng chi chỉ thấy nhật ký thuộc chi mình (NFR-01) và bị chặn 403 khi xem chi khác', async () => {
    const branchLogs = await queryService.listAuditLogs(branchHeadUser, { limit: 100 });
    expect(branchLogs.items.some((i) => i.id === logBranch1Id)).toBe(true);
    expect(branchLogs.items.some((i) => i.id === logBranch2Id)).toBe(false);

    // Lọc trực tiếp branchId của Chi Thứ -> 403
    await expect(
      queryService.listAuditLogs(branchHeadUser, { branchId: branchThuId }),
    ).rejects.toThrow(ForbiddenException);

    // Xem chi tiết bản ghi Chi Trưởng -> OK; bản ghi Chi Thứ -> 403; không tồn tại -> 404
    const detail1 = await queryService.getAuditLogById(branchHeadUser, logBranch1Id);
    expect(detail1.id).toBe(logBranch1Id);

    await expect(queryService.getAuditLogById(branchHeadUser, logBranch2Id)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      queryService.getAuditLogById(branchHeadUser, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toThrow(NotFoundException);
  });

  it('Kỹ thuật viên chỉ thấy nhật ký kỹ thuật/phân quyền (ROLE_ASSIGNMENT, ACCOUNT...) và bị chặn lọc chi hoặc thực thể nội bộ', async () => {
    const techLogs = await queryService.listAuditLogs(techSupportUser, { limit: 100 });
    expect(techLogs.items.some((i) => i.id === logTechRoleId)).toBe(true);
    expect(techLogs.items.some((i) => i.id === logBranch1Id)).toBe(false);
    expect(techLogs.items.some((i) => i.id === logBranch2Id)).toBe(false);

    await expect(
      queryService.listAuditLogs(techSupportUser, { branchId: branchTruongId }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      queryService.listAuditLogs(techSupportUser, { entityType: 'MEMBER_PROFILE' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(queryService.getAuditLogById(techSupportUser, logBranch1Id)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
