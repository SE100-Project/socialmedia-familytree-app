import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  JoinRequestKind,
  MemberStatus,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { ProfileService } from '../genealogy/profile.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from '../notifications/notification.types';
import { TreeModule } from '../tree/tree.module';
import { PlacementMode } from './dto';
import { JoinService } from './join.service';

describe('JoinService Integration Test (UC-04, UC-05, B1-06, B1-07, B1-08)', () => {
  let service: JoinService;
  let prisma: PrismaService;
  let policy: PolicyService;
  let profileService: ProfileService;
  let jwt: JwtService;
  let authService: AuthService;

  let clanId: string;
  let branchTruongId: string;
  let branchThuId: string;
  let clanHeadUser: AuthUser;
  let branchHeadUser: AuthUser;
  let memberUser: AuthUser;
  let techSupportUser: AuthUser;
  let outsider1: AuthUser;
  let outsider2: AuthUser;
  let outsider3: AuthUser;
  let outsider4: AuthUser;
  let outsider5: AuthUser;
  let unlinkedBranch1ProfileId: string;
  let unlinkedBranch2ProfileId: string;
  let deceasedProfileId: string;
  const createdProfileIds: string[] = [];

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'test-jwt-secret-very-secure-12345678' })],
        }),
        JwtModule.register({
          secret: 'test-jwt-secret-very-secure-12345678',
          signOptions: { expiresIn: '15m' },
        }),
        PrismaModule,
        AuditModule,
        NotificationsModule,
        AuthModule,
        GenealogyModule,
        TreeModule,
      ],
      providers: [JoinService],
    }).compile();

    service = module.get<JoinService>(JoinService);
    prisma = module.get<PrismaService>(PrismaService);
    policy = module.get<PolicyService>(PolicyService);
    profileService = module.get<ProfileService>(ProfileService);
    jwt = module.get<JwtService>(JwtService);
    authService = module.get<AuthService>(AuthService);

    // Lấy thông tin dòng họ và chi nhánh từ seed (Chi Trưởng có Trưởng chi; Chi Thứ chưa có Trưởng chi)
    const clan = await prisma.clan.findUniqueOrThrow({
      where: { clanCode: 'CLAN-NGUYEN-DG' },
      include: { branches: true },
    });
    clanId = clan.id;
    branchTruongId =
      clan.branches.find((b) => b.name === 'Chi Trưởng')?.id ?? clan.branches[0].id;
    branchThuId = clan.branches.find((b) => b.name === 'Chi Thứ')?.id ?? clan.branches[1].id;

    // Lấy tài khoản mẫu từ seed
    const headAcc = await prisma.account.findUniqueOrThrow({ where: { phone: '0901000001' } });
    const branchAcc = await prisma.account.findUniqueOrThrow({ where: { phone: '0901000002' } });
    const memberAcc = await prisma.account.findUniqueOrThrow({ where: { phone: '0901000003' } });
    const techAcc = await prisma.account.findUniqueOrThrow({ where: { phone: '0901000004' } });

    clanHeadUser = {
      id: headAcc.id,
      accountCode: headAcc.accountCode,
      phone: headAcc.phone,
      status: 'ACTIVE',
      profileId: 'head-profile-id',
      clanId,
      profileLinks: [{ clanId, profileId: 'head-profile-id' }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
    };

    branchHeadUser = {
      id: branchAcc.id,
      accountCode: branchAcc.accountCode,
      phone: branchAcc.phone,
      status: 'ACTIVE',
      profileId: 'branch-profile-id',
      clanId,
      profileLinks: [{ clanId, profileId: 'branch-profile-id' }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchTruongId }],
    };

    memberUser = {
      id: memberAcc.id,
      accountCode: memberAcc.accountCode,
      phone: memberAcc.phone,
      status: 'ACTIVE',
      profileId: 'member-profile-id',
      clanId,
      profileLinks: [{ clanId, profileId: 'member-profile-id' }],
      roles: [],
    };

    techSupportUser = {
      id: techAcc.id,
      accountCode: techAcc.accountCode,
      phone: techAcc.phone,
      status: 'ACTIVE',
      profileId: null,
      clanId,
      profileLinks: [],
      roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
    };

    // Tạo 4 tài khoản người ngoài (chưa liên kết phả hệ) cho các kịch bản test
    const createOutsider = async (phone: string, accountCode: string): Promise<AuthUser> => {
      const acc = await prisma.account.create({
        data: { phone, accountCode, passwordHash: 'hash-demo', status: 'ACTIVE' },
      });
      return {
        id: acc.id,
        accountCode: acc.accountCode,
        phone: acc.phone,
        status: 'ACTIVE',
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };
    };

    outsider1 = await createOutsider('0919999001', 'OUTSID01');
    outsider2 = await createOutsider('0919999002', 'OUTSID02');
    outsider3 = await createOutsider('0919999003', 'OUTSID03');
    outsider4 = await createOutsider('0919999004', 'OUTSID04');
    outsider5 = await createOutsider('0919999005', 'OUTSID05');

    // Tạo hồ sơ chưa có chủ để test B1-08 (liên kết hồ sơ có sẵn + kiểm tra phạm vi chi)
    const pBranch1 = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchTruongId,
      fullName: 'Nguyễn Văn Chưa Liên Kết Chi 1',
      gender: Gender.MALE,
      generation: 5,
      status: MemberStatus.ALIVE,
    });
    unlinkedBranch1ProfileId = pBranch1.id;
    createdProfileIds.push(pBranch1.id);

    const pBranch2 = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchThuId,
      fullName: 'Nguyễn Văn Chưa Liên Kết Chi 2',
      gender: Gender.MALE,
      generation: 5,
      status: MemberStatus.ALIVE,
    });
    unlinkedBranch2ProfileId = pBranch2.id;
    createdProfileIds.push(pBranch2.id);

    const pDeceased = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchTruongId,
      fullName: 'Nguyễn Cụ Đã Mất Test',
      gender: Gender.MALE,
      generation: 2,
      birthDate: '1920-01-01',
      deathDate: '1995-05-05',
      status: MemberStatus.DECEASED,
    });
    deceasedProfileId = pDeceased.id;
    createdProfileIds.push(pDeceased.id);
  });

  afterAll(async () => {
    const testAccountIds = [outsider1.id, outsider2.id, outsider3.id, outsider4.id, outsider5.id];
    const requests = await prisma.joinRequest.findMany({
      where: { requesterId: { in: testAccountIds } },
      select: { id: true },
    });
    const allReqIds = requests.map((r) => r.id);

    if (allReqIds.length > 0) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.approvalDecision.deleteMany({ where: { joinRequestId: { in: allReqIds } } });
        await tx.auditLog.deleteMany({
          where: { entityType: 'JOIN_REQUEST', entityId: { in: allReqIds } },
        });
      });
    }

    await prisma.notification.deleteMany({
      where: {
        OR: [
          { accountId: { in: testAccountIds } },
          ...(allReqIds.length > 0 ? [{ refId: { in: allReqIds } }] : []),
        ],
      },
    });
    await prisma.joinRequest.deleteMany({ where: { requesterId: { in: testAccountIds } } });
    await prisma.accountProfileLink.deleteMany({ where: { accountId: { in: testAccountIds } } });
    await prisma.memberProfile.deleteMany({ where: { accountId: { in: testAccountIds } } });

    if (createdProfileIds.length > 0) {
      await prisma.accountProfileLink.deleteMany({
        where: { profileId: { in: createdProfileIds } },
      });
      await prisma.memberProfile.deleteMany({ where: { id: { in: createdProfileIds } } });
    }

    await prisma.account.deleteMany({ where: { id: { in: testAccountIds } } });
    await prisma.$disconnect();
  });

  describe('B1-06: Xin gia nhập gia phả (UC-04)', () => {
    it('gửi yêu cầu thành công bằng mã gia phả (BY_CLAN_CODE) có branchId -> lưu targetBranchId bền vững và hiện trong hàng đợi Trưởng chi', async () => {
      const res = await service.createJoinRequest(outsider1, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        branchId: branchTruongId,
        declaredRelation: 'Cháu đời 5',
      });

      expect(res.data).toBeDefined();
      expect(res.data.status).toBe(RequestStatus.PENDING);
      expect(res.data.referenceCode).toBe('CLAN-NGUYEN-DG');
      expect(res.data.targetBranchId).toBe(branchTruongId);
      expect(res.routing.clanId).toBe(clanId);
      // Chi Trưởng đã có Trưởng chi (0901000002) nên định tuyến về BRANCH_HEAD
      expect(res.routing.routedToRole).toBe(RoleType.BRANCH_HEAD);

      // Hàng đợi Trưởng chi Chi Trưởng phải thấy yêu cầu BY_CLAN_CODE này nhờ targetBranchId đã lưu trong DB
      const branchQueue = await service.listJoinRequests(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      expect(branchQueue.items.some((item) => item.id === res.data.id)).toBe(true);
    });

    it('BR-02 & NFR-01: Chi chưa có Trưởng chi (Chi Thứ) lưu targetBranchId, định tuyến Trưởng họ và chặn Trưởng chi khác thao tác', async () => {
      const res = await service.createJoinRequest(outsider3, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        branchId: branchThuId,
        declaredRelation: 'Cháu Chi Thứ',
      });

      expect(res.data.targetBranchId).toBe(branchThuId);
      expect(res.routing.clanId).toBe(clanId);
      expect(res.routing.branchId).toBe(branchThuId);
      expect(res.routing.routedToRole).toBe(RoleType.CLAN_HEAD);

      // Trưởng chi Chi Trưởng KHÔNG thấy và KHÔNG được từ chối/duyệt yêu cầu của Chi Thứ
      const branch1Queue = await service.listJoinRequests(branchHeadUser, {});
      expect(branch1Queue.items.some((item) => item.id === res.data.id)).toBe(false);

      await expect(
        service.rejectJoinRequest(branchHeadUser, res.data.id, {
          reason: 'Trưởng chi 1 cố từ chối Chi Thứ',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.approveJoinRequest(branchHeadUser, res.data.id, {
          newProfileData: {
            fullName: 'Cố duyệt trái chi',
            gender: Gender.MALE,
            branchId: branchTruongId,
          },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Hủy lại để outsider3 dùng cho các kịch bản sau
      await service.cancelJoinRequest(outsider3, res.data.id);
    });

    it('gửi yêu cầu thành công bằng mã tài khoản người thân (BY_ACCOUNT_CODE) và trả về qua GET /join-requests/me', async () => {
      const res = await service.createJoinRequest(outsider3, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: memberUser.accountCode!,
        declaredRelation: 'Em trai của Dũng',
      });

      expect(res.data.kind).toBe(JoinRequestKind.BY_ACCOUNT_CODE);
      expect(res.routing.clanId).toBe(clanId);
      expect(res.routing.branchId).toBe(branchTruongId);
      expect(res.routing.routedToRole).toBe(RoleType.BRANCH_HEAD);

      // Người gửi tự tra cứu được danh sách yêu cầu của mình (hỗ trợ F1-07)
      const myRequests = await service.listMyJoinRequests(outsider3);
      expect(myRequests.some((r) => r.id === res.data.id && r.status === RequestStatus.PENDING)).toBe(
        true,
      );

      await service.cancelJoinRequest(outsider3, res.data.id);
    });

    it('FR-04 & FR-05: Bắt buộc khai báo quan hệ (BY_ACCOUNT_CODE) và vai vế/vị trí đề nghị (BY_CLAN_CODE)', async () => {
      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: '',
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ (FR-05)',
        ),
      );

      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: '   ',
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ (FR-05)',
        ),
      );

      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: memberUser.accountCode!,
          declaredRelation: '',
        }),
      ).rejects.toThrow(
        new BadRequestException('Vui lòng khai báo mối quan hệ với người thân (FR-04)'),
      );

      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: memberUser.accountCode!,
          declaredRelation: '   ',
        }),
      ).rejects.toThrow(
        new BadRequestException('Vui lòng khai báo mối quan hệ với người thân (FR-04)'),
      );
    });

    it('chặn yêu cầu trùng lặp khi người dùng đang có yêu cầu Chờ duyệt (PENDING)', async () => {
      await expect(
        service.createJoinRequest(outsider1, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Cháu đời 5',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('phân biệt lỗi: báo lỗi rõ khi mã gia phả không tồn tại', async () => {
      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NON-EXISTENT',
          declaredRelation: 'Cháu đời 5',
        }),
      ).rejects.toThrow(new BadRequestException('Mã gia phả không tồn tại'));
    });

    it('phân biệt lỗi: báo lỗi rõ khi mã tài khoản người thân không tồn tại hoặc chưa liên kết hồ sơ', async () => {
      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: 'UNKNOWN9',
          declaredRelation: 'Em họ',
        }),
      ).rejects.toThrow(new BadRequestException('Mã tài khoản người thân không tồn tại'));

      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: outsider1.accountCode!,
          declaredRelation: 'Em họ',
        }),
      ).rejects.toThrow(
        new BadRequestException('Tài khoản người thân chưa liên kết với hồ sơ gia phả nào'),
      );
    });

    it('chặn việc tự nhập mã tài khoản của chính mình', async () => {
      await expect(
        service.createJoinRequest(outsider2, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: outsider2.accountCode!,
          declaredRelation: 'Tự khai báo',
        }),
      ).rejects.toThrow(new BadRequestException('Không thể tự nhập mã tài khoản của chính mình'));
    });

    it('chặn yêu cầu gia nhập nếu tài khoản đã liên kết trong dòng họ này (BR-05)', async () => {
      await expect(
        service.createJoinRequest(memberUser, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Thành viên đã liên kết',
        }),
      ).rejects.toThrow(
        new BadRequestException('Bạn đã liên kết với một hồ sơ trong dòng họ này rồi'),
      );
    });

    it('NFR-01: Chặn Kỹ thuật viên (TECH_SUPPORT) gửi yêu cầu gia nhập dòng họ', async () => {
      await expect(
        service.createJoinRequest(techSupportUser, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Kỹ thuật viên thử gửi',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('FR-06 & BR-02: BY_ACCOUNT_CODE xác thực branchId và định tuyến liên chi lên Trưởng họ khi branchId hoặc targetProfileId khác chi người thân', async () => {
      // 1. branchId không tồn tại / không thuộc dòng họ -> 400
      await expect(
        service.createJoinRequest(outsider3, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: memberUser.accountCode!,
          declaredRelation: 'Em họ khác chi',
          branchId: '00000000-0000-4000-8000-000000000000',
        }),
      ).rejects.toThrow(new BadRequestException('Chi nhánh không thuộc dòng họ này'));

      // 2. branchId và targetProfileId mâu thuẫn nhau -> 400
      await expect(
        service.createJoinRequest(outsider3, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: memberUser.accountCode!,
          declaredRelation: 'Em họ mâu thuẫn chi',
          branchId: branchTruongId,
          targetProfileId: unlinkedBranch2ProfileId,
        }),
      ).rejects.toThrow(
        new BadRequestException('Hồ sơ phả hệ tham chiếu không thuộc chi nhánh đã chọn'),
      );

      // 3. Người thân ở Chi Trưởng nhưng chọn branchId = Chi Thứ -> liên chi (BR-02), targetBranchId = null, định tuyến Trưởng họ
      const crossByBranch = await service.createJoinRequest(outsider3, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: memberUser.accountCode!,
        declaredRelation: 'Em họ Chi Thứ của Dũng',
        branchId: branchThuId,
      });
      expect(crossByBranch.data.targetBranchId).toBeNull();
      expect(crossByBranch.routing.clanId).toBe(clanId);
      expect(crossByBranch.routing.branchId).toBeNull();
      expect(crossByBranch.routing.routedToRole).toBe(RoleType.CLAN_HEAD);

      const branch1Queue = await service.listJoinRequests(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      expect(branch1Queue.items.some((item) => item.id === crossByBranch.data.id)).toBe(false);

      const clanQueue = await service.listJoinRequests(clanHeadUser, {
        status: RequestStatus.PENDING,
      });
      const inClanQueue = clanQueue.items.find((item) => item.id === crossByBranch.data.id);
      expect(inClanQueue).toBeDefined();
      expect(inClanQueue?.targetScope.branchId).toBeNull();
      expect(inClanQueue?.targetScope.routedToRole).toBe(RoleType.CLAN_HEAD);

      // Trưởng chi Chi Trưởng không được từ chối hay duyệt yêu cầu liên chi
      await expect(
        service.rejectJoinRequest(branchHeadUser, crossByBranch.data.id, {
          reason: 'Trưởng chi cố từ chối yêu cầu liên chi',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.approveJoinRequest(branchHeadUser, crossByBranch.data.id, {
          profileId: unlinkedBranch1ProfileId,
        }),
      ).rejects.toThrow(ForbiddenException);

      await service.cancelJoinRequest(outsider3, crossByBranch.data.id);

      // 4. Người thân ở Chi Trưởng, gửi cùng branchId = Chi Trưởng và targetProfileId thuộc Chi Trưởng -> định tuyến đúng Trưởng chi Chi Trưởng
      const sameBranch = await service.createJoinRequest(outsider3, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: memberUser.accountCode!,
        declaredRelation: 'Anh em cùng Chi Trưởng',
        branchId: branchTruongId,
        targetProfileId: unlinkedBranch1ProfileId,
      });
      expect(sameBranch.data.targetBranchId).toBe(branchTruongId);
      expect(sameBranch.routing.branchId).toBe(branchTruongId);
      expect(sameBranch.routing.routedToRole).toBe(RoleType.BRANCH_HEAD);

      const branch1SameQueue = await service.listJoinRequests(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      expect(branch1SameQueue.items.some((item) => item.id === sameBranch.data.id)).toBe(true);

      await service.cancelJoinRequest(outsider3, sameBranch.data.id);
    });
  });

  describe('B1-07: Hủy yêu cầu (FR-52) & Quản lý hàng đợi duyệt (UC-05)', () => {
    it('FR-52: Người gửi tự hủy yêu cầu gia nhập thành công khi còn PENDING và ghi AuditLog', async () => {
      const req = await prisma.joinRequest.findFirstOrThrow({
        where: { requesterId: outsider1.id, status: RequestStatus.PENDING },
      });

      const cancelRes = await service.cancelJoinRequest(outsider1, req.id);
      expect(cancelRes.success).toBe(true);

      const after = await prisma.joinRequest.findUniqueOrThrow({ where: { id: req.id } });
      expect(after.status).toBe(RequestStatus.CANCELLED);

      const auditEntry = await prisma.auditLog.findFirst({
        where: {
          entityType: 'JOIN_REQUEST',
          entityId: req.id,
          action: 'CANCEL_JOIN_REQUEST',
          actorId: outsider1.id,
        },
      });
      expect(auditEntry).toBeTruthy();
    });

    it('FR-52: Không thể hủy yêu cầu của người khác (ForbiddenException)', async () => {
      const newReq = await service.createJoinRequest(outsider2, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu đời 5',
      });

      await expect(
        service.cancelJoinRequest(outsider1, newReq.data.id),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lấy danh sách hàng đợi: Trưởng họ xem toàn bộ họ (hỗ trợ lọc query & phân trang cursor), Trưởng chi chỉ xem chi mình, Thành viên/KTV bị 403', async () => {
      const listHead = await service.listJoinRequests(clanHeadUser, {
        status: RequestStatus.PENDING,
        clanId,
      });
      expect(Array.isArray(listHead.items)).toBe(true);
      expect(listHead.items.length).toBeGreaterThan(0);
      expect(listHead.items.every((item) => item.status === RequestStatus.PENDING)).toBe(true);

      // Lọc theo clanId không khớp -> trả rỗng
      const listOtherClan = await service.listJoinRequests(clanHeadUser, {
        clanId: 'non-existent-clan-id',
      });
      expect(listOtherClan).toEqual({ items: [], nextCursor: null });

      // Phân trang cursor với limit=1
      const page1 = await service.listJoinRequests(clanHeadUser, {
        clanId,
        limit: 1,
      });
      expect(page1.items).toHaveLength(1);
      if (page1.nextCursor) {
        const page2 = await service.listJoinRequests(clanHeadUser, {
          clanId,
          limit: 1,
          cursor: page1.nextCursor,
        });
        expect(page2.items.length).toBeGreaterThan(0);
        expect(page2.items[0].id).not.toBe(page1.items[0].id);
      }

      // Thành viên thường & Kỹ thuật viên -> 403
      await expect(service.listJoinRequests(memberUser, {})).rejects.toThrow(ForbiddenException);
      await expect(service.listJoinRequests(techSupportUser, {})).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('từ chối yêu cầu (reject): bắt buộc lý do, cấm tự duyệt (BR-12), cấm KTV, ghi AuditLog và hiển thị lý do cho người gửi', async () => {
      const pendingReq = await prisma.joinRequest.findFirstOrThrow({
        where: { requesterId: outsider2.id, status: RequestStatus.PENDING },
      });

      // BR-12: Người tạo không thể tự duyệt/từ chối chính mình
      await expect(
        service.rejectJoinRequest(outsider2, pendingReq.id, { reason: 'Tự từ chối' }),
      ).rejects.toThrow(BadRequestException);

      // KTV bị chặn
      await expect(
        service.rejectJoinRequest(techSupportUser, pendingReq.id, { reason: 'KTV từ chối' }),
      ).rejects.toThrow(ForbiddenException);

      // Từ chối thiếu lý do
      await expect(
        service.rejectJoinRequest(clanHeadUser, pendingReq.id, { reason: '   ' }),
      ).rejects.toThrow(BadRequestException);

      // Trưởng họ từ chối hợp lệ
      const rejectRes = await service.rejectJoinRequest(clanHeadUser, pendingReq.id, {
        reason: 'Không xác minh được mối quan hệ huyết thống',
      });

      expect(rejectRes.success).toBe(true);
      expect(rejectRes.decision.approved).toBe(false);

      const after = await prisma.joinRequest.findUniqueOrThrow({ where: { id: pendingReq.id } });
      expect(after.status).toBe(RequestStatus.REJECTED);

      const auditEntry = await prisma.auditLog.findFirst({
        where: {
          entityType: 'JOIN_REQUEST',
          entityId: pendingReq.id,
          action: 'REJECT_JOIN_REQUEST',
          actorId: clanHeadUser.id,
        },
      });
      expect(auditEntry).toBeTruthy();
      expect(auditEntry?.reason).toBe('Không xác minh được mối quan hệ huyết thống');

      const myReqs = await service.listMyJoinRequests(outsider2);
      const rejectedItem = myReqs.find((r) => r.id === pendingReq.id);
      expect(rejectedItem?.decision?.reason).toBe('Không xác minh được mối quan hệ huyết thống');
    });
  });

  describe('B1-08: Phê duyệt yêu cầu & Liên kết hồ sơ phả hệ (UC-05 + ProfileService B2-05)', () => {
    it('duyệt yêu cầu và gọi ProfileService.createUnlinkedProfile() khi tạo hồ sơ mới, ghi AuditLog', async () => {
      const createUnlinkedSpy = jest.spyOn(profileService, 'createUnlinkedProfile');

      const newReq = await service.createJoinRequest(outsider1, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        branchId: branchTruongId,
        declaredRelation: 'Nguyễn Văn Outsider',
      });

      // Trưởng chi duyệt và tạo hồ sơ mới trong đúng Chi Trưởng của mình
      const approveRes = await service.approveJoinRequest(branchHeadUser, newReq.data.id, {
        newProfileData: {
          fullName: 'Nguyễn Văn Outsider',
          gender: 'MALE',
          birthDate: '1998-10-10',
          generation: 5,
          branchId: branchTruongId,
        },
        placement: { mode: PlacementMode.UNDETERMINED },
        reason: 'Đã xác minh qua sổ hộ khẩu',
      });

      expect(approveRes.success).toBe(true);
      expect(approveRes.profileId).toBeDefined();
      expect(createUnlinkedSpy).toHaveBeenCalledTimes(1);
      expect(createUnlinkedSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          clanId,
          branchId: branchTruongId,
          fullName: 'Nguyễn Văn Outsider',
        }),
        expect.anything(),
      );
      createUnlinkedSpy.mockRestore();

      // Kiểm tra AccountProfileLink và MemberProfile.accountId đồng bộ (ADR-0002)
      const link = await prisma.accountProfileLink.findUniqueOrThrow({
        where: { accountId_clanId: { accountId: outsider1.id, clanId } },
      });
      expect(link.profileId).toBe(approveRes.profileId);

      const profile = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: approveRes.profileId },
      });
      expect(profile.accountId).toBe(outsider1.id);
      expect(profile.fullName).toBe('Nguyễn Văn Outsider');

      const auditEntry = await prisma.auditLog.findFirst({
        where: {
          entityType: 'JOIN_REQUEST',
          entityId: newReq.data.id,
          action: 'APPROVE_JOIN_REQUEST',
          actorId: branchHeadUser.id,
        },
      });
      expect(auditEntry).toBeTruthy();
      expect(auditEntry?.reason).toBe('Đã xác minh qua sổ hộ khẩu');
    });

    it('duyệt và liên kết vào hồ sơ có sẵn chưa có chủ -> sau duyệt /auth/me có hồ sơ và PolicyService.assertMember cho phép truy cập cây', async () => {
      const req = await service.createJoinRequest(outsider3, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: memberUser.accountCode!,
        declaredRelation: 'Cháu Chi Trưởng',
      });

      // NFR-01: Trưởng chi Chi Trưởng KHÔNG được duyệt gán sang hồ sơ thuộc Chi Thứ
      await expect(
        service.approveJoinRequest(branchHeadUser, req.data.id, {
          profileId: unlinkedBranch2ProfileId,
        }),
      ).rejects.toThrow(ForbiddenException);

      // NFR-01: Trưởng chi Chi Trưởng KHÔNG được tạo hồ sơ mới vào Chi Thứ
      await expect(
        service.approveJoinRequest(branchHeadUser, req.data.id, {
          newProfileData: {
            fullName: 'Cố tình tạo sang Chi Thứ',
            gender: Gender.MALE,
            branchId: branchThuId,
          },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Không tự đoán tên/giới tính khi approver gửi DTO rỗng (targetProfileId của BY_ACCOUNT_CODE đã có chủ) -> 400
      await expect(service.approveJoinRequest(branchHeadUser, req.data.id, {})).rejects.toThrow(
        BadRequestException,
      );

      // Không cho truyền đồng thời cả profileId lẫn newProfileData -> 400
      await expect(
        service.approveJoinRequest(branchHeadUser, req.data.id, {
          profileId: unlinkedBranch1ProfileId,
          newProfileData: {
            fullName: 'Không hợp lệ vì gửi cả hai',
            gender: Gender.MALE,
            branchId: branchTruongId,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // Chặn liên kết vào hồ sơ đã mất (DECEASED)
      await expect(
        service.approveJoinRequest(branchHeadUser, req.data.id, {
          profileId: deceasedProfileId,
        }),
      ).rejects.toThrow(BadRequestException);

      // Duyệt liên kết vào hồ sơ có sẵn chưa có chủ thuộc đúng Chi Trưởng
      const approveRes = await service.approveJoinRequest(branchHeadUser, req.data.id, {
        profileId: unlinkedBranch1ProfileId,
        placement: { mode: PlacementMode.UNDETERMINED },
        reason: 'Khớp hồ sơ đã lập sẵn trên cây',
      });

      expect(approveRes.success).toBe(true);
      expect(approveRes.profileId).toBe(unlinkedBranch1ProfileId);

      // Kiểm chứng Mốc cần đạt B1-08: Sau duyệt, /auth/me trả về profileId + clanId và qua được PolicyService.assertMember
      const guard = new JwtAuthGuard(jwt, prisma);
      const authController = new AuthController(authService);
      const token = await jwt.signAsync({ sub: outsider3.id });
      const mockReq: { headers: { authorization: string }; user?: AuthUser } = {
        headers: { authorization: `Bearer ${token}` },
      };

      await expect(
        guard.canActivate({
          switchToHttp: () => ({ getRequest: () => mockReq }),
        } as any),
      ).resolves.toBe(true);

      const me = await authController.me(mockReq.user!);
      expect(me.profileId).toBe(unlinkedBranch1ProfileId);
      expect(me.clanId).toBe(clanId);
      expect(me.profileLinks).toEqual([{ clanId, profileId: unlinkedBranch1ProfileId }]);
      expect(() => policy.assertMember(mockReq.user!, clanId)).not.toThrow();
    });

    it('NFR-01: Hồ sơ bị chuyển sang chi khác giữa lúc kiểm tra quyền và lúc liên kết -> 409, không liên kết', async () => {
      const req = await service.createJoinRequest(outsider5, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        branchId: branchTruongId,
        declaredRelation: 'Kiểm thử chuyển chi khi duyệt',
      });

      const movingProfile = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchTruongId,
        fullName: 'Nguyễn Văn Bị Chuyển Chi',
        gender: Gender.MALE,
        generation: 5,
        status: MemberStatus.ALIVE,
      });
      createdProfileIds.push(movingProfile.id);

      // Mô phỏng thao tác chuyển chi xảy ra sau khi Trưởng chi Chi Trưởng đã qua kiểm tra quyền
      // (đọc ngoài transaction) nhưng trước khi transaction liên kết hồ sơ chạy
      const originalTransaction = prisma.$transaction.bind(prisma);
      const txSpy = jest
        .spyOn(prisma, '$transaction')
        .mockImplementationOnce(async (...args: unknown[]) => {
          await prisma.memberProfile.update({
            where: { id: movingProfile.id },
            data: { branchId: branchThuId },
          });
          return (originalTransaction as (...a: unknown[]) => Promise<unknown>)(...args);
        });

      try {
        await expect(
          service.approveJoinRequest(branchHeadUser, req.data.id, {
            profileId: movingProfile.id,
            placement: { mode: PlacementMode.UNDETERMINED },
          }),
        ).rejects.toThrow(
          new ConflictException(
            'Hồ sơ phả hệ đã được chuyển sang chi khác trong lúc duyệt, vui lòng tải lại và thử lại',
          ),
        );
      } finally {
        txSpy.mockRestore();
      }

      // Transaction đã rollback: hồ sơ chưa có chủ, không có AccountProfileLink, yêu cầu vẫn PENDING
      const profileAfter = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: movingProfile.id },
      });
      expect(profileAfter.accountId).toBeNull();
      expect(profileAfter.branchId).toBe(branchThuId);
      await expect(
        prisma.accountProfileLink.findUnique({
          where: { accountId_clanId: { accountId: outsider5.id, clanId } },
        }),
      ).resolves.toBeNull();
      const reqAfter = await prisma.joinRequest.findUniqueOrThrow({ where: { id: req.data.id } });
      expect(reqAfter.status).toBe(RequestStatus.PENDING);

      await service.cancelJoinRequest(outsider5, req.data.id);
    });

    it('BR-05: Chặn duyệt liên kết vào hồ sơ đã có chủ sở hữu (409 Conflict) và chặn duyệt tài khoản đang bị khóa', async () => {
      const req = await service.createJoinRequest(outsider2, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu đời 5',
      });

      await expect(
        service.approveJoinRequest(clanHeadUser, req.data.id, {
          profileId: unlinkedBranch1ProfileId, // đã thuộc về outsider3 ở test trên
        }),
      ).rejects.toThrow(ConflictException);

      // Khóa tạm tài khoản outsider2 -> không thể duyệt liên kết
      await prisma.account.update({
        where: { id: outsider2.id },
        data: { status: 'LOCKED' },
      });
      await expect(
        service.approveJoinRequest(clanHeadUser, req.data.id, {
          newProfileData: { fullName: 'Tài khoản bị khóa', gender: Gender.MALE },
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Tài khoản người gửi yêu cầu hiện đang bị khóa, không thể phê duyệt liên kết',
        ),
      );
      await prisma.account.update({
        where: { id: outsider2.id },
        data: { status: 'ACTIVE' },
      });

      await service.cancelJoinRequest(outsider2, req.data.id);
    });

    it('không tự tạo hồ sơ với dữ liệu mặc định khi duyệt yêu cầu BY_CLAN_CODE với DTO rỗng (400 BadRequest)', async () => {
      const req = await service.createJoinRequest(outsider2, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu ngoại',
      });

      await expect(service.approveJoinRequest(clanHeadUser, req.data.id, {})).rejects.toThrow(
        BadRequestException,
      );

      // Bảo đảm không sinh hồ sơ ảo và yêu cầu vẫn ở trạng thái PENDING
      const unchangedReq = await prisma.joinRequest.findUniqueOrThrow({
        where: { id: req.data.id },
      });
      const createdProfile = await prisma.memberProfile.findUnique({
        where: { accountId: outsider2.id },
      });
      expect(unchangedReq.status).toBe(RequestStatus.PENDING);
      expect(createdProfile).toBeNull();

      await service.cancelJoinRequest(outsider2, req.data.id);
    });

    it('chống xung đột tuần tự: Hủy trước rồi duyệt sau -> duyệt bị 409 Conflict', async () => {
      const raceReq = await service.createJoinRequest(outsider2, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu đời 5',
      });

      const cancelRes = await service.cancelJoinRequest(outsider2, raceReq.data.id);
      expect(cancelRes.success).toBe(true);

      await expect(
        service.approveJoinRequest(clanHeadUser, raceReq.data.id, {
          newProfileData: {
            fullName: 'Nguyễn Đã Hủy',
            gender: Gender.MALE,
            branchId: branchThuId,
          },
          placement: { mode: PlacementMode.UNDETERMINED },
          reason: 'Cố tình duyệt khi đã hủy',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('NFR-07: Chống xung đột đồng thời thật (Promise.allSettled): Hủy và duyệt chạy song song chỉ đúng 1 bên thành công', async () => {
      const concurrentReq = await service.createJoinRequest(outsider4, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Thành viên kiểm thử đồng thời',
      });

      const [cancelOutcome, approveOutcome] = await Promise.allSettled([
        service.cancelJoinRequest(outsider4, concurrentReq.data.id),
        service.approveJoinRequest(clanHeadUser, concurrentReq.data.id, {
          newProfileData: {
            fullName: 'Nguyễn Đồng Thời',
            gender: Gender.MALE,
            branchId: branchThuId,
          },
          placement: { mode: PlacementMode.UNDETERMINED },
          reason: 'Duyệt đồng thời',
        }),
      ]);

      const succeeded = [cancelOutcome, approveOutcome].filter((r) => r.status === 'fulfilled');
      const failed = [cancelOutcome, approveOutcome].filter((r) => r.status === 'rejected');

      expect(succeeded).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);

      // Kiểm chứng tính nhất quán cuối cùng trong DB
      const finalReq = await prisma.joinRequest.findUniqueOrThrow({
        where: { id: concurrentReq.data.id },
      });
      const finalLink = await prisma.accountProfileLink.findUnique({
        where: { accountId_clanId: { accountId: outsider4.id, clanId } },
      });

      if (finalReq.status === RequestStatus.APPROVED) {
        expect(finalLink).not.toBeNull();
      } else {
        expect(finalReq.status).toBe(RequestStatus.CANCELLED);
        expect(finalLink).toBeNull();
      }
    });

    it('FR-06 & BR-02: BY_ACCOUNT_CODE có targetProfileId thuộc chi khác chi người thân (không gửi branchId) -> định tuyến Trưởng họ nhất quán khi gửi, liệt kê và duyệt', async () => {
      // Người thân (memberUser) ở Chi Trưởng, còn targetProfileId nằm ở Chi Thứ và không truyền dto.branchId
      const crossReq = await service.createJoinRequest(outsider5, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: memberUser.accountCode!,
        declaredRelation: 'Cháu họ ở Chi Thứ, nhờ Dũng giới thiệu',
        targetProfileId: unlinkedBranch2ProfileId,
      });

      expect(crossReq.data.targetProfileId).toBe(unlinkedBranch2ProfileId);
      expect(crossReq.data.targetBranchId).toBeNull();
      expect(crossReq.routing.clanId).toBe(clanId);
      expect(crossReq.routing.branchId).toBeNull();
      expect(crossReq.routing.routedToRole).toBe(RoleType.CLAN_HEAD);

      // Hàng đợi Trưởng chi Chi Trưởng KHÔNG thấy (không còn cảnh thấy trong hàng đợi nhưng duyệt bị 403)
      const branch1Queue = await service.listJoinRequests(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      expect(branch1Queue.items.some((item) => item.id === crossReq.data.id)).toBe(false);

      // Hàng đợi giả lập Trưởng chi Chi Thứ cũng KHÔNG thấy vì yêu cầu liên chi thuộc thẩm quyền Trưởng họ (BR-02)
      const simulatedBranch2Head: AuthUser = {
        ...branchHeadUser,
        id: '00000000-0000-4000-8000-000000000099',
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchThuId }],
      };
      const branch2Queue = await service.listJoinRequests(simulatedBranch2Head, {
        status: RequestStatus.PENDING,
      });
      expect(branch2Queue.items.some((item) => item.id === crossReq.data.id)).toBe(false);

      // Cả Trưởng chi Chi Trưởng lẫn Trưởng chi Chi Thứ đều không được duyệt/từ chối yêu cầu liên chi
      await expect(
        service.approveJoinRequest(branchHeadUser, crossReq.data.id, {}),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.approveJoinRequest(simulatedBranch2Head, crossReq.data.id, {}),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.rejectJoinRequest(simulatedBranch2Head, crossReq.data.id, {
          reason: 'Trưởng chi 2 cố từ chối yêu cầu liên chi',
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng họ thấy trong hàng đợi với routedToRole = CLAN_HEAD và duyệt liên kết thành công hồ sơ Chi Thứ
      const clanQueue = await service.listJoinRequests(clanHeadUser, {
        status: RequestStatus.PENDING,
      });
      const queuedItem = clanQueue.items.find((item) => item.id === crossReq.data.id);
      expect(queuedItem).toBeDefined();
      expect(queuedItem?.targetScope.branchId).toBeNull();
      expect(queuedItem?.targetScope.routedToRole).toBe(RoleType.CLAN_HEAD);

      const approveRes = await service.approveJoinRequest(clanHeadUser, crossReq.data.id, {
        placement: { mode: PlacementMode.UNDETERMINED },
        reason: 'Trưởng họ xác minh và duyệt yêu cầu liên chi',
      });
      expect(approveRes.success).toBe(true);
      expect(approveRes.profileId).toBe(unlinkedBranch2ProfileId);

      const linkedProfile = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: unlinkedBranch2ProfileId },
      });
      expect(linkedProfile.accountId).toBe(outsider5.id);
      expect(linkedProfile.branchId).toBe(branchThuId);

      const link = await prisma.accountProfileLink.findUniqueOrThrow({
        where: { accountId_clanId: { accountId: outsider5.id, clanId } },
      });
      expect(link.profileId).toBe(unlinkedBranch2ProfileId);
    });
  });

  describe('P1 Hardening: Partial unique index chống race condition & Backfill dữ liệu cũ', () => {
    it('P1 Race Condition: gửi 3 yêu cầu gia nhập đồng thời -> partial unique index chỉ cho phép đúng 1 bản ghi PENDING, các bản còn lại trả 409', async () => {
      const uniqueSuffix = Date.now().toString().slice(-6);
      const raceAcc = await prisma.account.create({
        data: {
          accountCode: `RACE${uniqueSuffix}`,
          phone: `0988${uniqueSuffix}`,
          email: `race_${uniqueSuffix}@example.com`,
          passwordHash: 'hashed-password',
          status: AccountStatus.ACTIVE,
        },
      });
      const raceUser: AuthUser = {
        id: raceAcc.id,
        accountCode: raceAcc.accountCode,
        phone: raceAcc.phone,
        email: raceAcc.email,
        status: raceAcc.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };

      try {
        const payload = {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Gửi đồng thời kiểm tra race condition',
        };

        const results = await Promise.allSettled([
          service.createJoinRequest(raceUser, payload),
          service.createJoinRequest(raceUser, payload),
          service.createJoinRequest(raceUser, payload),
        ]);

        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(2);
        for (const r of rejected) {
          expect(r.reason).toBeInstanceOf(ConflictException);
        }

        const pendingCount = await prisma.joinRequest.count({
          where: { requesterId: raceAcc.id, status: RequestStatus.PENDING },
        });
        expect(pendingCount).toBe(1);
      } finally {
        const raceReqs = await prisma.joinRequest.findMany({
          where: { requesterId: raceAcc.id },
          select: { id: true },
        });
        await prisma.notification.deleteMany({
          where: {
            OR: [
              { accountId: raceAcc.id },
              ...(raceReqs.length > 0 ? [{ refId: { in: raceReqs.map((r) => r.id) } }] : []),
            ],
          },
        });
        await prisma.joinRequest.deleteMany({ where: { requesterId: raceAcc.id } });
        await prisma.account.delete({ where: { id: raceAcc.id } });
      }
    });

    it('P1 Migration Backfill: bản ghi PENDING cũ (tạo trước khi có targetBranchId/targetClanId) sau khi backfill định tuyến đúng Trưởng chi theo BR-02', async () => {
      // Mô phỏng dữ liệu cũ trước migration: targetClanId = NULL, targetBranchId = NULL, kind = BY_ACCOUNT_CODE (người thân ở Chi Trưởng)
      const legacyReq = await prisma.joinRequest.create({
        data: {
          requesterId: outsider3.id,
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: memberUser.accountCode!,
          declaredRelation: 'Yêu cầu cũ trước migration',
          targetClanId: null,
          targetBranchId: null,
          targetProfileId: null,
          status: RequestStatus.PENDING,
        },
      });

      // Chạy lại đúng câu lệnh backfill trong migration 20261214000000_join_request_backfill_unique_and_clan
      await prisma.$executeRawUnsafe(`
        UPDATE "JoinRequest" jr
        SET "targetBranchId" = rel_mp."branchId"
        FROM "Account" rel_acc
        JOIN "MemberProfile" rel_mp ON rel_mp."accountId" = rel_acc."id"
        WHERE jr."id" = '${legacyReq.id}'
          AND jr."targetBranchId" IS NULL
          AND jr."kind" = 'BY_ACCOUNT_CODE'
          AND jr."targetProfileId" IS NULL
          AND UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"))
          AND rel_mp."branchId" IS NOT NULL;
      `);
      await prisma.$executeRawUnsafe(`
        UPDATE "JoinRequest" jr
        SET "targetClanId" = b."clanId"
        FROM "Branch" b
        WHERE jr."id" = '${legacyReq.id}'
          AND jr."targetClanId" IS NULL
          AND jr."targetBranchId" IS NOT NULL
          AND b."id" = jr."targetBranchId";
      `);

      const backfilled = await prisma.joinRequest.findUniqueOrThrow({
        where: { id: legacyReq.id },
      });
      expect(backfilled.targetBranchId).toBe(branchTruongId);
      expect(backfilled.targetClanId).toBe(clanId);

      // Hàng đợi Trưởng chi Chi Trưởng phải thấy yêu cầu sau backfill với routedToRole = BRANCH_HEAD
      const branchQueue = await service.listJoinRequests(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      const found = branchQueue.items.find((item) => item.id === legacyReq.id);
      expect(found).toBeDefined();
      expect(found?.targetScope.branchId).toBe(branchTruongId);
      expect(found?.targetScope.routedToRole).toBe(RoleType.BRANCH_HEAD);

      await service.cancelJoinRequest(outsider3, legacyReq.id);
    });

    it('P2 Backfill sync: người thân chỉ liên kết qua AccountProfileLink (MemberProfile.accountId = null) -> migration SQL và JoinService đều xác định đúng chi của người thân', async () => {
      const suffix = Date.now().toString().slice(-6);
      const linkOnlyRelAcc = await prisma.account.create({
        data: {
          accountCode: `APL${suffix}`,
          phone: `0961${suffix}`,
          email: `apl_${suffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const linkOnlyRelProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchTruongId,
          accountId: null, // Chỉ liên kết qua AccountProfileLink, không set MemberProfile.accountId
          fullName: `Người thân chỉ qua Link ${suffix}`,
          gender: Gender.MALE,
          generation: 3,
          status: MemberStatus.ALIVE,
        },
      });
      await prisma.accountProfileLink.create({
        data: {
          accountId: linkOnlyRelAcc.id,
          clanId,
          profileId: linkOnlyRelProfile.id,
        },
      });

      const requesterAcc = await prisma.account.create({
        data: {
          accountCode: `REQ1${suffix}`,
          phone: `0962${suffix}`,
          email: `req1_${suffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const requesterUser: AuthUser = {
        id: requesterAcc.id,
        accountCode: requesterAcc.accountCode,
        phone: requesterAcc.phone,
        email: requesterAcc.email,
        status: requesterAcc.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };

      try {
        // 1. Kiểm tra JoinService.createJoinRequest()
        const liveRes = await service.createJoinRequest(requesterUser, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: linkOnlyRelAcc.accountCode,
          declaredRelation: 'Con trai người thân chỉ liên kết qua AccountProfileLink',
        });
        expect(liveRes.data.targetBranchId).toBe(branchTruongId);
        expect(liveRes.routing.clanId).toBe(clanId);
        expect(liveRes.routing.branchId).toBe(branchTruongId);
        expect(liveRes.routing.routedToRole).toBe(RoleType.BRANCH_HEAD);

        await service.cancelJoinRequest(requesterUser, liveRes.data.id);

        // 2. Mô phỏng bản ghi cũ trước migration (targetBranchId = NULL, targetClanId = NULL, targetProfileId = NULL)
        const legacyReq = await prisma.joinRequest.create({
          data: {
            requesterId: requesterAcc.id,
            kind: JoinRequestKind.BY_ACCOUNT_CODE,
            referenceCode: linkOnlyRelAcc.accountCode,
            declaredRelation: 'Yêu cầu cũ người thân qua AccountProfileLink',
            targetClanId: null,
            targetBranchId: null,
            targetProfileId: null,
            status: RequestStatus.PENDING,
          },
        });

        await prisma.$executeRawUnsafe(`
          WITH resolved_no_target AS (
            SELECT
              jr."id",
              COALESCE(
                (
                  SELECT apl_mp."branchId"
                  FROM "AccountProfileLink" apl
                  JOIN "MemberProfile" apl_mp ON apl_mp."id" = apl."profileId"
                  WHERE apl."accountId" = rel_acc."id"
                  ORDER BY apl."linkedAt" ASC
                  LIMIT 1
                ),
                rel_mp."branchId"
              ) AS "resolvedBranchId"
            FROM "JoinRequest" jr
            JOIN "Account" rel_acc
              ON UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"))
            LEFT JOIN "MemberProfile" rel_mp
              ON rel_mp."accountId" = rel_acc."id"
            WHERE jr."id" = '${legacyReq.id}'
              AND jr."targetBranchId" IS NULL
              AND jr."kind" = 'BY_ACCOUNT_CODE'
              AND jr."targetProfileId" IS NULL
          )
          UPDATE "JoinRequest" jr
          SET "targetBranchId" = resolved_no_target."resolvedBranchId"
          FROM resolved_no_target
          WHERE jr."id" = resolved_no_target."id"
            AND resolved_no_target."resolvedBranchId" IS NOT NULL;
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "JoinRequest" jr
          SET "targetClanId" = b."clanId"
          FROM "Branch" b
          WHERE jr."id" = '${legacyReq.id}'
            AND jr."targetClanId" IS NULL
            AND jr."targetBranchId" IS NOT NULL
            AND b."id" = jr."targetBranchId";
        `);

        const backfilled = await prisma.joinRequest.findUniqueOrThrow({
          where: { id: legacyReq.id },
        });
        expect(backfilled.targetBranchId).toBe(branchTruongId);
        expect(backfilled.targetClanId).toBe(clanId);

        const branchQueue = await service.listJoinRequests(branchHeadUser, {
          status: RequestStatus.PENDING,
        });
        const queued = branchQueue.items.find((i) => i.id === legacyReq.id);
        expect(queued).toBeDefined();
        expect(queued?.targetScope.branchId).toBe(branchTruongId);
        expect(queued?.targetScope.routedToRole).toBe(RoleType.BRANCH_HEAD);
      } finally {
        const reqs = await prisma.joinRequest.findMany({
          where: { requesterId: requesterAcc.id },
          select: { id: true },
        });
        await prisma.notification.deleteMany({
          where: {
            OR: [
              { accountId: { in: [linkOnlyRelAcc.id, requesterAcc.id] } },
              ...(reqs.length > 0 ? [{ refId: { in: reqs.map((r) => r.id) } }] : []),
            ],
          },
        });
        await prisma.joinRequest.deleteMany({ where: { requesterId: requesterAcc.id } });
        await prisma.accountProfileLink.deleteMany({ where: { accountId: linkOnlyRelAcc.id } });
        await prisma.memberProfile.delete({ where: { id: linkOnlyRelProfile.id } });
        await prisma.account.deleteMany({
          where: { id: { in: [linkOnlyRelAcc.id, requesterAcc.id] } },
        });
      }
    });

    it('P2 Backfill sync (BR-02): người thân chưa có chi (branchId = null) nhưng targetProfileId có chi -> cả JoinService lẫn migration SQL đều giữ targetBranchId = null và định tuyến Trưởng họ', async () => {
      const suffix = Date.now().toString().slice(-6);
      const clanLevelRelAcc = await prisma.account.create({
        data: {
          accountCode: `NULB${suffix}`,
          phone: `0963${suffix}`,
          email: `nulb_${suffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const clanLevelRelProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: null, // Người thân ở cấp toàn họ (chưa gán chi)
          accountId: clanLevelRelAcc.id,
          fullName: `Người thân toàn họ ${suffix}`,
          gender: Gender.MALE,
          generation: 2,
          status: MemberStatus.ALIVE,
        },
      });
      await prisma.accountProfileLink.create({
        data: {
          accountId: clanLevelRelAcc.id,
          clanId,
          profileId: clanLevelRelProfile.id,
        },
      });

      const targetBranchProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchTruongId, // Hồ sơ đích thuộc Chi Trưởng
          accountId: null,
          fullName: `Hồ sơ đích Chi Trưởng ${suffix}`,
          gender: Gender.MALE,
          generation: 4,
          status: MemberStatus.ALIVE,
        },
      });

      const requesterAcc = await prisma.account.create({
        data: {
          accountCode: `REQ2${suffix}`,
          phone: `0964${suffix}`,
          email: `req2_${suffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const requesterUser: AuthUser = {
        id: requesterAcc.id,
        accountCode: requesterAcc.accountCode,
        phone: requesterAcc.phone,
        email: requesterAcc.email,
        status: requesterAcc.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };

      try {
        // 1. JoinService.createJoinRequest() -> targetBranchId = null, định tuyến CLAN_HEAD
        const liveRes = await service.createJoinRequest(requesterUser, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: clanLevelRelAcc.accountCode,
          declaredRelation: 'Cháu người thân toàn họ trỏ vào hồ sơ Chi Trưởng',
          targetProfileId: targetBranchProfile.id,
        });
        expect(liveRes.data.targetBranchId).toBeNull();
        expect(liveRes.routing.clanId).toBe(clanId);
        expect(liveRes.routing.branchId).toBeNull();
        expect(liveRes.routing.routedToRole).toBe(RoleType.CLAN_HEAD);

        await service.cancelJoinRequest(requesterUser, liveRes.data.id);

        // 2. Mô phỏng bản ghi cũ trước migration có targetProfileId (thuộc Chi Trưởng) nhưng người thân branchId = NULL
        const legacyReq = await prisma.joinRequest.create({
          data: {
            requesterId: requesterAcc.id,
            kind: JoinRequestKind.BY_ACCOUNT_CODE,
            referenceCode: clanLevelRelAcc.accountCode,
            declaredRelation: 'Yêu cầu cũ người thân toàn họ -> hồ sơ Chi Trưởng',
            targetClanId: null,
            targetBranchId: null,
            targetProfileId: targetBranchProfile.id,
            status: RequestStatus.PENDING,
          },
        });

        await prisma.$executeRawUnsafe(`
          WITH resolved AS (
            SELECT
              jr."id",
              target_mp."branchId" AS "targetBranchId",
              COALESCE(
                (
                  SELECT apl_mp."branchId"
                  FROM "AccountProfileLink" apl
                  JOIN "MemberProfile" apl_mp ON apl_mp."id" = apl."profileId"
                  WHERE apl."accountId" = rel_acc."id"
                  ORDER BY apl."linkedAt" ASC
                  LIMIT 1
                ),
                rel_mp."branchId"
              ) AS "relativeBranchId"
            FROM "JoinRequest" jr
            JOIN "MemberProfile" target_mp
              ON target_mp."id" = jr."targetProfileId"
            LEFT JOIN "Account" rel_acc
              ON UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"))
            LEFT JOIN "MemberProfile" rel_mp
              ON rel_mp."accountId" = rel_acc."id"
            WHERE jr."id" = '${legacyReq.id}'
              AND jr."targetBranchId" IS NULL
              AND jr."kind" = 'BY_ACCOUNT_CODE'
              AND jr."targetProfileId" IS NOT NULL
              AND target_mp."branchId" IS NOT NULL
          )
          UPDATE "JoinRequest" jr
          SET "targetBranchId" = resolved."targetBranchId"
          FROM resolved
          WHERE jr."id" = resolved."id"
            AND resolved."relativeBranchId" IS NOT NULL
            AND resolved."relativeBranchId" = resolved."targetBranchId";
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "JoinRequest" jr
          SET "targetClanId" = mp."clanId"
          FROM "MemberProfile" mp
          WHERE jr."id" = '${legacyReq.id}'
            AND jr."targetClanId" IS NULL
            AND jr."targetProfileId" IS NOT NULL
            AND mp."id" = jr."targetProfileId";
        `);

        const backfilled = await prisma.joinRequest.findUniqueOrThrow({
          where: { id: legacyReq.id },
        });
        expect(backfilled.targetBranchId).toBeNull();
        expect(backfilled.targetClanId).toBe(clanId);

        // Trưởng chi Chi Trưởng KHÔNG thấy; Trưởng họ thấy với routedToRole = CLAN_HEAD (nhất quán với JoinService)
        const branchQueue = await service.listJoinRequests(branchHeadUser, {
          status: RequestStatus.PENDING,
        });
        expect(branchQueue.items.some((i) => i.id === legacyReq.id)).toBe(false);

        const clanQueue = await service.listJoinRequests(clanHeadUser, {
          status: RequestStatus.PENDING,
        });
        const queuedForHead = clanQueue.items.find((i) => i.id === legacyReq.id);
        expect(queuedForHead).toBeDefined();
        expect(queuedForHead?.targetScope.branchId).toBeNull();
        expect(queuedForHead?.targetScope.routedToRole).toBe(RoleType.CLAN_HEAD);
      } finally {
        const reqs = await prisma.joinRequest.findMany({
          where: { requesterId: requesterAcc.id },
          select: { id: true },
        });
        await prisma.notification.deleteMany({
          where: {
            OR: [
              { accountId: { in: [clanLevelRelAcc.id, requesterAcc.id] } },
              ...(reqs.length > 0 ? [{ refId: { in: reqs.map((r) => r.id) } }] : []),
            ],
          },
        });
        await prisma.joinRequest.deleteMany({ where: { requesterId: requesterAcc.id } });
        await prisma.accountProfileLink.deleteMany({ where: { accountId: clanLevelRelAcc.id } });
        await prisma.memberProfile.deleteMany({
          where: { id: { in: [clanLevelRelProfile.id, targetBranchProfile.id] } },
        });
        await prisma.account.deleteMany({
          where: { id: { in: [clanLevelRelAcc.id, requesterAcc.id] } },
        });
      }
    });
  });

  describe('UC-27: Tích hợp thông báo cho yêu cầu gia nhập', () => {
    it('tạo yêu cầu -> thông báo Trưởng chi; hủy yêu cầu -> không tạo thông báo mới; từ chối -> thông báo người gửi không lộ lý do', async () => {
      const suffix = `${Date.now().toString().slice(-5)}9`;
      const tempAcc = await prisma.account.create({
        data: {
          accountCode: `NTJ${suffix}`,
          phone: `0989${suffix}`,
          email: `ntj_${suffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const tempUser: AuthUser = {
        id: tempAcc.id,
        accountCode: tempAcc.accountCode,
        phone: tempAcc.phone,
        email: tempAcc.email,
        status: AccountStatus.ACTIVE,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      };
      const reqIds: string[] = [];

      try {
        const created = await service.createJoinRequest(tempUser, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          branchId: branchTruongId,
          declaredRelation: 'Cháu ngoại Chi Trưởng',
        });
        reqIds.push(created.data.id);

        const createdNotifs = await prisma.notification.findMany({
          where: { refId: created.data.id },
        });
        expect(createdNotifs.some((n) => n.accountId === branchHeadUser.id && n.type === NOTIFICATION_TYPES.JOIN_REQUEST_CREATED && n.refType === NOTIFICATION_REF_TYPES.JOIN_REQUEST)).toBe(true);
        expect(createdNotifs.some((n) => n.accountId === clanHeadUser.id)).toBe(false);

        const beforeCancelCount = await prisma.notification.count({ where: { refId: created.data.id } });
        await service.cancelJoinRequest(tempUser, created.data.id);
        const afterCancelCount = await prisma.notification.count({ where: { refId: created.data.id } });
        expect(afterCancelCount).toBe(beforeCancelCount);

        const created2 = await service.createJoinRequest(tempUser, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          branchId: branchTruongId,
          declaredRelation: 'Gửi lại lần hai',
        });
        reqIds.push(created2.data.id);

        const secretReason = 'Lý do nhạy cảm không được lộ SĐT 0989000111';
        await service.rejectJoinRequest(branchHeadUser, created2.data.id, { reason: secretReason });

        const rejectedNotifs = await prisma.notification.findMany({
          where: { refId: created2.data.id, type: NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED },
        });
        expect(rejectedNotifs.length).toBeGreaterThanOrEqual(1);
        expect(rejectedNotifs.every((n) => n.accountId === tempUser.id)).toBe(true);
        for (const n of rejectedNotifs) {
          expect(n.content).not.toContain(secretReason);
          expect(n.content).not.toContain(tempAcc.phone);
          expect(n.content).not.toContain(tempAcc.email!);
        }
      } finally {
        if (reqIds.length > 0) {
          await withAppendOnlyPurge(prisma, async (tx) => {
            await tx.approvalDecision.deleteMany({ where: { joinRequestId: { in: reqIds } } });
            await tx.auditLog.deleteMany({ where: { entityType: 'JOIN_REQUEST', entityId: { in: reqIds } } });
          });
          await prisma.notification.deleteMany({ where: { OR: [{ accountId: tempAcc.id }, { refId: { in: reqIds } }] } });
          await prisma.joinRequest.deleteMany({ where: { id: { in: reqIds } } });
        }
        await prisma.account.delete({ where: { id: tempAcc.id } });
      }
    });
  });
});
