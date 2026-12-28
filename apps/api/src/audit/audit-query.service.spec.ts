import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  JoinRequestKind,
  MemberStatus,
  Prisma,
  ProfileRequestType,
  RelationType,
  RequestStatus,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { AuditModule } from './audit.module';
import { AuditQueryService, redactAuditPayload } from './audit-query.service';
import { AuditService } from './audit.service';

describe('AuditQueryService Integration Test (UC-40 / FR-46 / NFR-01 / NFR-10)', () => {
  let moduleRef: TestingModule;
  let queryService: AuditQueryService;
  let auditService: AuditService;
  let prisma: PrismaService;

  let clanId: string;
  let branchTruongId: string;
  let branchThuId: string;

  // Dòng họ thứ 2 để kiểm chứng cách ly chéo giữa 2 dòng họ & user đa vai trò
  let clan2Id: string;
  let clan2BranchId: string;

  let clanHeadUser: AuthUser;
  let branchHeadUser: AuthUser;
  let memberUser: AuthUser;
  let techSupportUserClan1: AuthUser;
  let techSupportUserClan2: AuthUser;
  let clan2HeadUser: AuthUser;
  let multiRoleUser: AuthUser;

  const createdAuditIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdProfileIds: string[] = [];
  const createdRelationshipIds: string[] = [];
  const createdJoinRequestIds: string[] = [];
  const createdProfileUpdateRequestIds: string[] = [];
  const createdInvitationIds: string[] = [];
  const createdPrivacySettingIds: string[] = [];

  let logBranch1Id: string;
  let logBranch2Id: string;
  let logTechRoleClan1Id: string;
  let logTechClan2Id: string;
  let logRealRelationshipId: string;
  let logRealJoinCancelId: string;
  let logRealAccountLockId: string;
  let logRealProfileUpdateReqId: string;
  let logRealInvitationId: string;
  let logRealPrivacySettingId: string;
  let logClan2BranchId: string;
  let logSystemActorNullId: string;
  let logSensitiveRedactId: string;
  let logDateOnlyTestId: string;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-uc40';

    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuditModule, AuthModule],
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
        clanId:
          acc.profile?.clanId ?? acc.accountProfileLinks[0]?.clanId ?? acc.roles[0]?.clanId ?? null,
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

    const suffix = Date.now().toString().slice(-6);
    const tag = `UC40_${suffix}`;

    // Tạo dòng họ thứ 2 và Chi X thuộc Họ 2 để test cách ly đa dòng họ & đa vai trò
    const clan2 = await prisma.clan.create({
      data: {
        clanCode: `CLAN-UC40-${suffix}`,
        name: `Dòng họ kiểm thử UC40 ${suffix}`,
      },
    });
    clan2Id = clan2.id;
    const clan2Branch = await prisma.branch.create({
      data: { clanId: clan2Id, name: `Chi X ${suffix}` },
    });
    clan2BranchId = clan2Branch.id;

    techSupportUserClan1 = {
      id: '00000000-0000-4000-8000-000000000091',
      accountCode: 'TECH00001',
      status: AccountStatus.ACTIVE,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
    };
    techSupportUserClan2 = {
      id: '00000000-0000-4000-8000-000000000092',
      accountCode: 'TECH00002',
      status: AccountStatus.ACTIVE,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [{ type: RoleType.TECH_SUPPORT, clanId: clan2Id, branchId: null }],
    };
    clan2HeadUser = {
      id: '00000000-0000-4000-8000-000000000093',
      accountCode: 'HEAD00002',
      status: AccountStatus.ACTIVE,
      profileId: null,
      clanId: clan2Id,
      profileLinks: [],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: clan2Id, branchId: null }],
    };
    // User đa vai trò ở 2 dòng họ: CLAN_HEAD Họ 1 + BRANCH_HEAD Chi X (Họ 2) + TECH_SUPPORT Họ 2
    multiRoleUser = {
      id: clanHeadUser.id,
      accountCode: clanHeadUser.accountCode,
      status: AccountStatus.ACTIVE,
      profileId: clanHeadUser.profileId,
      clanId,
      profileLinks: clanHeadUser.profileLinks,
      roles: [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
        { type: RoleType.BRANCH_HEAD, clanId: clan2Id, branchId: clan2BranchId },
        { type: RoleType.TECH_SUPPORT, clanId: clan2Id, branchId: null },
      ],
    };

    // Tạo thực thể thật trên DB để kiểm thử log thật không chứa clanId/branchId trong JSON
    const accReal = await prisma.account.create({
      data: {
        accountCode: `A40${suffix}`,
        phone: `0961${suffix}`,
        email: `uc40_${suffix}@example.com`,
        passwordHash: 'hashed',
        status: AccountStatus.ACTIVE,
      },
    });
    createdAccountIds.push(accReal.id);

    const profBranch1A = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchTruongId,
        fullName: `UC40 Prof 1A ${suffix}`,
        gender: Gender.MALE,
        generation: 4,
        status: MemberStatus.ALIVE,
      },
    });
    const profBranch1B = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId: branchTruongId,
        fullName: `UC40 Prof 1B ${suffix}`,
        gender: Gender.FEMALE,
        generation: 4,
        status: MemberStatus.ALIVE,
      },
    });
    const profClan2Branch = await prisma.memberProfile.create({
      data: {
        clanId: clan2Id,
        branchId: clan2BranchId,
        fullName: `UC40 Prof Clan2 ${suffix}`,
        gender: Gender.MALE,
        generation: 2,
        status: MemberStatus.ALIVE,
      },
    });
    createdProfileIds.push(profBranch1A.id, profBranch1B.id, profClan2Branch.id);

    const realRel = await prisma.relationship.create({
      data: {
        type: RelationType.SPOUSE,
        fromId: profBranch1A.id,
        toId: profBranch1B.id,
        active: true,
      },
    });
    createdRelationshipIds.push(realRel.id);

    const realJoinReq = await prisma.joinRequest.create({
      data: {
        requesterId: accReal.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Thành viên Chi Trưởng',
        targetClanId: clanId,
        targetBranchId: branchTruongId,
        status: RequestStatus.CANCELLED,
      },
    });
    createdJoinRequestIds.push(realJoinReq.id);

    const realUpdateReq = await prisma.profileUpdateRequest.create({
      data: {
        clanId,
        branchId: branchTruongId,
        requesterId: memberUser.id,
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profBranch1A.id,
        proposed: { bio: 'Cập nhật tiểu sử' },
        reason: 'Bổ sung tiểu sử',
        status: RequestStatus.REJECTED,
      },
    });
    createdProfileUpdateRequestIds.push(realUpdateReq.id);

    const realInv = await prisma.invitation.create({
      data: {
        senderId: branchHeadUser.id,
        targetId: accReal.id,
        targetProfileId: profBranch1A.id,
        status: RequestStatus.CANCELLED,
      },
    });
    createdInvitationIds.push(realInv.id);

    const realPrivacy = await prisma.privacySetting.create({
      data: {
        profileId: profBranch1A.id,
        phoneScope: VisibilityScope.PRIVATE,
        emailScope: VisibilityScope.BRANCH,
        addressScope: VisibilityScope.PRIVATE,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.BRANCH,
        bioScope: VisibilityScope.CLAN,
        avatarScope: VisibilityScope.CLAN,
      },
    });
    createdPrivacySettingIds.push(realPrivacy.id);

    const createLog = async (data: {
      actorId?: string | null;
      action: string;
      entityType: string;
      entityId: string;
      before?: unknown;
      after?: unknown;
      reason?: string | null;
      at?: Date;
    }) => {
      if (data.at) {
        // Tạo trực tiếp với cột `at` cố định ngay lúc INSERT để không vi phạm trigger chỉ-thêm trên AuditLog
        const row = await prisma.auditLog.create({
          data: {
            actorId: data.actorId ?? null,
            action: data.action,
            entityType: data.entityType,
            entityId: data.entityId,
            before:
              data.before !== undefined && data.before !== null
                ? (JSON.parse(JSON.stringify(data.before)) as Prisma.InputJsonValue)
                : Prisma.DbNull,
            after:
              data.after !== undefined && data.after !== null
                ? (JSON.parse(JSON.stringify(data.after)) as Prisma.InputJsonValue)
                : Prisma.DbNull,
            ...(data.reason !== undefined ? { reason: data.reason } : {}),
            at: data.at,
          },
        });
        createdAuditIds.push(row.id);
        return row.id;
      }

      await auditService.log({
        actorId: data.actorId,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        before: data.before,
        after: data.after,
        reason: data.reason,
      });
      const row = await prisma.auditLog.findFirstOrThrow({
        where: {
          entityType: data.entityType,
          entityId: data.entityId,
          action: data.action,
        },
        orderBy: { at: 'desc' },
      });
      createdAuditIds.push(row.id);
      return row.id;
    };

    // 1. Nhật ký thuộc Chi Trưởng & Chi Thứ
    logBranch1Id = await createLog({
      actorId: branchHeadUser.id,
      action: `UPDATE_${tag}`,
      entityType: 'JOIN_REQUEST',
      entityId: `${tag}-branch1`,
      before: { status: 'PENDING', clanId, branchId: branchTruongId },
      after: { status: 'APPROVED', clanId, branchId: branchTruongId },
      reason: 'Duyệt chi trưởng',
    });
    logBranch2Id = await createLog({
      actorId: clanHeadUser.id,
      action: `UPDATE_${tag}`,
      entityType: 'JOIN_REQUEST',
      entityId: `${tag}-branch2`,
      before: { status: 'PENDING', clanId, branchId: branchThuId },
      after: { status: 'APPROVED', clanId, branchId: branchThuId },
    });

    // 2. Nhật ký kỹ thuật / phân quyền Họ 1 & Họ 2 (kiểm chứng cách ly TECH_SUPPORT theo clanId)
    logTechRoleClan1Id = await createLog({
      actorId: clanHeadUser.id,
      action: `CHANGE_ROLE_${tag}`,
      entityType: 'ROLE_ASSIGNMENT',
      entityId: `${tag}-role-c1`,
      after: { clanId, role: 'BRANCH_HEAD' },
    });
    logTechClan2Id = await createLog({
      actorId: null,
      action: `INIT_CLAN_${tag}`,
      entityType: 'CLAN',
      entityId: clan2Id,
      after: { clanName: clan2.name },
    });

    // 3. Các log THỰC TẾ không chứa clanId / branchId trong JSON (theo cấu trúc thật trong codebase)
    logRealRelationshipId = await createLog({
      actorId: branchHeadUser.id,
      action: 'CREATE_RELATIONSHIP',
      entityType: 'RELATIONSHIP',
      entityId: realRel.id,
      before: null,
      after: {
        id: realRel.id,
        type: 'SPOUSE',
        fromId: profBranch1A.id,
        toId: profBranch1B.id,
        active: true,
      },
    });
    logRealJoinCancelId = await createLog({
      actorId: accReal.id,
      action: 'CANCEL_JOIN_REQUEST',
      entityType: 'JOIN_REQUEST',
      entityId: realJoinReq.id,
      before: { status: 'PENDING' },
      after: { status: 'CANCELLED' },
    });
    logRealAccountLockId = await createLog({
      actorId: clanHeadUser.id,
      action: 'LOCK_ACCOUNT',
      entityType: 'ACCOUNT',
      entityId: accReal.id,
      before: { status: 'ACTIVE' },
      after: { status: 'LOCKED', triggerProfileId: profBranch1A.id },
    });
    logRealProfileUpdateReqId = await createLog({
      actorId: branchHeadUser.id,
      action: 'REJECT_PROFILE_UPDATE_REQUEST',
      entityType: 'PROFILE_UPDATE_REQUEST',
      entityId: realUpdateReq.id,
      before: { status: 'PENDING' },
      after: { status: 'REJECTED' },
      reason: 'Thiếu minh chứng',
    });
    logRealInvitationId = await createLog({
      actorId: branchHeadUser.id,
      action: 'CANCEL_INVITATION',
      entityType: 'INVITATION',
      entityId: realInv.id,
      before: { status: 'PENDING' },
      after: { status: 'CANCELLED' },
    });
    logRealPrivacySettingId = await createLog({
      actorId: accReal.id,
      action: 'UPDATE_PRIVACY_SETTINGS',
      entityType: 'PRIVACY_SETTING',
      entityId: realPrivacy.id,
      before: { SO_DIEN_THOAI: 'BRANCH' },
      after: { SO_DIEN_THOAI: 'PRIVATE' },
    });

    // 4. Nhật ký thuộc Chi X của Họ 2 (kiểm chứng user đa vai trò)
    logClan2BranchId = await createLog({
      actorId: null,
      action: `UPDATE_CLAN2_${tag}`,
      entityType: 'MEMBER_PROFILE',
      entityId: profClan2Branch.id,
      after: { fullName: profClan2Branch.fullName },
    });

    // 5. Log hệ thống actorId = null + chứa trường nhạy cảm để kiểm chứng redact đệ quy
    logSystemActorNullId = await createLog({
      actorId: null,
      action: `SYSTEM_SYNC_${tag}`,
      entityType: 'SYSTEM',
      entityId: `${tag}-sys`,
      after: { clanId, job: 'daily-check' },
    });
    logSensitiveRedactId = await createLog({
      actorId: clanHeadUser.id,
      action: `SECURITY_UPDATE_${tag}`,
      entityType: 'ACCOUNT',
      entityId: accReal.id,
      before: {
        clanId,
        passwordHash: 'argon2-old-secret',
        nested: {
          totpSecret: 'BASE32SECRET',
          tokens: ['raw-session-token'],
          entries: [{ accessToken: 'jwt-1', refreshToken: 'ref-1', safeField: 'keep-me' }],
        },
      },
      after: {
        clanId,
        secretEncrypted: 'aes-gcm-cipher',
        tokenHash: 'sha256-hash',
        resetToken: 'raw-reset-token',
        status: 'ACTIVE',
      },
    });

    // 6. Log cố định ở giữa ngày 2025-05-15T14:30:00.000Z để test chuẩn hóa mốc `to` dạng ngày YYYY-MM-DD
    logDateOnlyTestId = await createLog({
      actorId: clanHeadUser.id,
      action: `DATE_BOUND_${tag}`,
      entityType: 'CLAN',
      entityId: clanId,
      after: { clanId, note: 'mid-day-event' },
      at: new Date('2025-05-15T14:30:00.000Z'),
    });
  });

  afterAll(async () => {
    if (createdAuditIds.length > 0) {
      await withAppendOnlyPurge(prisma, (tx) =>
        tx.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } }),
      );
    }
    if (createdInvitationIds.length > 0) {
      await prisma.invitation.deleteMany({ where: { id: { in: createdInvitationIds } } });
    }
    if (createdPrivacySettingIds.length > 0) {
      await prisma.privacySetting.deleteMany({
        where: { id: { in: createdPrivacySettingIds } },
      });
    }
    if (createdProfileUpdateRequestIds.length > 0) {
      await prisma.profileUpdateRequest.deleteMany({
        where: { id: { in: createdProfileUpdateRequestIds } },
      });
    }
    if (createdJoinRequestIds.length > 0) {
      await prisma.joinRequest.deleteMany({ where: { id: { in: createdJoinRequestIds } } });
    }
    if (createdRelationshipIds.length > 0) {
      await prisma.relationship.deleteMany({ where: { id: { in: createdRelationshipIds } } });
    }
    if (createdProfileIds.length > 0) {
      await prisma.memberProfile.deleteMany({ where: { id: { in: createdProfileIds } } });
    }
    if (createdAccountIds.length > 0) {
      await prisma.account.deleteMany({ where: { id: { in: createdAccountIds } } });
    }
    if (clan2BranchId) {
      await prisma.branch.deleteMany({ where: { id: clan2BranchId } });
    }
    if (clan2Id) {
      await prisma.clan.deleteMany({ where: { id: clan2Id } });
    }
    await moduleRef.close();
  });

  it('chặn thành viên thường không có quyền tra cứu nhật ký (403)', async () => {
    await expect(queryService.listAuditLogs(memberUser, {})).rejects.toThrow(ForbiddenException);
    await expect(queryService.getAuditLogById(memberUser, logBranch1Id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('Trưởng họ tra cứu đầy đủ cả log thực tế không có clanId/branchId trong JSON, không lộ phone/email actor, phân trang cursor & chuẩn hóa mốc to dạng ngày', async () => {
    const all = await queryService.listAuditLogs(clanHeadUser, { limit: 100 });
    const ids = new Set(all.items.map((i) => i.id));

    expect(ids.has(logBranch1Id)).toBe(true);
    expect(ids.has(logBranch2Id)).toBe(true);
    expect(ids.has(logTechRoleClan1Id)).toBe(true);
    // Các log thực tế không chứa clanId/branchId trong JSON đều phải được tìm thấy
    expect(ids.has(logRealRelationshipId)).toBe(true);
    expect(ids.has(logRealJoinCancelId)).toBe(true);
    expect(ids.has(logRealAccountLockId)).toBe(true);
    expect(ids.has(logRealProfileUpdateReqId)).toBe(true);
    expect(ids.has(logRealInvitationId)).toBe(true);
    expect(ids.has(logRealPrivacySettingId)).toBe(true);
    // Log hệ thống actorId = null
    const sysLog = all.items.find((i) => i.id === logSystemActorNullId);
    expect(sysLog).toBeTruthy();
    expect(sysLog!.actor).toBeNull();
    // Cách ly chéo: Trưởng họ 1 KHÔNG thấy log của Họ 2
    expect(ids.has(logTechClan2Id)).toBe(false);
    expect(ids.has(logClan2BranchId)).toBe(false);

    // Kiểm tra actor chỉ trả { id, accountCode }, KHÔNG lộ phone/email
    const log1 = all.items.find((i) => i.id === logBranch1Id);
    expect(log1?.actor).toEqual({
      id: branchHeadUser.id,
      accountCode: branchHeadUser.accountCode,
    });
    expect((log1?.actor as Record<string, unknown>)?.phone).toBeUndefined();
    expect((log1?.actor as Record<string, unknown>)?.email).toBeUndefined();

    // Lọc theo mốc ngày chỉ có YYYY-MM-DD (to=2025-05-15 -> cuối ngày 23:59:59.999Z)
    const dateRangeRes = await queryService.listAuditLogs(clanHeadUser, {
      from: '2025-05-15',
      to: '2025-05-15',
      limit: 20,
    });
    expect(dateRangeRes.items.some((i) => i.id === logDateOnlyTestId)).toBe(true);

    // Lọc theo branchId = Chi Thứ -> chỉ thấy logBranch2, không thấy log Chi Trưởng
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

    // Cursor UUID không tồn tại -> trả rỗng an toàn
    const missingCursor = await queryService.listAuditLogs(clanHeadUser, {
      cursor: '00000000-0000-4000-8000-000000000000',
    });
    expect(missingCursor).toEqual({ items: [], nextCursor: null });

    // from > to -> 400 BadRequest
    await expect(
      queryService.listAuditLogs(clanHeadUser, {
        from: '2026-12-31T00:00:00.000Z',
        to: '2026-01-01T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('Trưởng chi chỉ thấy nhật ký thuộc chi mình (gồm cả log thực tế không có branchId trong JSON) và bị chặn 403 ngoài chi', async () => {
    const branchLogs = await queryService.listAuditLogs(branchHeadUser, { limit: 100 });
    const ids = new Set(branchLogs.items.map((i) => i.id));

    expect(ids.has(logBranch1Id)).toBe(true);
    expect(ids.has(logRealRelationshipId)).toBe(true);
    expect(ids.has(logRealJoinCancelId)).toBe(true);
    expect(ids.has(logRealAccountLockId)).toBe(true);
    expect(ids.has(logRealProfileUpdateReqId)).toBe(true);
    expect(ids.has(logRealInvitationId)).toBe(true);
    expect(ids.has(logRealPrivacySettingId)).toBe(true);
    expect(ids.has(logBranch2Id)).toBe(false);
    expect(ids.has(logClan2BranchId)).toBe(false);

    // Lọc trực tiếp branchId của Chi Thứ -> 403
    await expect(
      queryService.listAuditLogs(branchHeadUser, { branchId: branchThuId }),
    ).rejects.toThrow(ForbiddenException);

    // getAuditLogById: Chi Trưởng -> OK; Chi Thứ -> 403; không tồn tại -> 404
    const detail1 = await queryService.getAuditLogById(branchHeadUser, logRealRelationshipId);
    expect(detail1.id).toBe(logRealRelationshipId);

    await expect(queryService.getAuditLogById(branchHeadUser, logBranch2Id)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      queryService.getAuditLogById(branchHeadUser, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toThrow(NotFoundException);
  });

  it('Kỹ thuật viên (TECH_SUPPORT) bị cách ly chặt theo clanId được phân công (NFR-01) giữa 2 dòng họ', async () => {
    // TECH_SUPPORT Họ 1: thấy log kỹ thuật/phân quyền Họ 1, KHÔNG thấy log Họ 2 và KHÔNG thấy dữ liệu nội bộ dòng họ
    const tech1Logs = await queryService.listAuditLogs(techSupportUserClan1, { limit: 100 });
    const tech1Ids = new Set(tech1Logs.items.map((i) => i.id));
    expect(tech1Ids.has(logTechRoleClan1Id)).toBe(true);
    expect(tech1Ids.has(logRealAccountLockId)).toBe(true);
    expect(tech1Ids.has(logSystemActorNullId)).toBe(true);
    expect(tech1Ids.has(logTechClan2Id)).toBe(false);
    expect(tech1Ids.has(logBranch1Id)).toBe(false);
    expect(tech1Ids.has(logBranch2Id)).toBe(false);
    expect(tech1Ids.has(logRealPrivacySettingId)).toBe(false);

    // TECH_SUPPORT Họ 2: thấy log CLAN của Họ 2, KHÔNG thấy log Họ 1
    const tech2Logs = await queryService.listAuditLogs(techSupportUserClan2, { limit: 100 });
    const tech2Ids = new Set(tech2Logs.items.map((i) => i.id));
    expect(tech2Ids.has(logTechClan2Id)).toBe(true);
    expect(tech2Ids.has(logTechRoleClan1Id)).toBe(false);
    expect(tech2Ids.has(logClan2BranchId)).toBe(false);

    await expect(
      queryService.getAuditLogById(techSupportUserClan1, logTechClan2Id),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      queryService.listAuditLogs(techSupportUserClan1, { branchId: branchTruongId }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      queryService.listAuditLogs(techSupportUserClan1, { entityType: 'MEMBER_PROFILE' }),
    ).rejects.toThrow(ForbiddenException);

    // Trưởng họ 2 cũng không xem được log Họ 1
    await expect(queryService.getAuditLogById(clan2HeadUser, logBranch1Id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('user giữ nhiều vai trò ở 2 dòng họ (CLAN_HEAD Họ 1 + BRANCH_HEAD Chi X Họ 2 + TECH_SUPPORT Họ 2) hợp nhất đủ phạm vi và lọc được Chi X', async () => {
    const merged = await queryService.listAuditLogs(multiRoleUser, { limit: 100 });
    const ids = new Set(merged.items.map((i) => i.id));

    // Thấy cả Họ 1 (CLAN_HEAD), Chi X của Họ 2 (BRANCH_HEAD) và log CLAN Họ 2 (TECH_SUPPORT)
    expect(ids.has(logBranch1Id)).toBe(true);
    expect(ids.has(logClan2BranchId)).toBe(true);
    expect(ids.has(logTechClan2Id)).toBe(true);

    // Lọc trực tiếp branchId = Chi X (thuộc Họ 2) -> KHÔNG bị 403 giả như trước, trả đúng log Chi X
    const filteredClan2Branch = await queryService.listAuditLogs(multiRoleUser, {
      branchId: clan2BranchId,
      limit: 50,
    });
    expect(filteredClan2Branch.items.some((i) => i.id === logClan2BranchId)).toBe(true);
    expect(filteredClan2Branch.items.some((i) => i.id === logBranch1Id)).toBe(false);
  });

  it('chốt phạm vi lúc ghi: quan hệ giữa hai chi thuộc cả hai chi, chuyển chi không làm đổi nhật ký cũ', async () => {
    const createProfile = (branchId: string, fullName: string) =>
      prisma.memberProfile.create({
        data: { clanId, branchId, fullName, gender: Gender.MALE, generation: 4 },
      });
    const moved = await createProfile(branchTruongId, 'UC40 Hồ sơ chuyển chi');
    const other = await createProfile(branchThuId, 'UC40 Hồ sơ Chi Thứ');
    createdProfileIds.push(moved.id, other.id);
    const relationship = await prisma.relationship.create({
      data: { type: RelationType.SPOUSE, fromId: moved.id, toId: other.id },
    });
    createdRelationshipIds.push(relationship.id);

    const createLog = async (data: Prisma.AuditLogUncheckedCreateInput) => {
      const row = await prisma.auditLog.create({ data });
      createdAuditIds.push(row.id);
      return row;
    };
    const profileLog = { entityType: 'MEMBER_PROFILE', entityId: moved.id };

    const crossBranch = await createLog({
      entityType: 'RELATIONSHIP',
      entityId: relationship.id,
      action: 'UC40_CROSS_BRANCH',
      // Giá trị tự gán phải bị trigger ghi đè, nếu không nơi ghi có thể mở nhật ký cho họ khác
      clanIds: [clan2Id],
      branchIds: [clan2BranchId],
    });
    expect(crossBranch.clanIds).toEqual([clanId]);
    expect([...crossBranch.branchIds].sort()).toEqual([branchTruongId, branchThuId].sort());
    await expect(queryService.getAuditLogById(clan2HeadUser, crossBranch.id)).rejects.toThrow(
      ForbiddenException,
    );

    const beforeMove = await createLog({ ...profileLog, action: 'UC40_BEFORE_MOVE' });
    await prisma.memberProfile.update({
      where: { id: moved.id },
      data: { branchId: branchThuId },
    });
    const moveLog = await createLog({
      ...profileLog,
      action: 'UC40_MOVE',
      before: { branchId: branchTruongId },
      after: { branchId: branchThuId },
    });
    const afterMove = await createLog({ ...profileLog, action: 'UC40_AFTER_MOVE' });

    // branchHeadUser là Trưởng chi của Chi Trưởng, tức chi cũ của hồ sơ
    const { items } = await queryService.listAuditLogs(branchHeadUser, { limit: 100 });
    const visible = new Set(items.map((item) => item.id));
    expect(visible.has(crossBranch.id)).toBe(true);
    expect(visible.has(beforeMove.id)).toBe(true);
    expect(visible.has(moveLog.id)).toBe(true);
    expect(visible.has(afterMove.id)).toBe(false);

    // Hai cột phạm vi là dữ liệu nội bộ, không trả ra API
    const detail = await queryService.getAuditLogById(branchHeadUser, moveLog.id);
    for (const item of [detail, ...items]) {
      expect(item).not.toHaveProperty('clanIds');
      expect(item).not.toHaveProperty('branchIds');
    }

    // ESCALATE_JOIN_REQUEST đặt targetBranchId về NULL trước lúc ghi log, nhưng payload before vẫn giữ targetBranchId
    const escalatedJoinLog = await createLog({
      entityType: 'JOIN_REQUEST',
      entityId: '00000000-0000-4000-8000-000000009999',
      action: 'ESCALATE_JOIN_REQUEST',
      before: { targetBranchId: branchTruongId },
      after: { targetBranchId: null },
    });
    expect(escalatedJoinLog.branchIds).toEqual([branchTruongId]);
    expect(escalatedJoinLog.clanIds).toEqual([clanId]);
    const escalatedDetail = await queryService.getAuditLogById(branchHeadUser, escalatedJoinLog.id);
    expect(escalatedDetail.id).toBe(escalatedJoinLog.id);
    expect(escalatedDetail).not.toHaveProperty('clanIds');
    expect(escalatedDetail).not.toHaveProperty('branchIds');
  });

  it('phân trang không sót, không lặp khi nhiều dòng có cùng thời điểm', async () => {
    const at = new Date('2026-01-15T00:00:00.000Z');
    const expected: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const row = await prisma.auditLog.create({
        data: { entityType: 'CLAN', entityId: clan2Id, action: 'UC40_SAME_TIME', at },
      });
      expected.push(row.id);
      createdAuditIds.push(row.id);
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await queryService.listAuditLogs(clan2HeadUser, {
        action: 'UC40_SAME_TIME',
        limit: 2,
        cursor,
      });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor && seen.length <= expected.length);

    expect(seen).toHaveLength(expected.length);
    expect([...seen].sort()).toEqual([...expected].sort());
  });

  it('redact đệ quy toàn bộ trường nhạy cảm trong before/after ở cả listAuditLogs và getAuditLogById', async () => {
    const detail = await queryService.getAuditLogById(clanHeadUser, logSensitiveRedactId);
    const before = detail.before as Record<string, unknown>;
    const after = detail.after as Record<string, unknown>;

    expect(before.passwordHash).toBe('[REDACTED]');
    const nested = before.nested as {
      totpSecret: string;
      tokens: string;
      entries: Array<Record<string, unknown>>;
    };
    expect(nested.totpSecret).toBe('[REDACTED]');
    expect(nested.tokens).toBe('[REDACTED]');
    expect(nested.entries[0].accessToken).toBe('[REDACTED]');
    expect(nested.entries[0].refreshToken).toBe('[REDACTED]');
    expect(nested.entries[0].safeField).toBe('keep-me');

    expect(after.secretEncrypted).toBe('[REDACTED]');
    expect(after.tokenHash).toBe('[REDACTED]');
    expect(after.resetToken).toBe('[REDACTED]');
    expect(after.status).toBe('ACTIVE');

    // Kiểm tra tương tự trong listAuditLogs
    const listed = await queryService.listAuditLogs(clanHeadUser, {
      entityType: 'ACCOUNT',
      limit: 50,
    });
    const listItem = listed.items.find((i) => i.id === logSensitiveRedactId);
    expect(listItem).toBeTruthy();
    expect(JSON.stringify(listItem)).not.toContain('argon2-old-secret');
    expect(JSON.stringify(listItem)).not.toContain('BASE32SECRET');
    expect(JSON.stringify(listItem)).not.toContain('aes-gcm-cipher');
    expect(JSON.stringify(listItem)).not.toContain('raw-reset-token');

    // Kiểm tra unit helper redactAuditPayload
    expect(redactAuditPayload({ apiKey: 'k', ok: 1 })).toEqual({ apiKey: '[REDACTED]', ok: 1 });
  });
});
