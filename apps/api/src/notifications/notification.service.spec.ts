import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  CalendarType,
  Gender,
  JoinRequestKind,
  MemberStatus,
  NotificationChannel,
  ProfileRequestType,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { ProfileUpdateRequestService } from '../genealogy/profile-update-request.service';
import { InvitationsModule } from '../invitations/invitations.module';
import { InvitationsService } from '../invitations/invitations.service';
import { JoinModule } from '../join/join.module';
import { JoinService } from '../join/join.service';
import { PlacementMode } from '../join/dto';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { withAppendOnlyPurge } from '../prisma/testing/append-only-purge';
import { acquireEmailOutboxTestLock } from '../prisma/testing/email-outbox-lock';
import { MailTransport } from './mail.transport';
import { NotificationService } from './notification.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from './notification.types';
import { NotificationsModule } from './notifications.module';

describe('NotificationService & Nghiệp vụ Integration Test (UC-27 / FR-48)', () => {
  let releaseOutboxLock: (() => Promise<void>) | null = null;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let notificationService: NotificationService;
  let joinService: JoinService;
  let invitationsService: InvitationsService;
  let profileUpdateRequestService: ProfileUpdateRequestService;

  let smtpConfigured = true;
  const mockMailTransport = {
    isConfigured: jest.fn(() => smtpConfigured),
    send: jest.fn(async () => undefined),
    onModuleDestroy: jest.fn(),
  };

  let clanId: string;
  let clanCode: string;
  let branchActiveId: string;
  let branchEmptyId: string;
  let branchExpiredId: string;
  let branchOtherId: string;

  let clanHead: AuthUser;
  let branchHeadActive: AuthUser;
  let branchHeadOther: AuthUser;
  let branchHeadExpired: AuthUser;
  let memberInActiveBranch: AuthUser;
  let outsiderNoEmail: AuthUser;

  let profileInActiveBranchId: string;
  let profileInEmptyBranchId: string;
  let profileForDeathRecordId: string;
  let unlinkedProfile1Id: string;
  let unlinkedProfile2Id: string;
  let unlinkedProfile3Id: string;
  let unlinkedProfile4Id: string;

  const createdAccountIds: string[] = [];
  const createdProfileIds: string[] = [];
  const createdJoinReqIds: string[] = [];
  const createdInvitationIds: string[] = [];
  const createdProfileReqIds: string[] = [];
  let seq = 1;
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  async function createAccount(opts: {
    tag: string;
    email?: string | null;
    status?: AccountStatus;
  }): Promise<AuthUser> {
    const idx = String(seq++).padStart(2, '0');
    const acc = await prisma.account.create({
      data: {
        accountCode: `N${opts.tag}${idx}${runSuffix}`.slice(0, 14).toUpperCase(),
        phone: `091${idx}${runSuffix.slice(0, 5)}`,
        email: opts.email === undefined ? `notif_${opts.tag}_${idx}_${runSuffix}@example.com` : opts.email,
        passwordHash: 'hashed',
        status: opts.status ?? AccountStatus.ACTIVE,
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
  }

  async function linkProfile(user: AuthUser, branchId: string | null, fullName: string) {
    const prof = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        accountId: user.id,
        fullName,
        gender: Gender.MALE,
        generation: 3,
        status: MemberStatus.ALIVE,
      },
    });
    createdProfileIds.push(prof.id);
    await prisma.accountProfileLink.create({
      data: { accountId: user.id, clanId, profileId: prof.id },
    });
    user.profileId = prof.id;
    user.clanId = clanId;
    user.profileLinks = [{ clanId, profileId: prof.id }];
    return prof.id;
  }

  async function createUnlinkedProfile(branchId: string | null, fullName: string) {
    const prof = await prisma.memberProfile.create({
      data: {
        clanId,
        branchId,
        fullName,
        gender: Gender.MALE,
        generation: 4,
        status: MemberStatus.ALIVE,
      },
    });
    createdProfileIds.push(prof.id);
    return prof.id;
  }

  beforeAll(async () => {
    releaseOutboxLock = await acquireEmailOutboxTestLock();
    try {
      moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            load: [
              () => ({
                JWT_ACCESS_SECRET: 'test-notif-secret-1234567890',
                WEB_ORIGIN: 'http://localhost:5173',
              }),
            ],
          }),
          PrismaModule,
          AuditModule,
          NotificationsModule,
          AuthModule,
          GenealogyModule,
          JoinModule,
          InvitationsModule,
        ],
      })
        .overrideProvider(MailTransport)
        .useValue(mockMailTransport)
        .compile();

      prisma = moduleRef.get(PrismaService);
      notificationService = moduleRef.get(NotificationService);
      joinService = moduleRef.get(JoinService);
      invitationsService = moduleRef.get(InvitationsService);
      profileUpdateRequestService = moduleRef.get(ProfileUpdateRequestService);

      clanCode = `CLAN-NT-${runSuffix}`;
      const clan = await prisma.clan.create({
        data: { clanCode, name: `Dòng họ Thông Báo ${runSuffix}` },
      });
      clanId = clan.id;

      const [bActive, bEmpty, bExpired, bOther] = await Promise.all([
        prisma.branch.create({ data: { clanId, name: 'Chi Có Trưởng Chi' } }),
        prisma.branch.create({ data: { clanId, name: 'Chi Trống' } }),
        prisma.branch.create({ data: { clanId, name: 'Chi Hết Hạn Trưởng Chi' } }),
        prisma.branch.create({ data: { clanId, name: 'Chi Khác Ngoài Phạm Vi' } }),
      ]);
      branchActiveId = bActive.id;
      branchEmptyId = bEmpty.id;
      branchExpiredId = bExpired.id;
      branchOtherId = bOther.id;

      clanHead = await createAccount({ tag: 'CH' });
      branchHeadActive = await createAccount({ tag: 'BA' });
      branchHeadOther = await createAccount({ tag: 'BO' });
      branchHeadExpired = await createAccount({ tag: 'BE' });
      memberInActiveBranch = await createAccount({ tag: 'MB' });
      outsiderNoEmail = await createAccount({ tag: 'NE', email: null });

      await linkProfile(clanHead, null, 'Trưởng Họ Test');
      await linkProfile(branchHeadActive, branchActiveId, 'Trưởng Chi Active');
      await linkProfile(branchHeadOther, branchOtherId, 'Trưởng Chi Khác');
      await linkProfile(branchHeadExpired, branchExpiredId, 'Trưởng Chi Hết Hạn');
      await linkProfile(memberInActiveBranch, branchActiveId, 'Thành Viên Chi Active');

      await prisma.roleAssignment.createMany({
        data: [
          { accountId: clanHead.id, clanId, branchId: null, type: RoleType.CLAN_HEAD, validTo: null },
          {
            accountId: branchHeadActive.id,
            clanId,
            branchId: branchActiveId,
            type: RoleType.BRANCH_HEAD,
            validTo: null,
          },
          {
            accountId: branchHeadOther.id,
            clanId,
            branchId: branchOtherId,
            type: RoleType.BRANCH_HEAD,
            validTo: null,
          },
          {
            accountId: branchHeadExpired.id,
            clanId,
            branchId: branchExpiredId,
            type: RoleType.BRANCH_HEAD,
            validTo: new Date(Date.now() - 60_000), // Đã hết hạn
          },
        ],
      });
      clanHead.roles = [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }];
      branchHeadActive.roles = [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchActiveId }];
      branchHeadOther.roles = [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchOtherId }];

      profileInActiveBranchId = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Chi Active');
      profileInEmptyBranchId = await createUnlinkedProfile(branchEmptyId, 'Hồ Sơ Chi Trống');
      profileForDeathRecordId = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Ghi Nhận Qua Đời');
      unlinkedProfile1Id = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Gia Nhập 1');
      unlinkedProfile2Id = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Gia Nhập 2');
      unlinkedProfile3Id = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Lời Mời 1');
      unlinkedProfile4Id = await createUnlinkedProfile(branchActiveId, 'Hồ Sơ Lời Mời 2');
    } catch (err) {
      await releaseOutboxLock();
      releaseOutboxLock = null;
      throw err;
    }
  }, 120_000);

  beforeEach(() => {
    smtpConfigured = true;
    mockMailTransport.isConfigured.mockImplementation(() => smtpConfigured);
    mockMailTransport.send.mockClear();
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await withAppendOnlyPurge(prisma, async (tx) => {
          await tx.approvalDecision.deleteMany({
            where: {
              OR: [
                ...(createdJoinReqIds.length > 0
                  ? [{ joinRequestId: { in: createdJoinReqIds } }]
                  : []),
                ...(createdProfileReqIds.length > 0
                  ? [{ profileUpdateRequestId: { in: createdProfileReqIds } }]
                  : []),
              ],
            },
          });
          await tx.auditLog.deleteMany({
            where: {
              OR: [
                { actorId: { in: createdAccountIds } },
                ...(createdJoinReqIds.length > 0 ? [{ entityId: { in: createdJoinReqIds } }] : []),
                ...(createdInvitationIds.length > 0
                  ? [{ entityId: { in: createdInvitationIds } }]
                  : []),
                ...(createdProfileReqIds.length > 0
                  ? [{ entityId: { in: createdProfileReqIds } }]
                  : []),
              ],
            },
          });
        });

        await prisma.notification.deleteMany({
          where: { accountId: { in: createdAccountIds } },
        });
        await prisma.requestMessage.deleteMany({
          where: { requestId: { in: createdProfileReqIds } },
        });
        if (clanId) {
          await prisma.profileUpdateRequest.deleteMany({ where: { clanId } });
        }
        await prisma.invitation.deleteMany({
          where: {
            OR: [{ senderId: { in: createdAccountIds } }, { targetId: { in: createdAccountIds } }],
          },
        });
        await prisma.joinRequest.deleteMany({ where: { requesterId: { in: createdAccountIds } } });
        if (clanId) {
          await prisma.roleAssignment.deleteMany({ where: { clanId } });
          await prisma.accountProfileLink.deleteMany({ where: { clanId } });
          await prisma.memberProfile.deleteMany({ where: { clanId } });
          await prisma.branch.deleteMany({ where: { clanId } });
          await prisma.clan.delete({ where: { id: clanId } });
        }
        await prisma.account.deleteMany({ where: { id: { in: createdAccountIds } } });
      }
      if (moduleRef) {
        await moduleRef.close();
      }
    } finally {
      await releaseOutboxLock?.();
      releaseOutboxLock = null;
    }
  });

  describe('resolveApproverIds — định tuyến người duyệt theo chi/họ và validTo', () => {
    it('chi có Trưởng chi còn hiệu lực -> chỉ trả Trưởng chi đó', async () => {
      const ids = await prisma.$transaction((tx) =>
        notificationService.resolveApproverIds(tx, {
          clanId,
          branchId: branchActiveId,
          excludeAccountId: memberInActiveBranch.id,
        }),
      );
      expect(ids).toEqual([branchHeadActive.id]);
    });

    it('chi trống (chưa có Trưởng chi) -> fallback về Trưởng họ', async () => {
      const ids = await prisma.$transaction((tx) =>
        notificationService.resolveApproverIds(tx, {
          clanId,
          branchId: branchEmptyId,
          excludeAccountId: memberInActiveBranch.id,
        }),
      );
      expect(ids).toEqual([clanHead.id]);
    });

    it('không gắn chi (branchId = null) -> trả Trưởng họ', async () => {
      const ids = await prisma.$transaction((tx) =>
        notificationService.resolveApproverIds(tx, {
          clanId,
          branchId: null,
          excludeAccountId: memberInActiveBranch.id,
        }),
      );
      expect(ids).toEqual([clanHead.id]);
    });

    it('Trưởng chi đã hết hạn validTo -> bỏ qua và fallback về Trưởng họ', async () => {
      const ids = await prisma.$transaction((tx) =>
        notificationService.resolveApproverIds(tx, {
          clanId,
          branchId: branchExpiredId,
          excludeAccountId: memberInActiveBranch.id,
        }),
      );
      expect(ids).toEqual([clanHead.id]);
    });

    it('khi rỗng (không còn người duyệt sau khi loại excludeAccountId) -> ghi logger.warn kèm type/refId và không ném lỗi', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const ids = await prisma.$transaction((tx) =>
          notificationService.resolveApproverIds(tx, {
            clanId,
            branchId: null,
            excludeAccountId: clanHead.id,
            requestType: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
            requestId: 'req-empty-approver-1',
          }),
        );
        expect(ids).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining(NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED),
        );
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('req-empty-approver-1'));
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('chi có Trưởng chi còn hiệu lực nhưng tài khoản LOCKED -> chuyển sang Trưởng họ', async () => {
      const lockedBranch = await prisma.branch.create({
        data: { clanId, name: `Chi Trưởng Chi Khóa ${runSuffix}` },
      });
      const lockedBranchHead = await createAccount({ tag: 'LB', status: AccountStatus.LOCKED });
      const role = await prisma.roleAssignment.create({
        data: {
          accountId: lockedBranchHead.id,
          clanId,
          branchId: lockedBranch.id,
          type: RoleType.BRANCH_HEAD,
          validTo: null,
        },
      });

      try {
        const ids = await prisma.$transaction((tx) =>
          notificationService.resolveApproverIds(tx, {
            clanId,
            branchId: lockedBranch.id,
            excludeAccountId: memberInActiveBranch.id,
          }),
        );
        expect(ids).toEqual([clanHead.id]);
      } finally {
        await prisma.roleAssignment.delete({ where: { id: role.id } });
        await prisma.branch.delete({ where: { id: lockedBranch.id } });
      }
    });

    it('Trưởng họ có tài khoản LOCKED (branchId = null) -> trả mảng rỗng, ghi cảnh báo log và không ném lỗi', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      await prisma.account.update({
        where: { id: clanHead.id },
        data: { status: AccountStatus.LOCKED },
      });

      try {
        const ids = await prisma.$transaction((tx) =>
          notificationService.resolveApproverIds(tx, {
            clanId,
            branchId: null,
            excludeAccountId: memberInActiveBranch.id,
            requestType: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED,
            requestId: 'req-locked-clan-head-1',
          }),
        );
        expect(ids).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining(NOTIFICATION_TYPES.JOIN_REQUEST_CREATED),
        );
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('req-locked-clan-head-1'));
      } finally {
        await prisma.account.update({
          where: { id: clanHead.id },
          data: { status: AccountStatus.ACTIVE },
        });
        warnSpy.mockRestore();
      }
    });

    it('đầu cuối: resolveApproverIds rồi notifyInTx khi Trưởng chi bị khóa -> Trưởng họ có đúng 1 thông báo IN_APP, Trưởng chi bị khóa không có', async () => {
      const lockedBranch = await prisma.branch.create({
        data: { clanId, name: `Chi Trưởng Chi Khóa E2E ${runSuffix}` },
      });
      const lockedBranchHead = await createAccount({ tag: 'LE', status: AccountStatus.LOCKED });
      const role = await prisma.roleAssignment.create({
        data: {
          accountId: lockedBranchHead.id,
          clanId,
          branchId: lockedBranch.id,
          type: RoleType.BRANCH_HEAD,
          validTo: null,
        },
      });
      const refId = randomUUID();

      try {
        await prisma.$transaction(async (tx) => {
          const approverIds = await notificationService.resolveApproverIds(tx, {
            clanId,
            branchId: lockedBranch.id,
            excludeAccountId: memberInActiveBranch.id,
            requestType: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED,
            requestId: refId,
          });
          await notificationService.notifyInTx(tx, {
            type: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED,
            recipientIds: approverIds,
            content: 'Có yêu cầu gia nhập mới chờ duyệt.',
            refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
            refId,
            dedupeScope: refId,
            email: false,
          });
        });

        const clanHeadNotifs = await prisma.notification.findMany({
          where: {
            refId,
            accountId: clanHead.id,
            channel: NotificationChannel.IN_APP,
          },
        });
        const lockedBranchHeadNotifs = await prisma.notification.findMany({
          where: {
            refId,
            accountId: lockedBranchHead.id,
          },
        });

        expect(clanHeadNotifs).toHaveLength(1);
        expect(lockedBranchHeadNotifs).toHaveLength(0);
      } finally {
        await prisma.notification.deleteMany({ where: { refId } });
        await prisma.roleAssignment.delete({ where: { id: role.id } });
        await prisma.branch.delete({ where: { id: lockedBranch.id } });
      }
    });
  });

  describe('Nguyên tử (rollback), chống trùng (dedupeKey) & cấu hình SMTP', () => {
    it('rollback: ép lỗi sau notifyInTx trong cùng transaction -> không còn dòng thông báo nào trong DB', async () => {
      const refId = randomUUID();
      await expect(
        prisma.$transaction(async (tx) => {
          await notificationService.notifyInTx(tx, {
            type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
            recipientIds: [clanHead.id],
            content: 'Thông báo sẽ bị rollback',
            refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
            refId,
            dedupeScope: refId,
            email: true,
          });
          throw new Error('FORCED_ROLLBACK_AFTER_NOTIFY');
        }),
      ).rejects.toThrow('FORCED_ROLLBACK_AFTER_NOTIFY');

      const remaining = await prisma.notification.count({ where: { refId } });
      expect(remaining).toBe(0);
    });

    it('notifyInTx gọi hai lần cùng khóa -> chỉ tạo một dòng mỗi kênh và transaction vẫn commit', async () => {
      const refId = randomUUID();
      await prisma.$transaction(async (tx) => {
        const first = await notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [clanHead.id, clanHead.id],
          content: 'Thông báo thử trùng khóa',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId,
          dedupeScope: refId,
          email: true,
        });
        const second = await notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [clanHead.id],
          content: 'Thông báo thử trùng khóa',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId,
          dedupeScope: refId,
          email: true,
        });
        expect(first.created).toBe(2); // 1 IN_APP + 1 EMAIL
        expect(second.created).toBe(0);
      });

      const rows = await prisma.notification.findMany({ where: { refId } });
      expect(rows).toHaveLength(2);
      expect(rows.filter((r) => r.channel === NotificationChannel.IN_APP)).toHaveLength(1);
      expect(rows.filter((r) => r.channel === NotificationChannel.EMAIL)).toHaveLength(1);
    });

    it('không cấu hình SMTP -> notifyInTx(email: true) chỉ tạo dòng IN_APP, không tạo dòng EMAIL', async () => {
      smtpConfigured = false;
      const refId = randomUUID();
      await prisma.$transaction((tx) =>
        notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
          recipientIds: [clanHead.id],
          content: 'Lời mời khi không có SMTP',
          refType: NOTIFICATION_REF_TYPES.INVITATION,
          refId,
          dedupeScope: refId,
          email: true,
        }),
      );

      const rows = await prisma.notification.findMany({ where: { refId } });
      expect(rows).toHaveLength(1);
      expect(rows[0].channel).toBe(NotificationChannel.IN_APP);
    });

    it('tài khoản không có email -> vẫn tạo IN_APP, không tạo EMAIL dù SMTP đã cấu hình', async () => {
      const refId = randomUUID();
      await prisma.$transaction((tx) =>
        notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [outsiderNoEmail.id],
          content: 'Kết quả duyệt cho tài khoản không có email',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId,
          dedupeScope: refId,
          email: true,
        }),
      );

      const rows = await prisma.notification.findMany({ where: { refId } });
      expect(rows).toHaveLength(1);
      expect(rows[0].channel).toBe(NotificationChannel.IN_APP);
    });

    it('truyền createdAt tùy chọn -> ghi đúng mốc createdAt cho cả dòng IN_APP và EMAIL', async () => {
      const refId = randomUUID();
      const customCreatedAt = new Date('2026-12-23T15:30:45.123Z');
      await prisma.$transaction((tx) =>
        notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [clanHead.id],
          content: 'Thông báo có createdAt tùy chọn',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId,
          dedupeScope: refId,
          email: true,
          createdAt: customCreatedAt,
        }),
      );

      const rows = await prisma.notification.findMany({ where: { refId } });
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.createdAt.getTime() === customCreatedAt.getTime())).toBe(true);
    });
  });

  describe('Đủ 10 loại thông báo trong bảng — đúng người nhận, đúng refId, người ngoài phạm vi không nhận', () => {
    it('JOIN_REQUEST_CREATED + JOIN_REQUEST_APPROVED + duyệt đồng thời hai lần chỉ tạo một thông báo', async () => {
      const applicant = await createAccount({ tag: 'JA' });
      const created = await joinService.createJoinRequest(applicant, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchActiveId,
        declaredRelation: 'Con cháu Chi Active',
      });
      createdJoinReqIds.push(created.data.id);

      const createdNotifs = await prisma.notification.findMany({
        where: { refId: created.data.id, type: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED },
      });
      expect(createdNotifs).toHaveLength(1);
      expect(createdNotifs[0].accountId).toBe(branchHeadActive.id);
      expect(createdNotifs[0].channel).toBe(NotificationChannel.IN_APP);
      expect(createdNotifs[0].refType).toBe(NOTIFICATION_REF_TYPES.JOIN_REQUEST);
      // Người ngoài phạm vi (Trưởng chi khác, Trưởng họ khi chi đã có Trưởng chi, thành viên) không nhận
      expect(
        await prisma.notification.count({
          where: {
            refId: created.data.id,
            accountId: { in: [branchHeadOther.id, clanHead.id, memberInActiveBranch.id] },
          },
        }),
      ).toBe(0);

      // Hai lần duyệt đồng thời -> chỉ 1 thành công và chỉ tạo 1 bộ thông báo (1 IN_APP + 1 EMAIL)
      const [r1, r2] = await Promise.allSettled([
        joinService.approveJoinRequest(branchHeadActive, created.data.id, {
          profileId: unlinkedProfile1Id,
          placement: { mode: PlacementMode.UNDETERMINED },
        }),
        joinService.approveJoinRequest(clanHead, created.data.id, {
          profileId: unlinkedProfile1Id,
          placement: { mode: PlacementMode.UNDETERMINED },
        }),
      ]);
      expect([r1, r2].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect([r1, r2].filter((r) => r.status === 'rejected')).toHaveLength(1);

      const approvedNotifs = await prisma.notification.findMany({
        where: { refId: created.data.id, type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED },
      });
      expect(approvedNotifs).toHaveLength(2);
      expect(approvedNotifs.every((n) => n.accountId === applicant.id)).toBe(true);
      expect(approvedNotifs.some((n) => n.channel === NotificationChannel.IN_APP)).toBe(true);
      expect(approvedNotifs.some((n) => n.channel === NotificationChannel.EMAIL)).toBe(true);
    });

    it('JOIN_REQUEST_REJECTED — gửi IN_APP + EMAIL tới người gửi, không chứa SĐT/email/lý do từ chối', async () => {
      const applicant = await createAccount({ tag: 'JR' });
      const created = await joinService.createJoinRequest(applicant, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchEmptyId,
        declaredRelation: 'Xin vào chi trống',
      });
      createdJoinReqIds.push(created.data.id);

      // Chi trống -> Trưởng họ nhận JOIN_REQUEST_CREATED
      const createdNotifs = await prisma.notification.findMany({
        where: { refId: created.data.id, type: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED },
      });
      expect(createdNotifs).toHaveLength(1);
      expect(createdNotifs[0].accountId).toBe(clanHead.id);

      const sensitiveReason = 'Từ chối vì sai địa chỉ 123 Lê Lợi và SĐT 0912345678';
      await joinService.rejectJoinRequest(clanHead, created.data.id, { reason: sensitiveReason });

      const rejectedNotifs = await prisma.notification.findMany({
        where: { refId: created.data.id, type: NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED },
      });
      expect(rejectedNotifs).toHaveLength(2);
      expect(rejectedNotifs.every((n) => n.accountId === applicant.id)).toBe(true);
      for (const n of rejectedNotifs) {
        expect(n.content).not.toContain(sensitiveReason);
        expect(n.content).not.toContain('123 Lê Lợi');
        expect(n.content).not.toContain(applicant.phone!);
        expect(n.content).not.toContain(applicant.email!);
      }
    });

    it('INVITATION_RECEIVED + INVITATION_ACCEPTED + INVITATION_DECLINED', async () => {
      const inviteeAccept = await createAccount({ tag: 'IA' });
      const inv1 = await invitationsService.createInvitation(branchHeadActive, {
        targetAccountCode: inviteeAccept.accountCode!,
        targetProfileId: unlinkedProfile3Id,
      });
      createdInvitationIds.push(inv1.data.id);

      const received1 = await prisma.notification.findMany({
        where: { refId: inv1.data.id, type: NOTIFICATION_TYPES.INVITATION_RECEIVED },
      });
      expect(received1).toHaveLength(2); // IN_APP + EMAIL
      expect(received1.every((n) => n.accountId === inviteeAccept.id && n.refType === NOTIFICATION_REF_TYPES.INVITATION)).toBe(true);

      await invitationsService.acceptInvitation(inviteeAccept, inv1.data.id);
      const accepted = await prisma.notification.findMany({
        where: { refId: inv1.data.id, type: NOTIFICATION_TYPES.INVITATION_ACCEPTED },
      });
      expect(accepted).toHaveLength(1); // IN_APP only
      expect(accepted[0].accountId).toBe(branchHeadActive.id);
      expect(accepted[0].channel).toBe(NotificationChannel.IN_APP);

      const inviteeDecline = await createAccount({ tag: 'ID' });
      const inv2 = await invitationsService.createInvitation(clanHead, {
        targetAccountCode: inviteeDecline.accountCode!,
        targetProfileId: unlinkedProfile4Id,
      });
      createdInvitationIds.push(inv2.data.id);

      await invitationsService.declineInvitation(inviteeDecline, inv2.data.id);
      const declined = await prisma.notification.findMany({
        where: { refId: inv2.data.id, type: NOTIFICATION_TYPES.INVITATION_DECLINED },
      });
      expect(declined).toHaveLength(1); // IN_APP only
      expect(declined[0].accountId).toBe(clanHead.id);
      expect(declined[0].channel).toBe(NotificationChannel.IN_APP);
      // Người ngoài phạm vi không nhận
      expect(
        await prisma.notification.count({
          where: { refId: inv2.data.id, accountId: branchHeadOther.id },
        }),
      ).toBe(0);
    });

    it('PROFILE_REQUEST_CREATED (gồm MARK_DECEASED) + ESCALATED + APPROVED + REJECTED', async () => {
      // 1. Tạo yêu cầu MARK_DECEASED -> Trưởng chi Active nhận, không gửi email
      const deathReq = await profileUpdateRequestService.createDeathRecordRequest(
        memberInActiveBranch,
        {
          profileId: profileForDeathRecordId,
          deathDate: '2025-04-01',
          deathCalendar: CalendarType.SOLAR,
          reason: 'Ghi nhận cụ đã mất',
        },
      );
      createdProfileReqIds.push(deathReq.id);

      const createdDeathNotifs = await prisma.notification.findMany({
        where: { refId: deathReq.id, type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED },
      });
      expect(createdDeathNotifs).toHaveLength(1);
      expect(createdDeathNotifs[0].accountId).toBe(branchHeadActive.id);
      expect(createdDeathNotifs[0].channel).toBe(NotificationChannel.IN_APP);
      expect(createdDeathNotifs[0].refType).toBe(NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST);

      // 2. Chuyển cấp -> Trưởng họ nhận PROFILE_REQUEST_ESCALATED
      await profileUpdateRequestService.escalateRequest(branchHeadActive, deathReq.id, {
        reason: 'Chuyển Trưởng họ xem xét',
      });
      const escalatedNotifs = await prisma.notification.findMany({
        where: { refId: deathReq.id, type: NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED },
      });
      expect(escalatedNotifs).toHaveLength(1);
      expect(escalatedNotifs[0].accountId).toBe(clanHead.id);
      expect(escalatedNotifs[0].channel).toBe(NotificationChannel.IN_APP);

      // 3. Phê duyệt -> người tạo nhận PROFILE_REQUEST_APPROVED (IN_APP only)
      await profileUpdateRequestService.approveRequest(clanHead, deathReq.id, {
        reason: 'Đã xác nhận',
      });
      const approvedNotifs = await prisma.notification.findMany({
        where: { refId: deathReq.id, type: NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED },
      });
      expect(approvedNotifs).toHaveLength(1);
      expect(approvedNotifs[0].accountId).toBe(memberInActiveBranch.id);
      expect(approvedNotifs[0].channel).toBe(NotificationChannel.IN_APP);

      // 4. Tạo yêu cầu sửa hồ sơ ở chi trống -> Trưởng họ nhận -> từ chối -> người tạo nhận PROFILE_REQUEST_REJECTED không lộ lý do
      const editReq = await profileUpdateRequestService.createRequest(memberInActiveBranch, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileInEmptyBranchId,
        proposed: { fullName: 'Hồ Sơ Đề Nghị Đổi Tên' },
        reason: 'Sửa chính tả tên',
      });
      createdProfileReqIds.push(editReq.id);

      const editCreatedNotifs = await prisma.notification.findMany({
        where: { refId: editReq.id, type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED },
      });
      expect(editCreatedNotifs).toHaveLength(1);
      expect(editCreatedNotifs[0].accountId).toBe(clanHead.id);

      const secretRejectReason = 'Không khớp sổ hộ khẩu tại 99 Nguyễn Huệ';
      await profileUpdateRequestService.rejectRequest(clanHead, editReq.id, {
        reason: secretRejectReason,
      });
      const editRejectedNotifs = await prisma.notification.findMany({
        where: { refId: editReq.id, type: NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED },
      });
      expect(editRejectedNotifs).toHaveLength(1);
      expect(editRejectedNotifs[0].accountId).toBe(memberInActiveBranch.id);
      expect(editRejectedNotifs[0].channel).toBe(NotificationChannel.IN_APP);
      expect(editRejectedNotifs[0].content).not.toContain(secretRejectReason);
      expect(editRejectedNotifs[0].content).not.toContain('99 Nguyễn Huệ');

      // Kiểm tra hồ sơ chi active + unlinkedProfile2 chưa dính thông báo ngoài phạm vi
      expect(
        await prisma.notification.count({
          where: {
            refId: { in: [deathReq.id, editReq.id] },
            accountId: { in: [branchHeadOther.id, branchHeadExpired.id] },
          },
        }),
      ).toBe(0);
      expect(profileInActiveBranchId).toBeDefined();
      expect(unlinkedProfile2Id).toBeDefined();
    });
  });
});
