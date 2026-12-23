import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  JoinRequestKind,
  MemberStatus,
  Prisma,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PolicyService } from '../auth/policy.service';
import { AuthUser } from '../auth/auth.guard';
import { ProfileService } from '../genealogy/profile.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import {
  ApproveJoinRequestDto,
  CreateJoinRequestDto,
  ListJoinRequestsQueryDto,
  RejectJoinRequestDto,
} from './dto';

@Injectable()
export class JoinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly profileService: ProfileService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * UC-04 (B1-06): Gửi yêu cầu xin gia nhập gia phả.
   * - Hỗ trợ xin qua mã gia phả (BY_CLAN_CODE) hoặc qua mã tài khoản người thân (BY_ACCOUNT_CODE).
   * - Phân biệt thông báo lỗi mã gia phả và mã tài khoản người thân.
   * - Chặn yêu cầu trùng khi còn Chờ duyệt (PENDING) và chặn Kỹ thuật viên (NFR-01).
   * - Tự động định tuyến người duyệt: Chi chưa có Trưởng chi thì chuyển Trưởng họ (BR-02).
   */
  async createJoinRequest(requester: AuthUser, dto: CreateJoinRequestDto) {
    if (this.policy.isTechSupport(requester)) {
      throw new ForbiddenException(
        'Tài khoản kỹ thuật viên không được gửi yêu cầu gia nhập dòng họ',
      );
    }

    // FR-04 / FR-05: Bắt buộc khai báo quan hệ với người thân (BY_ACCOUNT_CODE) hoặc vai vế/vị trí đề nghị (BY_CLAN_CODE)
    const declaredRelation = dto.declaredRelation?.trim() ?? '';
    if (!declaredRelation) {
      throw new BadRequestException(
        dto.kind === JoinRequestKind.BY_ACCOUNT_CODE
          ? 'Vui lòng khai báo mối quan hệ với người thân (FR-04)'
          : 'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ (FR-05)',
      );
    }

    const refCode = dto.referenceCode.trim().toUpperCase();
    const explicitBranchIdInput = dto.branchId?.trim() || null;
    const explicitTargetProfileId = dto.targetProfileId?.trim() || null;

    let targetClanId: string;
    let explicitBranchId: string | null = null;
    let relativeBranchId: string | null = null;
    let defaultTargetProfileId: string | null = null;

    if (dto.kind === JoinRequestKind.BY_CLAN_CODE) {
      // 1. Phân biệt: Tìm theo mã gia phả
      const clan = await this.prisma.clan.findUnique({
        where: { clanCode: refCode },
        include: { branches: true },
      });
      if (!clan) {
        throw new BadRequestException('Mã gia phả không tồn tại');
      }
      targetClanId = clan.id;

      if (explicitBranchIdInput) {
        const branch = clan.branches.find((b) => b.id === explicitBranchIdInput);
        if (!branch) {
          throw new BadRequestException('Chi nhánh không thuộc dòng họ này');
        }
        explicitBranchId = branch.id;
      }
    } else if (dto.kind === JoinRequestKind.BY_ACCOUNT_CODE) {
      // 2. Phân biệt: Tìm theo mã tài khoản người thân
      const relativeAccount = await this.prisma.account.findUnique({
        where: { accountCode: refCode },
        include: {
          profile: { select: { id: true, clanId: true, branchId: true, fullName: true } },
          accountProfileLinks: {
            orderBy: { linkedAt: 'asc' },
            include: {
              clan: true,
              profile: { select: { id: true, branchId: true, fullName: true } },
            },
          },
        },
      });

      if (!relativeAccount) {
        throw new BadRequestException('Mã tài khoản người thân không tồn tại');
      }

      if (relativeAccount.id === requester.id) {
        throw new BadRequestException('Không thể tự nhập mã tài khoản của chính mình');
      }

      const primaryLink = relativeAccount.accountProfileLinks[0];
      const fallbackProfile = relativeAccount.profile;
      if (!primaryLink && !fallbackProfile) {
        throw new BadRequestException('Tài khoản người thân chưa liên kết với hồ sơ gia phả nào');
      }

      targetClanId = primaryLink?.clanId ?? fallbackProfile!.clanId;
      relativeBranchId = primaryLink?.profile.branchId ?? fallbackProfile?.branchId ?? null;
      defaultTargetProfileId = primaryLink?.profileId ?? fallbackProfile!.id;

      // Xác thực dto.branchId (nếu người gửi chỉ định) phải thuộc đúng dòng họ của người thân
      if (explicitBranchIdInput) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: explicitBranchIdInput },
          select: { id: true, clanId: true },
        });
        if (!branch || branch.clanId !== targetClanId) {
          throw new BadRequestException('Chi nhánh không thuộc dòng họ này');
        }
        explicitBranchId = branch.id;
      }
    } else {
      throw new BadRequestException('Hình thức xin gia nhập không hợp lệ');
    }

    // Xác thực targetProfileId nếu người gửi truyền tường minh
    let refProfile: {
      id: string;
      clanId: string;
      branchId: string | null;
      status: MemberStatus;
    } | null = null;

    if (explicitTargetProfileId) {
      refProfile = await this.prisma.memberProfile.findUnique({
        where: { id: explicitTargetProfileId },
        select: { id: true, clanId: true, branchId: true, status: true },
      });
      if (!refProfile) {
        throw new NotFoundException('Hồ sơ phả hệ tham chiếu không tồn tại');
      }
      if (refProfile.clanId !== targetClanId) {
        throw new BadRequestException('Hồ sơ phả hệ tham chiếu không thuộc dòng họ này');
      }
      if (refProfile.status === MemberStatus.REMOVED) {
        throw new BadRequestException('Hồ sơ phả hệ tham chiếu đã bị xóa mềm');
      }
      if (explicitBranchId && refProfile.branchId !== explicitBranchId) {
        throw new BadRequestException('Hồ sơ phả hệ tham chiếu không thuộc chi nhánh đã chọn');
      }
    }

    // Xác định nhất quán targetBranchId & targetProfileId dùng chung cho lưu, liệt kê, từ chối và duyệt (FR-06, BR-02)
    const targetProfileId = refProfile?.id ?? defaultTargetProfileId;
    let targetBranchId: string | null;

    if (dto.kind === JoinRequestKind.BY_CLAN_CODE) {
      targetBranchId = explicitBranchId ?? refProfile?.branchId ?? null;
    } else {
      // BY_ACCOUNT_CODE: nếu branchId hoặc targetProfileId có chi khác chi của người thân
      // => yêu cầu liên chi theo BR-02, định tuyến lên Trưởng họ (targetBranchId = null).
      const requestedBranchId =
        explicitBranchId ?? (refProfile ? refProfile.branchId : relativeBranchId);
      const hasExplicitDestination = explicitBranchId !== null || refProfile !== null;
      if (hasExplicitDestination && requestedBranchId !== relativeBranchId) {
        targetBranchId = null;
      } else {
        targetBranchId = relativeBranchId;
      }
    }

    // 3. Kiểm tra xem người yêu cầu đã liên kết với dòng họ mục tiêu này chưa (BR-05 & ADR-0002)
    const [existingLink, existingOwnedProfile] = await Promise.all([
      this.prisma.accountProfileLink.findUnique({
        where: {
          accountId_clanId: {
            accountId: requester.id,
            clanId: targetClanId,
          },
        },
      }),
      this.prisma.memberProfile.findUnique({
        where: { accountId: requester.id },
        select: { id: true, clanId: true },
      }),
    ]);
    if (existingLink || existingOwnedProfile) {
      throw new BadRequestException('Bạn đã liên kết với một hồ sơ trong dòng họ này rồi');
    }

    // 4. Chặn yêu cầu trùng khi còn Chờ duyệt (PENDING)
    const pendingRequest = await this.prisma.joinRequest.findFirst({
      where: {
        requesterId: requester.id,
        status: RequestStatus.PENDING,
      },
    });
    if (pendingRequest) {
      throw new ConflictException(
        'Bạn đã có một yêu cầu gia nhập đang chờ duyệt. Vui lòng đợi người quản lý xử lý hoặc hủy yêu cầu trước.',
      );
    }

    // 5. Định tuyến người duyệt (BR-02):
    // Nếu có chi -> kiểm tra xem chi đó đã có Trưởng chi (BRANCH_HEAD) chưa.
    // Nếu chi chưa có Trưởng chi (hoặc không chỉ định chi) -> định tuyến cho Trưởng họ (CLAN_HEAD).
    const routedToRole = await this.resolveRoutedRole(targetClanId, targetBranchId);

    // 6. Tạo bản ghi JoinRequest + thông báo trong cùng transaction (NFR-07 / FR-48)
    // Partial unique index JoinRequest_one_pending_per_requester đảm bảo chống race condition tạo trùng PENDING.
    let joinRequest;
    try {
      joinRequest = await this.prisma.$transaction(async (tx) => {
        const created = await tx.joinRequest.create({
          data: {
            requesterId: requester.id,
            kind: dto.kind,
            referenceCode: refCode,
            declaredRelation,
            targetClanId,
            targetBranchId,
            targetProfileId,
            status: RequestStatus.PENDING,
          },
          include: {
            requester: {
              select: { id: true, accountCode: true, displayName: true, phone: true, email: true },
            },
          },
        });

        const approverIds = await this.notifications.resolveApproverIds(tx, {
          clanId: targetClanId,
          branchId: targetBranchId,
          excludeAccountId: requester.id,
          requestType: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED,
          requestId: created.id,
        });

        await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_CREATED,
          recipientIds: approverIds,
          content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_CREATED, created.id),
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId: created.id,
          dedupeScope: created.id,
          email: false,
        });

        return created;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          'Bạn đã có một yêu cầu gia nhập đang chờ duyệt. Vui lòng đợi người quản lý xử lý hoặc hủy yêu cầu trước.',
        );
      }
      throw err;
    }

    return {
      message: 'Gửi yêu cầu xin gia nhập thành công. Yêu cầu đang chờ duyệt.',
      data: joinRequest,
      routing: {
        clanId: targetClanId,
        branchId: targetBranchId,
        routedToRole,
      },
    };
  }

  /**
   * UC-04 / FR-52 (B1-06): Người đăng ký xem danh sách yêu cầu gia nhập của chính mình
   * (phục vụ trang trạng thái yêu cầu, lý do từ chối và nút hủy khi tải lại trang).
   */
  async listMyJoinRequests(requester: AuthUser) {
    const requests = await this.prisma.joinRequest.findMany({
      where: { requesterId: requester.id },
      include: { decision: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    const scopes = await Promise.all(
      requests.map((item) =>
        item.targetClanId
          ? Promise.resolve({ clanId: item.targetClanId, branchId: item.targetBranchId ?? null })
          : this.resolveTargetClanAndBranch(item),
      ),
    );
    const activeBranchHeads = await this.getActiveBranchHeadSet(scopes);

    return requests.map((item, idx) => {
      const scope = scopes[idx];
      const routedToRole =
        scope?.branchId && activeBranchHeads.has(`${scope.clanId}:${scope.branchId}`)
          ? RoleType.BRANCH_HEAD
          : RoleType.CLAN_HEAD;

      return {
        ...item,
        routing: scope
          ? {
              clanId: scope.clanId,
              branchId: scope.branchId,
              routedToRole,
            }
          : null,
      };
    });
  }

  /**
   * FR-52: Người gửi hủy yêu cầu gia nhập khi còn ở trạng thái PENDING.
   */
  async cancelJoinRequest(requester: AuthUser, requestId: string) {
    const req = await this.prisma.joinRequest.findUnique({
      where: { id: requestId },
    });
    if (!req) {
      throw new NotFoundException('Yêu cầu gia nhập không tồn tại');
    }

    if (req.requesterId !== requester.id) {
      throw new ForbiddenException('Bạn không có quyền hủy yêu cầu của người khác');
    }

    if (req.status !== RequestStatus.PENDING) {
      throw new BadRequestException('Không thể hủy yêu cầu đã được xử lý hoặc đã bị hủy trước đó');
    }

    // Cập nhật trạng thái CANCELLED có điều kiện (chống xung đột đồng thời với approve/reject)
    const updated = await this.prisma.joinRequest.updateMany({
      where: {
        id: requestId,
        status: RequestStatus.PENDING,
      },
      data: {
        status: RequestStatus.CANCELLED,
      },
    });

    if (updated.count === 0) {
      throw new ConflictException('Yêu cầu không còn ở trạng thái chờ duyệt');
    }

    await this.audit.log({
      actorId: requester.id,
      action: 'CANCEL_JOIN_REQUEST',
      entityType: 'JOIN_REQUEST',
      entityId: requestId,
      before: { status: req.status },
      after: { status: RequestStatus.CANCELLED },
    });

    return {
      success: true,
      message: 'Đã hủy yêu cầu xin gia nhập thành công',
    };
  }

  /**
   * UC-05 (B1-07): Lấy danh sách hàng đợi yêu cầu gia nhập theo phạm vi quyền hạn.
   * - Trưởng họ xem toàn họ.
   * - Trưởng chi xem chi mình phụ trách.
   * - Khách, thành viên thường hoặc Kỹ thuật viên bị từ chối 403.
   */
  async listJoinRequests(user: AuthUser, query: ListJoinRequestsQueryDto) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền xem hàng đợi yêu cầu gia nhập');
    }

    const managedClanIds = user.roles
      .filter((r) => r.type === RoleType.CLAN_HEAD)
      .map((r) => r.clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId as string);

    const isHead = managedClanIds.length > 0;
    const isBranch = managedBranchIds.length > 0;

    if (!isHead && !isBranch) {
      throw new ForbiddenException('Bạn không có quyền xem danh sách yêu cầu gia nhập');
    }

    const scopeConditions: Prisma.JoinRequestWhereInput[] = [];
    if (isHead) {
      scopeConditions.push({ targetClanId: { in: managedClanIds } });
    }
    if (isBranch) {
      scopeConditions.push({ targetBranchId: { in: managedBranchIds } });
    }

    const andConditions: Prisma.JoinRequestWhereInput[] = [
      { targetClanId: { not: null } },
      scopeConditions.length === 1 ? scopeConditions[0] : { OR: scopeConditions },
    ];
    if (query.status) {
      andConditions.push({ status: query.status });
    }
    if (query.clanId) {
      andConditions.push({ targetClanId: query.clanId });
    }
    if (query.branchId) {
      andConditions.push({ targetBranchId: query.branchId });
    }

    const limit = query.limit ?? 20;
    const rows = await this.prisma.joinRequest.findMany({
      where: { AND: andConditions },
      include: {
        requester: {
          select: {
            id: true,
            accountCode: true,
            displayName: true,
            phone: true,
            email: true,
            status: true,
            createdAt: true,
            // Thông tin tự khai để người duyệt đối chiếu / điền sẵn hồ sơ mới
            gender: true,
            birthDate: true,
          },
        },
        decision: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const scopes = pageRows.map((item) => ({
      clanId: item.targetClanId as string,
      branchId: item.targetBranchId ?? null,
    }));
    const activeBranchHeads = await this.getActiveBranchHeadSet(scopes);

    const items = pageRows.map((item, idx) => {
      const scope = scopes[idx];
      const routedToRole =
        scope.branchId && activeBranchHeads.has(`${scope.clanId}:${scope.branchId}`)
          ? RoleType.BRANCH_HEAD
          : RoleType.CLAN_HEAD;

      return {
        ...item,
        targetScope: {
          ...scope,
          routedToRole,
        },
      };
    });

    return { items, nextCursor };
  }

  /**
   * UC-05 (B1-07): Từ chối yêu cầu gia nhập (bắt buộc có lý do).
   * - Người duyệt khác người tạo (BR-12).
   * - Cập nhật có điều kiện `status = PENDING` trong transaction (chống race condition).
   */
  async rejectJoinRequest(approver: AuthUser, requestId: string, dto: RejectJoinRequestDto) {
    if (this.policy.isTechSupport(approver)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền xử lý yêu cầu gia nhập');
    }

    if (!dto.reason || !dto.reason.trim()) {
      throw new BadRequestException('Vui lòng nhập lý do từ chối (bắt buộc theo BR-12 / UC-05)');
    }

    const req = await this.prisma.joinRequest.findUnique({
      where: { id: requestId },
    });
    if (!req) {
      throw new NotFoundException('Yêu cầu gia nhập không tồn tại');
    }

    // BR-12: Người duyệt phải khác người tạo yêu cầu
    if (req.requesterId === approver.id) {
      throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
    }

    // Kiểm tra quyền của người duyệt trong phạm vi dòng họ / chi
    const scope = await this.resolveTargetClanAndBranch(req);
    if (!scope) {
      throw new BadRequestException('Không tìm thấy phạm vi dòng họ tương ứng');
    }
    this.assertRejectPermission(approver, scope);

    const trimmedReason = dto.reason.trim();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.joinRequest.updateMany({
        where: {
          id: requestId,
          status: RequestStatus.PENDING,
        },
        data: {
          status: RequestStatus.REJECTED,
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      const decision = await tx.approvalDecision.create({
        data: {
          joinRequestId: requestId,
          approverId: approver.id,
          approved: false,
          reason: trimmedReason,
        },
      });

      await this.audit.log({
        tx,
        actorId: approver.id,
        action: 'REJECT_JOIN_REQUEST',
        entityType: 'JOIN_REQUEST',
        entityId: requestId,
        reason: trimmedReason,
        before: { status: RequestStatus.PENDING },
        after: { status: RequestStatus.REJECTED, reason: trimmedReason },
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED,
        recipientIds: [req.requesterId],
        content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED, requestId),
        refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
        refId: requestId,
        dedupeScope: requestId,
        email: true,
      });

      return {
        success: true,
        message: 'Đã từ chối yêu cầu gia nhập',
        decision,
      };
    });
  }

  /**
   * UC-05 (B1-07, B1-08): Phê duyệt yêu cầu gia nhập và liên kết hồ sơ phả hệ.
   * - Chọn hồ sơ có sẵn chưa có chủ hoặc tạo hồ sơ mới qua `ProfileService.createUnlinkedProfile()` (B2-05).
   * - Kiểm tra quyền theo phạm vi chi trên cả yêu cầu lẫn hồ sơ đích (NFR-01).
   * - Kiểm tra xung đột liên kết (BR-05) và cập nhật có điều kiện PENDING trong 1 transaction (NFR-07).
   * - Cập nhật MemberProfile.accountId và tạo AccountProfileLink (ADR-0002).
   * - Ghi vết kiểm toán (AuditService - FR-46).
   */
  async approveJoinRequest(approver: AuthUser, requestId: string, dto: ApproveJoinRequestDto) {
    if (this.policy.isTechSupport(approver)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền phê duyệt yêu cầu gia nhập');
    }

    const req = await this.prisma.joinRequest.findUnique({
      where: { id: requestId },
      include: { requester: true },
    });
    if (!req) {
      throw new NotFoundException('Yêu cầu gia nhập không tồn tại');
    }

    // BR-12: Người duyệt phải khác người tạo yêu cầu
    if (req.requesterId === approver.id) {
      throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
    }

    // Không phê duyệt liên kết hồ sơ cho tài khoản đang bị khóa (NFR-02 / BR-06)
    if (req.requester.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException(
        'Tài khoản người gửi yêu cầu hiện đang bị khóa, không thể phê duyệt liên kết',
      );
    }

    // Xác định dòng họ và chi mục tiêu của yêu cầu
    const scope = await this.resolveTargetClanAndBranch(req);
    if (!scope) {
      throw new BadRequestException('Không thể xác định dòng họ cho yêu cầu này');
    }
    const clanId = scope.clanId;

    // Kiểm tra thẩm quyền sơ bộ trước khi truy vấn hồ sơ đích để tránh lộ thông tin ngoài phạm vi (NFR-01)
    const isClanHead = this.policy.isClanHead(approver, clanId);
    const isBranchHeadForScope =
      Boolean(scope.branchId) && this.policy.isBranchHead(approver, scope.branchId!);
    if (!isClanHead && !isBranchHeadForScope) {
      throw new ForbiddenException(
        scope.branchId
          ? 'Bạn không có quyền duyệt yêu cầu thuộc chi nhánh khác'
          : 'Yêu cầu thuộc phạm vi toàn họ hoặc liên chi, chỉ Trưởng họ mới có quyền duyệt',
      );
    }

    // Xác thực lựa chọn liên kết hồ sơ: bắt buộc có đúng một lựa chọn hợp lệ (không đoán tên/giới tính mặc định)
    const explicitProfileId = dto.profileId?.trim() || null;
    const hasProfileId = Boolean(explicitProfileId);
    const hasNewProfileData = Boolean(dto.newProfileData);

    if (hasProfileId && hasNewProfileData) {
      throw new BadRequestException(
        'Chỉ được chọn một phương án duyệt: liên kết hồ sơ có sẵn (profileId) hoặc tạo hồ sơ mới (newProfileData)',
      );
    }

    let validatedNewProfile: {
      fullName: string;
      gender: Gender;
      birthDate: string | null;
      generation: number | null;
      branchId: string | null;
    } | null = null;
    let chosenProfileId: string | null = null;
    let targetBranchId: string | null = scope.branchId;

    if (hasNewProfileData) {
      const trimmedFullName = dto.newProfileData?.fullName?.trim();
      const gender = dto.newProfileData?.gender;
      const validGenders = Object.values(Gender);
      if (!trimmedFullName || !gender || !validGenders.includes(gender)) {
        throw new BadRequestException(
          'Khi tạo hồ sơ mới, bắt buộc cung cấp đầy đủ họ tên (fullName) và giới tính hợp lệ (gender)',
        );
      }

      targetBranchId = dto.newProfileData?.branchId?.trim() || scope.branchId;
      validatedNewProfile = {
        fullName: trimmedFullName,
        gender,
        birthDate: dto.newProfileData?.birthDate ?? null,
        generation: dto.newProfileData?.generation ?? null,
        branchId: targetBranchId,
      };
    } else {
      chosenProfileId = explicitProfileId ?? req.targetProfileId ?? null;
      if (!chosenProfileId) {
        throw new BadRequestException(
          'Vui lòng chọn hồ sơ sẵn có chưa có chủ (profileId) hoặc cung cấp đầy đủ thông tin hồ sơ mới (newProfileData)',
        );
      }

      const existingProfile = await this.prisma.memberProfile.findUnique({
        where: { id: chosenProfileId },
        include: { accountProfileLink: true },
      });
      if (!existingProfile) {
        throw new NotFoundException('Hồ sơ phả hệ được chọn không tồn tại');
      }
      if (existingProfile.clanId !== clanId) {
        throw new BadRequestException('Hồ sơ phả hệ không thuộc dòng họ này');
      }

      if (existingProfile.accountId || existingProfile.accountProfileLink) {
        if (hasProfileId) {
          throw new ConflictException('Hồ sơ phả hệ này đã được liên kết với một tài khoản khác');
        }
        throw new BadRequestException(
          'Hồ sơ tham chiếu đã có chủ sở hữu. Vui lòng chọn hồ sơ chưa có chủ (profileId) hoặc cung cấp đầy đủ thông tin hồ sơ mới (newProfileData)',
        );
      }

      if (existingProfile.status !== MemberStatus.ALIVE) {
        throw new BadRequestException(
          'Chỉ có thể liên kết tài khoản với hồ sơ đang ở trạng thái Còn sống',
        );
      }

      targetBranchId = existingProfile.branchId;
    }

    // NFR-01: Kiểm tra thẩm quyền duyệt trên cả phạm vi yêu cầu lẫn chi nhánh của hồ sơ đích
    this.assertApprovePermission(approver, scope, targetBranchId);

    // Thực hiện toàn vẹn trong một Database Transaction duy nhất (NFR-07)
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 0. Khóa hàng theo thứ tự cố định Account -> MemberProfile (đồng nhất với UC-06 acceptInvitation/createInvitation)
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Account" WHERE "id" = ${req.requesterId} FOR UPDATE`,
        );
        if (chosenProfileId) {
          await tx.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`SELECT "id" FROM "MemberProfile" WHERE "id" = ${chosenProfileId} FOR UPDATE`,
          );
        }

        // 1. Cập nhật có điều kiện chỉ khi yêu cầu còn PENDING (chống race condition với cancel/approve đồng thời)
        const updated = await tx.joinRequest.updateMany({
          where: {
            id: requestId,
            status: RequestStatus.PENDING,
          },
          data: {
            status: RequestStatus.APPROVED,
          },
        });

        if (updated.count === 0) {
          throw new ConflictException(
            'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
          );
        }

        // 2. Kiểm tra lại BR-05 bên trong transaction
        const [existingAccountLink, existingOwnedProfile] = await Promise.all([
          tx.accountProfileLink.findUnique({
            where: {
              accountId_clanId: {
                accountId: req.requesterId,
                clanId,
              },
            },
          }),
          tx.memberProfile.findUnique({
            where: { accountId: req.requesterId },
            select: { id: true },
          }),
        ]);
        if (existingAccountLink || existingOwnedProfile) {
          throw new ConflictException('Tài khoản này đã liên kết với một hồ sơ khác trong dòng họ');
        }

        // 3. Chọn hồ sơ sẵn có chưa có chủ hoặc gọi ProfileService.createUnlinkedProfile() với dữ liệu đầy đủ (B1-08 + B2-05)
        let finalProfileId = chosenProfileId;
        let createdNewProfile = false;

        if (!finalProfileId) {
          if (!validatedNewProfile) {
            throw new BadRequestException(
              'Thiếu thông tin hồ sơ để liên kết khi phê duyệt yêu cầu gia nhập',
            );
          }

          const newProf = await this.profileService.createUnlinkedProfile(
            {
              clanId,
              branchId: validatedNewProfile.branchId,
              fullName: validatedNewProfile.fullName,
              gender: validatedNewProfile.gender,
              birthDate: validatedNewProfile.birthDate,
              generation: validatedNewProfile.generation,
              status: MemberStatus.ALIVE,
            },
            tx,
          );
          finalProfileId = newProf.id;
          createdNewProfile = true;
        }

        // 4. Liên kết nguyên tử MemberProfile.accountId (chỉ khi hồ sơ chưa có chủ, ALIVE và vẫn ở đúng chi
        //    đã dùng để kiểm tra quyền ngoài transaction — NFR-01)
        const linked = await tx.memberProfile.updateMany({
          where: {
            id: finalProfileId,
            clanId,
            branchId: targetBranchId,
            accountId: null,
            status: MemberStatus.ALIVE,
          },
          data: { accountId: req.requesterId },
        });
        if (linked.count === 0) {
          const current = await tx.memberProfile.findUnique({
            where: { id: finalProfileId },
            select: { branchId: true },
          });
          if (current && current.branchId !== targetBranchId) {
            throw new ConflictException(
              'Hồ sơ phả hệ đã được chuyển sang chi khác trong lúc duyệt, vui lòng tải lại và thử lại',
            );
          }
          throw new ConflictException(
            'Hồ sơ phả hệ này đã được liên kết với một tài khoản khác hoặc không còn hợp lệ',
          );
        }

        // 5. Tạo bản ghi AccountProfileLink (CSDL v1.2 §3.5 & ADR-0002)
        await tx.accountProfileLink.create({
          data: {
            accountId: req.requesterId,
            clanId,
            profileId: finalProfileId,
          },
        });

        // 5b. Đồng bộ UC-05 <-> UC-06: tự động hủy các lời mời PENDING của tài khoản vừa liên kết hoặc hồ sơ vừa có chủ
        await tx.invitation.updateMany({
          where: {
            status: RequestStatus.PENDING,
            OR: [{ targetId: req.requesterId }, { targetProfileId: finalProfileId }],
          },
          data: { status: RequestStatus.CANCELLED },
        });

        // 6. Cập nhật targetProfileId & targetBranchId vào joinRequest để lưu vết
        await tx.joinRequest.update({
          where: { id: requestId },
          data: { targetProfileId: finalProfileId, targetBranchId },
        });

        // 7. Tạo Quyết định duyệt (ApprovalDecision - CSDL v1.2 §3.9)
        const approvalReason = dto.reason?.trim() || 'Chấp thuận gia nhập dòng họ';
        const decision = await tx.approvalDecision.create({
          data: {
            joinRequestId: requestId,
            approverId: approver.id,
            approved: true,
            reason: approvalReason,
          },
        });

        // 8. Ghi nhật ký kiểm toán (Audit Trail - FR-46 / B1-02)
        await this.audit.log({
          tx,
          actorId: approver.id,
          action: 'APPROVE_JOIN_REQUEST',
          entityType: 'JOIN_REQUEST',
          entityId: requestId,
          reason: approvalReason,
          before: { status: RequestStatus.PENDING },
          after: {
            status: RequestStatus.APPROVED,
            requesterId: req.requesterId,
            clanId,
            branchId: targetBranchId,
            profileId: finalProfileId,
            createdNewProfile,
          },
        });

        await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [req.requesterId],
          content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED, requestId),
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId: requestId,
          dedupeScope: requestId,
          email: true,
        });

        return {
          success: true,
          message: 'Đã duyệt yêu cầu gia nhập và hoàn tất liên kết hồ sơ phả hệ',
          profileId: finalProfileId,
          clanId,
          decision,
        };
      });
    } catch (err) {
      if (
        (err instanceof Prisma.PrismaClientKnownRequestError &&
          (err.code === 'P2002' ||
            err.code === 'P2034' ||
            (err.meta as { code?: unknown } | undefined)?.code === '40P01')) ||
        (err instanceof Error && /deadlock detected|40P01/i.test(err.message))
      ) {
        throw new ConflictException(
          'Xung đột liên kết hồ sơ: tài khoản hoặc hồ sơ phả hệ đã được liên kết đồng thời',
        );
      }
      throw err;
    }
  }

  // ───────── HELPER METHODS ─────────

  private async getActiveBranchHeadSet(
    scopes: Array<{ clanId: string; branchId: string | null } | null>,
  ): Promise<Set<string>> {
    const branchIds = Array.from(
      new Set(
        scopes
          .map((s) => s?.branchId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    if (branchIds.length === 0) {
      return new Set<string>();
    }

    const activeBranchHeads = await this.prisma.roleAssignment.findMany({
      where: {
        branchId: { in: branchIds },
        type: RoleType.BRANCH_HEAD,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      select: { clanId: true, branchId: true },
    });

    return new Set(
      activeBranchHeads
        .filter((r) => Boolean(r.branchId))
        .map((r) => `${r.clanId}:${r.branchId}`),
    );
  }

  private async resolveRoutedRole(clanId: string, branchId: string | null): Promise<RoleType> {
    if (!branchId) {
      return RoleType.CLAN_HEAD;
    }

    const activeBranchHead = await this.prisma.roleAssignment.findFirst({
      where: {
        clanId,
        branchId,
        type: RoleType.BRANCH_HEAD,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
    });
    return activeBranchHead ? RoleType.BRANCH_HEAD : RoleType.CLAN_HEAD;
  }

  private async resolveTargetClanAndBranch(req: {
    kind: JoinRequestKind;
    referenceCode: string;
    targetClanId?: string | null;
    targetBranchId?: string | null;
    targetProfileId?: string | null;
  }): Promise<{ clanId: string; branchId: string | null } | null> {
    if (req.targetClanId) {
      return { clanId: req.targetClanId, branchId: req.targetBranchId ?? null };
    }

    if (req.targetBranchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: req.targetBranchId },
        select: { id: true, clanId: true },
      });
      if (branch) {
        return { clanId: branch.clanId, branchId: branch.id };
      }
    }

    // Khi targetBranchId === null, yêu cầu thuộc phạm vi toàn họ hoặc liên chi (BR-02 -> Trưởng họ).
    // Không suy diễn lại branchId từ targetProfileId hay hồ sơ người thân để đảm bảo cùng một phạm vi
    // đã xác thực được dùng nhất quán khi lưu, liệt kê, từ chối và phê duyệt.
    const clanId = await this.resolveClanId(req);
    return clanId ? { clanId, branchId: null } : null;
  }

  private async resolveClanId(req: {
    kind: JoinRequestKind;
    referenceCode: string;
    targetProfileId?: string | null;
  }): Promise<string | null> {
    if (req.targetProfileId) {
      const prof = await this.prisma.memberProfile.findUnique({
        where: { id: req.targetProfileId },
        select: { clanId: true },
      });
      if (prof) {
        return prof.clanId;
      }
    }

    if (req.kind === JoinRequestKind.BY_CLAN_CODE) {
      const clan = await this.prisma.clan.findUnique({
        where: { clanCode: req.referenceCode },
        select: { id: true },
      });
      return clan?.id ?? null;
    }

    if (req.kind === JoinRequestKind.BY_ACCOUNT_CODE) {
      const relAcc = await this.prisma.account.findUnique({
        where: { accountCode: req.referenceCode },
        include: {
          profile: { select: { clanId: true } },
          accountProfileLinks: {
            orderBy: { linkedAt: 'asc' },
            select: { clanId: true },
          },
        },
      });
      if (!relAcc) return null;
      return relAcc.accountProfileLinks[0]?.clanId ?? relAcc.profile?.clanId ?? null;
    }

    return null;
  }

  private assertRejectPermission(
    approver: AuthUser,
    scope: { clanId: string; branchId: string | null },
  ): void {
    if (this.policy.isClanHead(approver, scope.clanId)) {
      return;
    }
    if (scope.branchId && this.policy.isBranchHead(approver, scope.branchId)) {
      return;
    }
    throw new ForbiddenException('Bạn không có quyền từ chối yêu cầu gia nhập cho phạm vi này');
  }

  private assertApprovePermission(
    approver: AuthUser,
    scope: { clanId: string; branchId: string | null },
    targetBranchId: string | null,
  ): void {
    if (this.policy.isClanHead(approver, scope.clanId)) {
      return;
    }

    // Yêu cầu phạm vi toàn họ hoặc liên chi (scope.branchId === null) chỉ Trưởng họ được duyệt (BR-02)
    if (!scope.branchId || !this.policy.isBranchHead(approver, scope.branchId)) {
      throw new ForbiddenException('Bạn không có quyền duyệt yêu cầu thuộc phạm vi này');
    }

    // Và hồ sơ đích (sẵn có hoặc tạo mới) bắt buộc phải nằm trong đúng chi nhánh của yêu cầu
    if (targetBranchId && targetBranchId === scope.branchId) {
      return;
    }

    throw new ForbiddenException('Bạn không có quyền duyệt yêu cầu gia nhập cho phạm vi này');
  }
}
