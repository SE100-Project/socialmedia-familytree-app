import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ConflictException } from '@nestjs/common';
import {
  JoinRequestKind,
  Prisma,
  ProfileRequestType,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { PrismaModule } from './prisma.module';
import { PrismaService } from './prisma.service';
import { withAppendOnlyPurge } from './testing/append-only-purge';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AuthUser } from '../auth/auth.guard';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { JoinService } from '../join/join.service';
import { TreeModule } from '../tree/tree.module';

/**
 * Kiểm thử ràng buộc toàn vẹn ở tầng DB (migration 20261221000000_integrity_constraints
 * và xác nhận index JoinRequest_one_pending_per_requester ở migration 20261214000000).
 * Chạy trên DB thật đã migrate + seed (giống các spec tích hợp khác).
 */
describe('Ràng buộc toàn vẹn CSDL (migration 20261221000000_integrity_constraints)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let joinService: JoinService;

  const runTag = Date.now().toString().slice(-6);
  const accountIds: string[] = [];
  const clanIds: string[] = [];
  const branchIds: string[] = [];
  const joinRequestIds: string[] = [];
  const profileUpdateRequestIds: string[] = [];
  const approvalDecisionIds: string[] = [];
  const auditLogIds: string[] = [];

  const isUniqueViolation = (err: unknown) =>
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

  const createAccount = async (seq: string) => {
    const acc = await prisma.account.create({
      data: {
        phone: `091${runTag}${seq}`,
        accountCode: `ITG${runTag}${seq}`,
        passwordHash: 'hash-demo',
        status: 'ACTIVE',
      },
    });
    accountIds.push(acc.id);
    return acc;
  };

  const createIsolatedClan = async (seq: string) => {
    const clan = await prisma.clan.create({
      data: {
        clanCode: `CLAN-ITG-${runTag}-${seq}`,
        name: `Dòng họ test toàn vẹn ${runTag}-${seq}`,
      },
    });
    clanIds.push(clan.id);
    return clan;
  };

  const createIsolatedBranch = async (clanId: string, name: string) => {
    const branch = await prisma.branch.create({
      data: { clanId, name },
    });
    branchIds.push(branch.id);
    return branch;
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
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
        AuthModule,
        GenealogyModule,
        TreeModule,
      ],
      providers: [JoinService],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    joinService = moduleRef.get(JoinService);
  });

  afterAll(async () => {
    // Dọn dẹp bảng chỉ-thêm trước khi xóa các bảng cha tham chiếu
    await withAppendOnlyPurge(prisma, async (tx) => {
      if (approvalDecisionIds.length > 0 || joinRequestIds.length > 0) {
        await tx.approvalDecision.deleteMany({
          where: {
            OR: [
              ...(approvalDecisionIds.length > 0 ? [{ id: { in: approvalDecisionIds } }] : []),
              ...(joinRequestIds.length > 0 ? [{ joinRequestId: { in: joinRequestIds } }] : []),
            ],
          },
        });
      }
      if (auditLogIds.length > 0) {
        await tx.auditLog.deleteMany({ where: { id: { in: auditLogIds } } });
      }
    });

    if (profileUpdateRequestIds.length > 0) {
      await prisma.profileUpdateRequest.deleteMany({
        where: { id: { in: profileUpdateRequestIds } },
      });
    }
    if (joinRequestIds.length > 0 || accountIds.length > 0) {
      await prisma.joinRequest.deleteMany({
        where: {
          OR: [
            ...(joinRequestIds.length > 0 ? [{ id: { in: joinRequestIds } }] : []),
            ...(accountIds.length > 0 ? [{ requesterId: { in: accountIds } }] : []),
          ],
        },
      });
    }
    if (accountIds.length > 0 || clanIds.length > 0) {
      await prisma.roleAssignment.deleteMany({
        where: {
          OR: [
            ...(accountIds.length > 0 ? [{ accountId: { in: accountIds } }] : []),
            ...(clanIds.length > 0 ? [{ clanId: { in: clanIds } }] : []),
          ],
        },
      });
    }
    if (branchIds.length > 0) {
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
    if (clanIds.length > 0) {
      await prisma.clan.deleteMany({ where: { id: { in: clanIds } } });
    }
    if (accountIds.length > 0) {
      await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
    }
    await moduleRef.close();
  });

  it('chặn 2 Trưởng họ hiệu lực cùng dòng họ; kết thúc vai trò cũ rồi tạo mới thì được (uq_role_clan_head_active)', async () => {
    const clan = await createIsolatedClan('01');
    const acc1 = await createAccount('01');
    const acc2 = await createAccount('02');

    const firstRole = await prisma.roleAssignment.create({
      data: { accountId: acc1.id, type: RoleType.CLAN_HEAD, clanId: clan.id },
    });

    // Trưởng họ thứ hai cùng clan khi vai trò đầu còn hiệu lực (validTo = null) -> bị chặn
    const err = await prisma.roleAssignment
      .create({ data: { accountId: acc2.id, type: RoleType.CLAN_HEAD, clanId: clan.id } })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);

    // Kết thúc vai trò cũ rồi tạo vai trò mới -> thành công
    await prisma.roleAssignment.update({
      where: { id: firstRole.id },
      data: { validTo: new Date() },
    });
    const newRole = await prisma.roleAssignment.create({
      data: { accountId: acc2.id, type: RoleType.CLAN_HEAD, clanId: clan.id },
    });
    expect(newRole.id).toBeDefined();
    expect(newRole.validTo).toBeNull();
  });

  it('chặn 2 Trưởng chi hiệu lực cùng chi; kết thúc vai trò cũ rồi tạo mới thì được (uq_role_branch_head_active)', async () => {
    const clan = await createIsolatedClan('02');
    const branch = await createIsolatedBranch(clan.id, 'Chi Kiểm Thử Toàn Vẹn');
    const acc1 = await createAccount('03');
    const acc2 = await createAccount('04');

    const firstRole = await prisma.roleAssignment.create({
      data: {
        accountId: acc1.id,
        type: RoleType.BRANCH_HEAD,
        clanId: clan.id,
        branchId: branch.id,
      },
    });

    // Trưởng chi thứ hai cùng chi khi vai trò đầu còn hiệu lực -> bị chặn
    const err = await prisma.roleAssignment
      .create({
        data: {
          accountId: acc2.id,
          type: RoleType.BRANCH_HEAD,
          clanId: clan.id,
          branchId: branch.id,
        },
      })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);

    // Kết thúc vai trò cũ rồi tạo vai trò mới -> thành công
    await prisma.roleAssignment.update({
      where: { id: firstRole.id },
      data: { validTo: new Date() },
    });
    const newRole = await prisma.roleAssignment.create({
      data: {
        accountId: acc2.id,
        type: RoleType.BRANCH_HEAD,
        clanId: clan.id,
        branchId: branch.id,
      },
    });
    expect(newRole.id).toBeDefined();
    expect(newRole.validTo).toBeNull();
  });

  it('JoinRequest: cho phép PENDING->APPROVED/REJECTED/CANCELLED; chặn APPROVED->PENDING và REJECTED->APPROVED', async () => {
    const accApprove = await createAccount('05');
    const accReject = await createAccount('06');
    const accCancel = await createAccount('07');

    const reqApprove = await prisma.joinRequest.create({
      data: {
        requesterId: accApprove.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
      },
    });
    const reqReject = await prisma.joinRequest.create({
      data: {
        requesterId: accReject.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
      },
    });
    const reqCancel = await prisma.joinRequest.create({
      data: {
        requesterId: accCancel.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
      },
    });
    joinRequestIds.push(reqApprove.id, reqReject.id, reqCancel.id);

    // Các chuyển đổi hợp lệ từ PENDING
    await prisma.joinRequest.update({
      where: { id: reqApprove.id },
      data: { status: RequestStatus.APPROVED },
    });
    await prisma.joinRequest.update({
      where: { id: reqReject.id },
      data: { status: RequestStatus.REJECTED },
    });
    await prisma.joinRequest.update({
      where: { id: reqCancel.id },
      data: { status: RequestStatus.CANCELLED },
    });

    // Cập nhật cột khác (không đổi status) vẫn được phép
    await prisma.joinRequest.update({
      where: { id: reqApprove.id },
      data: { declaredRelation: 'Con cháu đời 5' },
    });

    // Các chuyển đổi ngược / giữa trạng thái kết thúc -> bị chặn
    await expect(
      prisma.joinRequest.update({
        where: { id: reqApprove.id },
        data: { status: RequestStatus.PENDING },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);

    await expect(
      prisma.joinRequest.update({
        where: { id: reqReject.id },
        data: { status: RequestStatus.APPROVED },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);

    await expect(
      prisma.joinRequest.update({
        where: { id: reqCancel.id },
        data: { status: RequestStatus.PENDING },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);
  });

  it('ProfileUpdateRequest: cho phép PENDING->APPROVED/REJECTED/CANCELLED; chặn APPROVED->PENDING và REJECTED->APPROVED', async () => {
    const clan = await createIsolatedClan('03');
    const acc = await createAccount('08');

    const createProfileReq = async () => {
      const req = await prisma.profileUpdateRequest.create({
        data: {
          clanId: clan.id,
          requesterId: acc.id,
          type: ProfileRequestType.EDIT_PROFILE,
          proposed: { fullName: 'Nguyễn Văn Kiểm Thử' },
          reason: 'Kiểm thử trigger chuyển trạng thái',
        },
      });
      profileUpdateRequestIds.push(req.id);
      return req;
    };

    const reqApprove = await createProfileReq();
    const reqReject = await createProfileReq();
    const reqCancel = await createProfileReq();

    // Các chuyển đổi hợp lệ từ PENDING
    await prisma.profileUpdateRequest.update({
      where: { id: reqApprove.id },
      data: { status: RequestStatus.APPROVED },
    });
    await prisma.profileUpdateRequest.update({
      where: { id: reqReject.id },
      data: { status: RequestStatus.REJECTED },
    });
    await prisma.profileUpdateRequest.update({
      where: { id: reqCancel.id },
      data: { status: RequestStatus.CANCELLED },
    });

    // Cập nhật cột khác (không đổi status) vẫn được phép
    await prisma.profileUpdateRequest.update({
      where: { id: reqApprove.id },
      data: { reason: 'Cập nhật ghi chú không đổi trạng thái' },
    });

    // Các chuyển đổi ngược / giữa trạng thái kết thúc -> bị chặn
    await expect(
      prisma.profileUpdateRequest.update({
        where: { id: reqApprove.id },
        data: { status: RequestStatus.PENDING },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);

    await expect(
      prisma.profileUpdateRequest.update({
        where: { id: reqReject.id },
        data: { status: RequestStatus.APPROVED },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);

    await expect(
      prisma.profileUpdateRequest.update({
        where: { id: reqCancel.id },
        data: { status: RequestStatus.APPROVED },
      }),
    ).rejects.toThrow(/Chuyen trang thai yeu cau khong hop le/);
  });

  it('AuditLog và ApprovalDecision chỉ-thêm: chặn UPDATE/DELETE; cho phép trong withAppendOnlyPurge và chặn lại sau transaction', async () => {
    const requester = await createAccount('09');
    const approver = await createAccount('10');

    const req1 = await prisma.joinRequest.create({
      data: {
        requesterId: requester.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        status: RequestStatus.APPROVED,
      },
    });
    const req2 = await prisma.joinRequest.create({
      data: {
        requesterId: requester.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-NGUYEN-DG',
        status: RequestStatus.REJECTED,
      },
    });
    joinRequestIds.push(req1.id, req2.id);

    const log1 = await prisma.auditLog.create({
      data: { entityType: 'INTEGRITY_TEST', entityId: `log1-${runTag}`, action: 'TEST' },
    });
    const log2 = await prisma.auditLog.create({
      data: { entityType: 'INTEGRITY_TEST', entityId: `log2-${runTag}`, action: 'TEST' },
    });
    auditLogIds.push(log1.id, log2.id);

    const dec1 = await prisma.approvalDecision.create({
      data: {
        joinRequestId: req1.id,
        approverId: approver.id,
        approved: true,
        reason: 'Chấp thuận test',
      },
    });
    const dec2 = await prisma.approvalDecision.create({
      data: {
        joinRequestId: req2.id,
        approverId: approver.id,
        approved: false,
        reason: 'Từ chối test',
      },
    });
    approvalDecisionIds.push(dec1.id, dec2.id);

    // 1. Ngoài transaction purge: UPDATE và DELETE đều bị chặn trên cả 2 bảng
    await expect(
      prisma.auditLog.update({ where: { id: log1.id }, data: { reason: 'cố sửa' } }),
    ).rejects.toThrow(/chi cho phep them moi/);
    await expect(prisma.auditLog.delete({ where: { id: log1.id } })).rejects.toThrow(
      /chi cho phep them moi/,
    );

    await expect(
      prisma.approvalDecision.update({ where: { id: dec1.id }, data: { reason: 'cố sửa' } }),
    ).rejects.toThrow(/chi cho phep them moi/);
    await expect(prisma.approvalDecision.delete({ where: { id: dec1.id } })).rejects.toThrow(
      /chi cho phep them moi/,
    );

    // 2. Trong withAppendOnlyPurge: cho phép sửa/xóa để dọn dữ liệu test/seed
    await withAppendOnlyPurge(prisma, async (tx) => {
      await tx.auditLog.update({ where: { id: log1.id }, data: { reason: 'purge-ok' } });
      await tx.auditLog.delete({ where: { id: log1.id } });
      await tx.approvalDecision.update({ where: { id: dec1.id }, data: { reason: 'purge-ok' } });
      await tx.approvalDecision.delete({ where: { id: dec1.id } });
    });

    expect(await prisma.auditLog.findUnique({ where: { id: log1.id } })).toBeNull();
    expect(await prisma.approvalDecision.findUnique({ where: { id: dec1.id } })).toBeNull();

    // 3. Sau khi transaction withAppendOnlyPurge kết thúc: lối thoát tự tắt (is_local = true),
    //    xóa lại bị chặn trên các bản ghi còn lại
    await expect(prisma.auditLog.delete({ where: { id: log2.id } })).rejects.toThrow(
      /chi cho phep them moi/,
    );
    await expect(prisma.approvalDecision.delete({ where: { id: dec2.id } })).rejects.toThrow(
      /chi cho phep them moi/,
    );
  });

  it('xác nhận index JoinRequest_one_pending_per_requester (migration 20261214) chặn yêu cầu PENDING thứ hai', async () => {
    const acc = await createAccount('11');
    const data = {
      requesterId: acc.id,
      kind: JoinRequestKind.BY_CLAN_CODE,
      referenceCode: 'CLAN-NGUYEN-DG',
      status: RequestStatus.PENDING,
    };

    const first = await prisma.joinRequest.create({ data });
    joinRequestIds.push(first.id);

    const err = await prisma.joinRequest.create({ data }).catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);

    // Kiểm tra thêm ở tầng JoinService khi gửi 2 yêu cầu đồng thời -> 1 thành công, 1 nhận 409
    const accConcurrent = await createAccount('12');
    const user: AuthUser = {
      id: accConcurrent.id,
      accountCode: accConcurrent.accountCode,
      phone: accConcurrent.phone,
      status: 'ACTIVE',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    const dto = {
      kind: JoinRequestKind.BY_CLAN_CODE,
      referenceCode: 'CLAN-NGUYEN-DG',
      declaredRelation: 'Cháu đời 5',
    };

    const results = await Promise.allSettled([
      joinService.createJoinRequest(user, dto),
      joinService.createJoinRequest(user, dto),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(
      await prisma.joinRequest.count({
        where: { requesterId: accConcurrent.id, status: RequestStatus.PENDING },
      }),
    ).toBe(1);
  });
});
