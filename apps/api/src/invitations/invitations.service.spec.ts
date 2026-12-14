import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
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
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { InvitationsModule } from './invitations.module';
import { InvitationsService } from './invitations.service';

describe('InvitationsService Integration Test (UC-06: Mời gia nhập & liên kết hồ sơ)', () => {
  let moduleRef: TestingModule;
  let service: InvitationsService;
  let prisma: PrismaService;

  let clanId: string;
  let branchTruongId: string;
  let branchThuId: string;

  let clanHeadUser: AuthUser;
  let branchHeadUser: AuthUser;
  let memberUser: AuthUser;
  let techSupportUser: AuthUser;

  let invitee1: AuthUser;
  let invitee2: AuthUser;
  let lockedInvitee: AuthUser;

  let profileBranch1A: string;
  let profileBranch1B: string;
  let profileBranch2: string;
  let deceasedProfileId: string;

  const createdAccountIds: string[] = [];
  const createdProfileIds: string[] = [];

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-uc06';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        AuthModule,
        InvitationsModule,
      ],
    }).compile();

    service = moduleRef.get<InvitationsService>(InvitationsService);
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

    const suffix = Date.now().toString().slice(-6);
    const makeTestAccount = async (tag: string, status: AccountStatus = AccountStatus.ACTIVE) => {
      const acc = await prisma.account.create({
        data: {
          accountCode: `INV${tag}${suffix}`,
          phone: `097${tag}${suffix}`,
          email: `inv_${tag}_${suffix}@example.com`,
          passwordHash: 'hashed',
          status,
        },
      });
      createdAccountIds.push(acc.id);
      return {
        id: acc.id,
        accountCode: acc.accountCode,
        phone: acc.phone,
        email: acc.email,
        status: acc.status,
        profileId: null,
        clanId: null,
        profileLinks: [],
        roles: [],
      } as AuthUser;
    };

    invitee1 = await makeTestAccount('1');
    invitee2 = await makeTestAccount('2');
    lockedInvitee = await makeTestAccount('3', AccountStatus.LOCKED);

    const makeProfile = async (
      fullName: string,
      branchId: string,
      status: MemberStatus = MemberStatus.ALIVE,
    ) => {
      const prof = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId,
          fullName,
          gender: Gender.MALE,
          generation: 4,
          status,
        },
      });
      createdProfileIds.push(prof.id);
      return prof.id;
    };

    profileBranch1A = await makeProfile(`UC06 Hồ sơ Chi 1A ${suffix}`, branchTruongId);
    profileBranch1B = await makeProfile(`UC06 Hồ sơ Chi 1B ${suffix}`, branchTruongId);
    profileBranch2 = await makeProfile(`UC06 Hồ sơ Chi 2 ${suffix}`, branchThuId);
    deceasedProfileId = await makeProfile(
      `UC06 Hồ sơ Đã mất ${suffix}`,
      branchTruongId,
      MemberStatus.DECEASED,
    );
  });

  afterAll(async () => {
    await prisma.invitation.deleteMany({
      where: {
        OR: [
          { targetId: { in: createdAccountIds } },
          { targetProfileId: { in: createdProfileIds } },
        ],
      },
    });
    await prisma.joinRequest.deleteMany({
      where: { requesterId: { in: createdAccountIds } },
    });
    await prisma.accountProfileLink.deleteMany({
      where: {
        OR: [
          { accountId: { in: createdAccountIds } },
          { profileId: { in: createdProfileIds } },
        ],
      },
    });
    await prisma.memberProfile.deleteMany({
      where: { id: { in: createdProfileIds } },
    });
    await prisma.account.deleteMany({
      where: { id: { in: createdAccountIds } },
    });
    await moduleRef.close();
  });

  describe('Gửi lời mời (createInvitation) & phân quyền NFR-01 / BR-05', () => {
    it('chặn Kỹ thuật viên và thành viên thường gửi lời mời (403)', async () => {
      await expect(
        service.createInvitation(techSupportUser, {
          targetAccountCode: invitee1.accountCode!,
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.createInvitation(memberUser, {
          targetAccountCode: invitee1.accountCode!,
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn Trưởng chi mời vào hồ sơ thuộc chi khác (NFR-01 -> 403)', async () => {
      await expect(
        service.createInvitation(branchHeadUser, {
          targetAccountCode: invitee1.accountCode!,
          targetProfileId: profileBranch2,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn mời vào hồ sơ DECEASED, tài khoản LOCKED, tài khoản đã liên kết (BR-05) hoặc mã không tồn tại', async () => {
      await expect(
        service.createInvitation(clanHeadUser, {
          targetAccountCode: invitee1.accountCode!,
          targetProfileId: deceasedProfileId,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createInvitation(clanHeadUser, {
          targetAccountCode: lockedInvitee.accountCode!,
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createInvitation(clanHeadUser, {
          targetAccountCode: memberUser.accountCode!,
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.createInvitation(clanHeadUser, {
          targetAccountCode: 'ACC-KHONG-TON-TAI',
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('Trưởng chi gửi lời mời hợp lệ vào hồ sơ thuộc chi mình -> PENDING + AuditLog, chặn gửi trùng 409', async () => {
      const res = await service.createInvitation(branchHeadUser, {
        targetAccountCode: invitee1.accountCode!.toLowerCase(),
        targetProfileId: profileBranch1A,
        proposedRole: 'Thành viên Chi Trưởng',
      });

      expect(res.data.status).toBe(RequestStatus.PENDING);
      expect(res.data.targetProfileId).toBe(profileBranch1A);
      expect(res.data.targetProfile.clanId).toBe(clanId);

      // Gửi trùng vào cùng hồ sơ khi đang PENDING -> 409
      await expect(
        service.createInvitation(clanHeadUser, {
          targetAccountCode: invitee2.accountCode!,
          targetProfileId: profileBranch1A,
        }),
      ).rejects.toThrow(ConflictException);

      // Kiểm tra audit log
      const audit = await prisma.auditLog.findFirst({
        where: {
          entityType: 'INVITATION',
          entityId: res.data.id,
          action: 'CREATE_INVITATION',
          actorId: branchHeadUser.id,
        },
      });
      expect(audit).toBeTruthy();

      // Người được mời thấy trong GET /invitations/me
      const myInvites = await service.listMyInvitations(invitee1);
      expect(myInvites.some((i) => i.id === res.data.id)).toBe(true);

      // Từ chối bởi người khác -> 403
      await expect(service.declineInvitation(invitee2, res.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Người được mời từ chối -> REJECTED, không tạo liên kết
      const declined = await service.declineInvitation(invitee1, res.data.id);
      expect(declined.success).toBe(true);

      const profileAfterDecline = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: profileBranch1A },
      });
      expect(profileAfterDecline.accountId).toBeNull();
    });
  });

  describe('Danh sách quản lý (listInvitations), hủy (cancel) & xác nhận nguyên vẹn (accept)', () => {
    it('lọc theo phạm vi quyền (NFR-01) và phân trang cursor { items, nextCursor }', async () => {
      const inv1 = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee1.accountCode!,
        targetProfileId: profileBranch1A,
      });
      const inv2 = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee2.accountCode!,
        targetProfileId: profileBranch2,
      });

      // Trưởng chi Chi Trưởng chỉ thấy lời mời Chi Trưởng, không thấy Chi Thứ
      const branchList = await service.listInvitations(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      expect(branchList.items.some((i) => i.id === inv1.data.id)).toBe(true);
      expect(branchList.items.some((i) => i.id === inv2.data.id)).toBe(false);

      // Trưởng họ thấy cả 2 và phân trang limit=1
      const page1 = await service.listInvitations(clanHeadUser, {
        status: RequestStatus.PENDING,
        limit: 1,
      });
      expect(page1.items).toHaveLength(1);
      expect(page1.nextCursor).toBeTruthy();

      const page2 = await service.listInvitations(clanHeadUser, {
        status: RequestStatus.PENDING,
        limit: 1,
        cursor: page1.nextCursor!,
      });
      expect(page2.items.length).toBeGreaterThan(0);
      expect(page2.items[0].id).not.toBe(page1.items[0].id);

      // Hủy bởi người gửi / Trưởng họ -> CANCELLED
      const cancelRes = await service.cancelInvitation(clanHeadUser, inv1.data.id);
      expect(cancelRes.success).toBe(true);
      await service.cancelInvitation(clanHeadUser, inv2.data.id);
    });

    it('accept đồng thời với cancel chỉ có đúng 1 bên thành công (race condition)', async () => {
      const inv = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee2.accountCode!,
        targetProfileId: profileBranch2,
      });

      const results = await Promise.allSettled([
        service.acceptInvitation(invitee2, inv.data.id),
        service.cancelInvitation(clanHeadUser, inv.data.id),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    });

    it('accept thành công liên kết MemberProfile.accountId + AccountProfileLink, tự hủy JoinRequest PENDING và ghi AuditLog', async () => {
      // Tạo sẵn 1 JoinRequest PENDING của invitee1 để kiểm tra auto-cancel khi accept invitation
      const pendingJoin = await prisma.joinRequest.create({
        data: {
          requesterId: invitee1.id,
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Xin gia nhập trước khi nhận lời mời',
          status: RequestStatus.PENDING,
        },
      });

      const inv = await service.createInvitation(branchHeadUser, {
        targetAccountCode: invitee1.accountCode!,
        targetProfileId: profileBranch1B,
      });

      // Tài khoản khác không thể accept
      await expect(service.acceptInvitation(clanHeadUser, inv.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      const accepted = await service.acceptInvitation(invitee1, inv.data.id);
      expect(accepted.success).toBe(true);
      expect(accepted.profileId).toBe(profileBranch1B);
      expect(accepted.clanId).toBe(clanId);

      // Kiểm tra MemberProfile.accountId & AccountProfileLink đồng bộ
      const profile = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: profileBranch1B },
      });
      expect(profile.accountId).toBe(invitee1.id);

      const link = await prisma.accountProfileLink.findUniqueOrThrow({
        where: { accountId_clanId: { accountId: invitee1.id, clanId } },
      });
      expect(link.profileId).toBe(profileBranch1B);

      // Kiểm tra JoinRequest PENDING trước đó đã tự động chuyển sang CANCELLED
      const joinAfter = await prisma.joinRequest.findUniqueOrThrow({
        where: { id: pendingJoin.id },
      });
      expect(joinAfter.status).toBe(RequestStatus.CANCELLED);

      // Kiểm tra AuditLog
      const audit = await prisma.auditLog.findFirst({
        where: {
          entityType: 'INVITATION',
          entityId: inv.data.id,
          action: 'ACCEPT_INVITATION',
          actorId: invitee1.id,
        },
      });
      expect(audit).toBeTruthy();
    });
  });
});
