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
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { PlacementMode } from '../join/dto';
import { JoinModule } from '../join/join.module';
import { JoinService } from '../join/join.service';
import { InvitationsModule } from './invitations.module';
import { InvitationsService } from './invitations.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from '../notifications/notification.types';

describe('InvitationsService Integration Test (UC-06: Mời gia nhập & liên kết hồ sơ)', () => {
  let moduleRef: TestingModule;
  let service: InvitationsService;
  let joinService: JoinService;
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
  const createdInvitationIds: string[] = [];
  const createdJoinRequestIds: string[] = [];
  const createdRoleIds: string[] = [];

  let tagCounter = 10;
  let suffix = '';

  const makeTestAccount = async (
    tag: string,
    status: AccountStatus = AccountStatus.ACTIVE,
  ): Promise<AuthUser> => {
    const seqNum = tagCounter++;
    const seq = `${tag}${seqNum}`;
    const acc = await prisma.account.create({
      data: {
        accountCode: `INV${seq}${suffix}`,
        phone: `097${String(seqNum).padStart(2, '0')}${suffix}`,
        email: `inv_${seq}_${suffix}@example.com`,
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
    };
  };

  const makeProfile = async (
    fullName: string,
    branchId: string,
    status: MemberStatus = MemberStatus.ALIVE,
  ): Promise<string> => {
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

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-jwt-secret-uc06';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        AuthModule,
        GenealogyModule,
        JoinModule,
        InvitationsModule,
      ],
    }).compile();

    service = moduleRef.get<InvitationsService>(InvitationsService);
    joinService = moduleRef.get<JoinService>(JoinService);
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

    suffix = Date.now().toString().slice(-6);
    invitee1 = await makeTestAccount('1');
    invitee2 = await makeTestAccount('2');
    lockedInvitee = await makeTestAccount('3', AccountStatus.LOCKED);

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
    const invitationsToClean = await prisma.invitation.findMany({
      where: {
        OR: [
          { id: { in: createdInvitationIds } },
          { targetId: { in: createdAccountIds } },
          { targetProfileId: { in: createdProfileIds } },
        ],
      },
      select: { id: true },
    });
    const allInvIds = Array.from(
      new Set([...createdInvitationIds, ...invitationsToClean.map((i) => i.id)]),
    );

    const joinsToClean = await prisma.joinRequest.findMany({
      where: {
        OR: [
          { id: { in: createdJoinRequestIds } },
          { requesterId: { in: createdAccountIds } },
        ],
      },
      select: { id: true },
    });
    const allJoinIds = Array.from(
      new Set([...createdJoinRequestIds, ...joinsToClean.map((j) => j.id)]),
    );

    if (allInvIds.length > 0 || allJoinIds.length > 0) {
      await withAppendOnlyPurge(prisma, async (tx) => {
        await tx.auditLog.deleteMany({
          where: {
            OR: [
              ...(allInvIds.length > 0
                ? [{ entityType: 'INVITATION', entityId: { in: allInvIds } }]
                : []),
              ...(allJoinIds.length > 0
                ? [{ entityType: 'JOIN_REQUEST', entityId: { in: allJoinIds } }]
                : []),
            ],
          },
        });
        if (allJoinIds.length > 0) {
          await tx.approvalDecision.deleteMany({
            where: { joinRequestId: { in: allJoinIds } },
          });
        }
      });
    }

    await prisma.notification.deleteMany({
      where: {
        OR: [
          { accountId: { in: createdAccountIds } },
          ...(allInvIds.length > 0 ? [{ refId: { in: allInvIds } }] : []),
          ...(allJoinIds.length > 0 ? [{ refId: { in: allJoinIds } }] : []),
        ],
      },
    });

    if (allJoinIds.length > 0) {
      await prisma.joinRequest.deleteMany({
        where: { id: { in: allJoinIds } },
      });
    }

    if (allInvIds.length > 0) {
      await prisma.invitation.deleteMany({
        where: { id: { in: allInvIds } },
      });
    }

    if (createdRoleIds.length > 0) {
      await prisma.roleAssignment.deleteMany({
        where: { id: { in: createdRoleIds } },
      });
    }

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

  describe('Gửi lời mời (createInvitation), bảo vệ PII & phân quyền NFR-01 / BR-05', () => {
    it('chặn Kỹ thuật viên và thành viên thường gửi / xem / chấp nhận / hủy lời mời (403)', async () => {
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

      await expect(service.listInvitations(techSupportUser, {})).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listMyInvitations(techSupportUser, {})).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.acceptInvitation(techSupportUser, '00000000-0000-4000-8000-000000000001'),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.cancelInvitation(techSupportUser, '00000000-0000-4000-8000-000000000001'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn tài khoản bị cấp vai trò TECH_SUPPORT sau khi đã có lời mời PENDING gọi acceptInvitation (403)', async () => {
      const lateTechAcc = await makeTestAccount('T');
      const lateTechProfile = await makeProfile(`UC06 Hồ sơ LateTech ${suffix}`, branchTruongId);

      const inv = await service.createInvitation(clanHeadUser, {
        targetAccountCode: lateTechAcc.accountCode!,
        targetProfileId: lateTechProfile,
      });
      createdInvitationIds.push(inv.data.id);

      // Gán vai trò TECH_SUPPORT sau khi đã có lời mời PENDING
      const role = await prisma.roleAssignment.create({
        data: {
          accountId: lateTechAcc.id,
          type: RoleType.TECH_SUPPORT,
          clanId,
          branchId: null,
        },
      });
      createdRoleIds.push(role.id);

      const lateTechWithRole: AuthUser = {
        ...lateTechAcc,
        roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
      };

      // Chặn cả khi user object có role lẫn khi kiểm tra lại trong DB (defense-in-depth)
      await expect(service.acceptInvitation(lateTechWithRole, inv.data.id)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.acceptInvitation(lateTechAcc, inv.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      await service.cancelInvitation(clanHeadUser, inv.data.id);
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

    it('Trưởng chi gửi lời mời hợp lệ -> PENDING + AuditLog, không lộ phone/email, chặn gửi trùng 409', async () => {
      const res = await service.createInvitation(branchHeadUser, {
        targetAccountCode: invitee1.accountCode!.toLowerCase(),
        targetProfileId: profileBranch1A,
        proposedRole: 'Thành viên Chi Trưởng',
      });
      createdInvitationIds.push(res.data.id);

      expect(res.data.status).toBe(RequestStatus.PENDING);
      expect(res.data.targetProfileId).toBe(profileBranch1A);
      expect(res.data.targetProfile.clanId).toBe(clanId);

      // Không lộ phone / email trong ACCOUNT_SUMMARY_SELECT
      expect((res.data.target as Record<string, unknown>).phone).toBeUndefined();
      expect((res.data.target as Record<string, unknown>).email).toBeUndefined();
      expect((res.data.sender as Record<string, unknown>).phone).toBeUndefined();
      expect((res.data.sender as Record<string, unknown>).email).toBeUndefined();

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

      // Người được mời thấy trong GET /invitations/me với cấu trúc { items, nextCursor } và không lộ PII người gửi
      const myInvites = await service.listMyInvitations(invitee1, {
        status: RequestStatus.PENDING,
      });
      const matched = myInvites.items.find((i) => i.id === res.data.id);
      expect(matched).toBeTruthy();
      expect((matched!.sender as Record<string, unknown>).phone).toBeUndefined();
      expect((matched!.sender as Record<string, unknown>).email).toBeUndefined();

      // Từ chối bởi người khác -> 403
      await expect(service.declineInvitation(invitee2, res.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Người được mời từ chối -> REJECTED + AuditLog trong transaction, không tạo liên kết
      const declined = await service.declineInvitation(invitee1, res.data.id);
      expect(declined.success).toBe(true);

      const profileAfterDecline = await prisma.memberProfile.findUniqueOrThrow({
        where: { id: profileBranch1A },
      });
      expect(profileAfterDecline.accountId).toBeNull();
    });
  });

  describe('Phân quyền hủy (cancel), lọc chi (listInvitations) & phân trang cá nhân > 50 bản ghi', () => {
    it('lọc SQL JOIN theo phạm vi (NFR-01), chặn Trưởng chi lọc branchId chi khác (403) và phân trang cursor', async () => {
      const inv1 = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee1.accountCode!,
        targetProfileId: profileBranch1A,
      });
      const inv2 = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee2.accountCode!,
        targetProfileId: profileBranch2,
      });
      createdInvitationIds.push(inv1.data.id, inv2.data.id);

      // Trưởng chi Chi Trưởng chỉ thấy lời mời Chi Trưởng, không thấy Chi Thứ và không lộ phone/email
      const branchList = await service.listInvitations(branchHeadUser, {
        status: RequestStatus.PENDING,
      });
      const foundInv1 = branchList.items.find((i) => i.id === inv1.data.id);
      expect(foundInv1).toBeTruthy();
      expect((foundInv1!.target as Record<string, unknown>).phone).toBeUndefined();
      expect(branchList.items.some((i) => i.id === inv2.data.id)).toBe(false);

      // Trưởng chi lọc branchId của Chi Thứ -> 403 (NFR-01)
      await expect(
        service.listInvitations(branchHeadUser, { branchId: branchThuId }),
      ).rejects.toThrow(ForbiddenException);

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

      // Trưởng chi đương nhiệm CÓ THỂ hủy lời mời PENDING thuộc chi mình dù Trưởng họ là người gửi
      const branchCancelRes = await service.cancelInvitation(branchHeadUser, inv1.data.id);
      expect(branchCancelRes.success).toBe(true);

      // Trưởng chi Chi Trưởng KHÔNG thể hủy lời mời thuộc Chi Thứ -> 403
      await expect(service.cancelInvitation(branchHeadUser, inv2.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Trưởng họ hủy lời mời Chi Thứ -> OK
      await service.cancelInvitation(clanHeadUser, inv2.data.id);
    });

    it('người gửi bị thu hồi chức Trưởng chi không thể hủy lời mời cũ (NFR-02 -> 403)', async () => {
      const inv = await service.createInvitation(branchHeadUser, {
        targetAccountCode: invitee1.accountCode!,
        targetProfileId: profileBranch1A,
      });
      createdInvitationIds.push(inv.data.id);

      // Giả lập phiên sau khi bị thu hồi vai trò BRANCH_HEAD (roles = [])
      const revokedSender: AuthUser = {
        ...branchHeadUser,
        roles: [],
      };
      await expect(service.cancelInvitation(revokedSender, inv.data.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Quản lý đương nhiệm vẫn hủy được
      await expect(service.cancelInvitation(clanHeadUser, inv.data.id)).resolves.toMatchObject({
        success: true,
      });
    });

    it('listMyInvitations hỗ trợ cursor pagination và lọc status khi có hơn 50 bản ghi (PENDING cũ ngoài top 50)', async () => {
      const heavyInvitee = await makeTestAccount('H');
      const oldPendingProfile = await makeProfile(`UC06 Hồ sơ Pending cũ ${suffix}`, branchTruongId);

      // Tạo 1 lời mời PENDING cũ nhất (thời điểm sớm hơn 52 bản ghi REJECTED/CANCELLED mới hơn)
      const baseTime = new Date(Date.now() - 120_000);
      const oldPending = await prisma.invitation.create({
        data: {
          senderId: clanHeadUser.id,
          targetId: heavyInvitee.id,
          targetProfileId: oldPendingProfile,
          status: RequestStatus.PENDING,
          createdAt: baseTime,
        },
      });
      createdInvitationIds.push(oldPending.id);

      // Tạo thêm 52 lời mời lịch sử REJECTED mới hơn để đẩy oldPending ra ngoài 50 bản ghi đầu
      const historyRows = Array.from({ length: 52 }, (_, idx) => ({
        senderId: clanHeadUser.id,
        targetId: heavyInvitee.id,
        targetProfileId: oldPendingProfile,
        status: RequestStatus.REJECTED,
        createdAt: new Date(baseTime.getTime() + (idx + 1) * 1000),
      }));
      await prisma.invitation.createMany({ data: historyRows });

      // Lọc trực tiếp status = PENDING -> thấy ngay lời mời cũ dù có > 50 bản ghi mới hơn
      const onlyPending = await service.listMyInvitations(heavyInvitee, {
        status: RequestStatus.PENDING,
        limit: 20,
      });
      expect(onlyPending.items).toHaveLength(1);
      expect(onlyPending.items[0].id).toBe(oldPending.id);
      expect(onlyPending.nextCursor).toBeNull();

      // Duyệt hết các trang với limit=20 -> thu đủ 53 bản ghi không trùng, gồm cả oldPending ở trang cuối
      const collectedIds: string[] = [];
      let cursor: string | undefined = undefined;
      for (let page = 0; page < 5; page++) {
        const res = await service.listMyInvitations(heavyInvitee, { limit: 20, cursor });
        collectedIds.push(...res.items.map((i) => i.id));
        if (!res.nextCursor) break;
        cursor = res.nextCursor;
      }
      expect(collectedIds).toHaveLength(53);
      expect(new Set(collectedIds).size).toBe(53);
      expect(collectedIds[collectedIds.length - 1]).toBe(oldPending.id);

      await service.cancelInvitation(clanHeadUser, oldPending.id);
    });
  });

  describe('Concurrency (NFR-07) & Đồng bộ hai chiều UC-05 <-> UC-06', () => {
    it('gửi đồng thời 2 createInvitation vào cùng targetProfileId chỉ cho phép đúng 1 bản PENDING (1 thành công, 1 trả 409)', async () => {
      const accA = await makeTestAccount('CA');
      const accB = await makeTestAccount('CB');
      const sharedProfile = await makeProfile(`UC06 Hồ sơ Đua Gửi ${suffix}`, branchTruongId);

      const results = await Promise.allSettled([
        service.createInvitation(clanHeadUser, {
          targetAccountCode: accA.accountCode!,
          targetProfileId: sharedProfile,
        }),
        service.createInvitation(branchHeadUser, {
          targetAccountCode: accB.accountCode!,
          targetProfileId: sharedProfile,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);

      const pendingCount = await prisma.invitation.count({
        where: { targetProfileId: sharedProfile, status: RequestStatus.PENDING },
      });
      expect(pendingCount).toBe(1);
    });

    it('accept đồng thời 2 lời mời khác nhau của cùng 1 user không deadlock (1 thành công, 1 trả 409)', async () => {
      const raceUser = await makeTestAccount('RA');
      const profA = await makeProfile(`UC06 Hồ sơ RaceA ${suffix}`, branchTruongId);
      const profB = await makeProfile(`UC06 Hồ sơ RaceB ${suffix}`, branchTruongId);

      const invA = await service.createInvitation(clanHeadUser, {
        targetAccountCode: raceUser.accountCode!,
        targetProfileId: profA,
      });
      const invB = await service.createInvitation(clanHeadUser, {
        targetAccountCode: raceUser.accountCode!,
        targetProfileId: profB,
      });
      createdInvitationIds.push(invA.data.id, invB.data.id);

      const results = await Promise.allSettled([
        service.acceptInvitation(raceUser, invA.data.id),
        service.acceptInvitation(raceUser, invB.data.id),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);

      // Kiểm tra đúng 1 liên kết AccountProfileLink và lời mời còn lại đã bị CANCELLED
      const links = await prisma.accountProfileLink.findMany({
        where: { accountId: raceUser.id },
      });
      expect(links).toHaveLength(1);

      const bothInvs = await prisma.invitation.findMany({
        where: { id: { in: [invA.data.id, invB.data.id] } },
      });
      expect(bothInvs.filter((i) => i.status === RequestStatus.APPROVED)).toHaveLength(1);
      expect(bothInvs.filter((i) => i.status === RequestStatus.CANCELLED)).toHaveLength(1);
    });

    it('accept đồng thời với cancel chỉ có đúng 1 bên thành công', async () => {
      const inv = await service.createInvitation(clanHeadUser, {
        targetAccountCode: invitee2.accountCode!,
        targetProfileId: profileBranch2,
      });
      createdInvitationIds.push(inv.data.id);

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

    it('UC-06 -> UC-05: accept thành công liên kết đồng bộ, tự hủy JoinRequest PENDING và ghi AuditLog', async () => {
      const pendingJoin = await prisma.joinRequest.create({
        data: {
          requesterId: invitee1.id,
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Xin gia nhập trước khi nhận lời mời',
          targetClanId: clanId,
          status: RequestStatus.PENDING,
        },
      });
      createdJoinRequestIds.push(pendingJoin.id);

      const inv = await service.createInvitation(branchHeadUser, {
        targetAccountCode: invitee1.accountCode!,
        targetProfileId: profileBranch1B,
      });
      createdInvitationIds.push(inv.data.id);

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

    it('UC-05 -> UC-06: approveJoinRequest tự hủy các lời mời PENDING của tài khoản / hồ sơ để giải phóng hồ sơ X cho người khác', async () => {
      const accountA = await makeTestAccount('JA');
      const accountB = await makeTestAccount('JB');
      const profileX = await makeProfile(`UC06 Hồ sơ X ${suffix}`, branchTruongId);
      const profileY = await makeProfile(`UC06 Hồ sơ Y ${suffix}`, branchTruongId);

      // 1. Trưởng họ mời tài khoản A vào hồ sơ X
      const invToX = await service.createInvitation(clanHeadUser, {
        targetAccountCode: accountA.accountCode!,
        targetProfileId: profileX,
      });
      createdInvitationIds.push(invToX.data.id);

      // 2. Tài khoản A gửi yêu cầu xin gia nhập (UC-04) và được Trưởng họ duyệt liên kết vào hồ sơ Y (UC-05)
      const createdJoin = await joinService.createJoinRequest(accountA, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Con cháu đời 4',
      });
      createdJoinRequestIds.push(createdJoin.data.id);

      const approved = await joinService.approveJoinRequest(clanHeadUser, createdJoin.data.id, {
        profileId: profileY,
        placement: { mode: PlacementMode.UNDETERMINED },
        reason: 'Duyệt liên kết vào hồ sơ Y',
      });
      expect(approved.success).toBe(true);
      expect(approved.profileId).toBe(profileY);

      // 3. Lời mời cũ của A tới hồ sơ X phải tự động chuyển sang CANCELLED
      const invAfterJoin = await prisma.invitation.findUniqueOrThrow({
        where: { id: invToX.data.id },
      });
      expect(invAfterJoin.status).toBe(RequestStatus.CANCELLED);

      // 4. Hồ sơ X (chưa có chủ) giờ có thể mời tài khoản B ngay lập tức mà không bị chặn 409
      const invToB = await service.createInvitation(clanHeadUser, {
        targetAccountCode: accountB.accountCode!,
        targetProfileId: profileX,
      });
      createdInvitationIds.push(invToB.data.id);
      expect(invToB.data.status).toBe(RequestStatus.PENDING);

      await service.cancelInvitation(clanHeadUser, invToB.data.id);
    });

    it('đua đồng thời giữa approveJoinRequest (UC-05) và acceptInvitation (UC-06) chỉ tạo đúng 1 liên kết hợp lệ', async () => {
      const dualAcc = await makeTestAccount('DU');
      const profInvite = await makeProfile(`UC06 Hồ sơ DualInv ${suffix}`, branchTruongId);
      const profJoin = await makeProfile(`UC06 Hồ sơ DualJoin ${suffix}`, branchTruongId);

      const inv = await service.createInvitation(clanHeadUser, {
        targetAccountCode: dualAcc.accountCode!,
        targetProfileId: profInvite,
      });
      createdInvitationIds.push(inv.data.id);

      const jr = await joinService.createJoinRequest(dualAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Xin gia nhập đồng thời với lời mời',
      });
      createdJoinRequestIds.push(jr.data.id);

      const results = await Promise.allSettled([
        joinService.approveJoinRequest(clanHeadUser, jr.data.id, {
          profileId: profJoin,
          placement: { mode: PlacementMode.UNDETERMINED },
          reason: 'Duyệt đua với accept',
        }),
        service.acceptInvitation(dualAcc, inv.data.id),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);

      const links = await prisma.accountProfileLink.findMany({
        where: { accountId: dualAcc.id },
      });
      expect(links).toHaveLength(1);
    });
  });

  describe('UC-27: Tích hợp thông báo cho lời mời gia nhập', () => {
    it('gửi lời mời -> thông báo người được mời; từ chối -> thông báo người gửi; hủy -> không tạo thông báo mới', async () => {
      const targetUser = await makeTestAccount('NTF');
      const targetProf = await makeProfile('Nguyễn Thông Báo Mời', branchTruongId);

      const inv1 = await service.createInvitation(branchHeadUser, {
        targetAccountCode: targetUser.accountCode!,
        targetProfileId: targetProf,
      });
      createdInvitationIds.push(inv1.data.id);

      const receivedNotifs = await prisma.notification.findMany({
        where: { refId: inv1.data.id, type: NOTIFICATION_TYPES.INVITATION_RECEIVED },
      });
      expect(receivedNotifs.length).toBeGreaterThanOrEqual(1);
      expect(receivedNotifs.every((n) => n.accountId === targetUser.id && n.refType === NOTIFICATION_REF_TYPES.INVITATION)).toBe(true);

      await service.declineInvitation(targetUser, inv1.data.id);
      const declinedNotifs = await prisma.notification.findMany({
        where: { refId: inv1.data.id, type: NOTIFICATION_TYPES.INVITATION_DECLINED },
      });
      expect(declinedNotifs).toHaveLength(1);
      expect(declinedNotifs[0].accountId).toBe(branchHeadUser.id);

      const inv2 = await service.createInvitation(branchHeadUser, {
        targetAccountCode: targetUser.accountCode!,
        targetProfileId: targetProf,
      });
      createdInvitationIds.push(inv2.data.id);

      const beforeCancel = await prisma.notification.count({ where: { refId: inv2.data.id } });
      await service.cancelInvitation(branchHeadUser, inv2.data.id);
      const afterCancel = await prisma.notification.count({ where: { refId: inv2.data.id } });
      expect(afterCancel).toBe(beforeCancel);
    });
  });

  describe('Hiển thị senderName và bảo vệ PII người gửi trong danh sách lời mời', () => {
    it('listMyInvitations và listInvitations trả đúng senderName, Khuyết danh khi không có hồ sơ và không lộ SĐT/email người gửi', async () => {
      const linkedSenderAcc = await makeTestAccount('SL');
      const unlinkedSenderAcc = await makeTestAccount('SU');
      const invitee = await makeTestAccount('SN');

      const linkedSenderName = `Nguyễn Người Gửi ${suffix}`;
      const linkedSenderProfileId = await makeProfile(linkedSenderName, branchTruongId);
      await prisma.accountProfileLink.create({
        data: {
          accountId: linkedSenderAcc.id,
          clanId,
          profileId: linkedSenderProfileId,
        },
      });

      const linkedSender: AuthUser = {
        ...linkedSenderAcc,
        profileId: linkedSenderProfileId,
        clanId,
        profileLinks: [{ clanId, profileId: linkedSenderProfileId }],
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      };
      const unlinkedSender: AuthUser = {
        ...unlinkedSenderAcc,
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      };

      const targetProf1 = await makeProfile(`UC06 Đích Tên Người Gửi 1 ${suffix}`, branchTruongId);
      const targetProf2 = await makeProfile(`UC06 Đích Tên Người Gửi 2 ${suffix}`, branchTruongId);

      const invLinked = await service.createInvitation(linkedSender, {
        targetAccountCode: invitee.accountCode!,
        targetProfileId: targetProf1,
      });
      const invUnlinked = await service.createInvitation(unlinkedSender, {
        targetAccountCode: invitee.accountCode!,
        targetProfileId: targetProf2,
      });
      createdInvitationIds.push(invLinked.data.id, invUnlinked.data.id);

      const myList = await service.listMyInvitations(invitee, {
        status: RequestStatus.PENDING,
      });
      const myLinked = myList.items.find((i) => i.id === invLinked.data.id);
      const myUnlinked = myList.items.find((i) => i.id === invUnlinked.data.id);

      expect(myLinked?.senderName).toBe(linkedSenderName);
      expect(myUnlinked?.senderName).toBe('Khuyết danh');

      const myJson = JSON.stringify(myList);
      expect(myJson).not.toContain(linkedSenderAcc.phone!);
      expect(myJson).not.toContain(linkedSenderAcc.email!);
      expect(myJson).not.toContain(unlinkedSenderAcc.phone!);
      expect(myJson).not.toContain(unlinkedSenderAcc.email!);

      const managedList = await service.listInvitations(clanHeadUser, {
        status: RequestStatus.PENDING,
        limit: 100,
      });
      const managedLinked = managedList.items.find((i) => i.id === invLinked.data.id);
      const managedUnlinked = managedList.items.find((i) => i.id === invUnlinked.data.id);

      expect(managedLinked?.senderName).toBe(linkedSenderName);
      expect(managedUnlinked?.senderName).toBe('Khuyết danh');

      const managedJson = JSON.stringify([managedLinked, managedUnlinked]);
      expect(managedJson).not.toContain(linkedSenderAcc.phone!);
      expect(managedJson).not.toContain(linkedSenderAcc.email!);
      expect(managedJson).not.toContain(unlinkedSenderAcc.phone!);
      expect(managedJson).not.toContain(unlinkedSenderAcc.email!);

      await service.cancelInvitation(clanHeadUser, invLinked.data.id);
      await service.cancelInvitation(clanHeadUser, invUnlinked.data.id);
    });
  });
});
