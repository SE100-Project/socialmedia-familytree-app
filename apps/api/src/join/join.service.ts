import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  JoinRelationKind,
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
import {
  acquireProfileLifecycleLocks,
  acquireTxAdvisoryLock,
  computeGenerationFromRelative,
  mapPlacementRelationToEdge,
  PlacementRelation,
  syncProfileGenerationBeforePlacementInTx,
} from '../genealogy/genealogy.helpers';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { ProfileService } from '../genealogy/profile.service';
import { RelationshipService } from '../genealogy/relationship.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { TreeRepository } from '../tree/tree.repository';
import { ConversationSyncService } from '../messaging/conversation-sync.service';
import {
  ApproveJoinRequestDto,
  CreateJoinRequestDto,
  EscalateJoinRequestDto,
  ListJoinRequestsQueryDto,
  PlacementMode,
  RejectJoinRequestDto,
} from './dto';

const VALID_JOIN_RELATION_KINDS = new Set<string>(Object.values(JoinRelationKind));
const VALID_PLACEMENT_RELATIONS = new Set<string>(Object.values(PlacementRelation));

function buildAutoDeclaredRelation(
  relationKind: JoinRelationKind,
  kind: JoinRequestKind,
  relativeName: string | null,
  refCode: string,
): string {
  const targetLabel =
    kind === JoinRequestKind.BY_CLAN_CODE && relativeName
      ? relativeName
      : `người thân (${refCode})`;
  switch (relationKind) {
    case JoinRelationKind.CHILD_OF:
      return `Là con của ${targetLabel}`;
    case JoinRelationKind.PARENT_OF:
      return `Là cha/mẹ của ${targetLabel}`;
    case JoinRelationKind.SPOUSE_OF:
      return `Là vợ/chồng của ${targetLabel}`;
    default:
      return targetLabel;
  }
}

/**
 * Bỏ mã hồ sơ người thân khỏi dữ liệu trả cho người xin gia nhập. Khi xin theo mã tài khoản,
 * `targetProfileId` mặc định cũng là hồ sơ đó nên phải ẩn cùng.
 */
function hideRelativeProfile<
  T extends { relativeProfileId: string | null; targetProfileId: string | null },
>(request: T): Omit<T, 'relativeProfileId'> {
  const { relativeProfileId, ...safe } = request;
  return {
    ...safe,
    targetProfileId: safe.targetProfileId === relativeProfileId ? null : safe.targetProfileId,
  };
}

@Injectable()
export class JoinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly profileService: ProfileService,
    private readonly relationshipService: RelationshipService,
    private readonly treeRepo: TreeRepository,
    private readonly notifications: NotificationService,
    @Optional() private readonly conversationSync?: ConversationSyncService,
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

    const relationKind = dto.relationKind ?? JoinRelationKind.OTHER;
    if (!VALID_JOIN_RELATION_KINDS.has(relationKind)) {
      throw new BadRequestException('Loại quan hệ không hợp lệ');
    }

    const isStructuredRelation = relationKind !== JoinRelationKind.OTHER;
    const rawRelativeName = dto.relativeName?.trim() ?? '';
    if (rawRelativeName.length > 120) {
      throw new BadRequestException('Tên người thân không vượt quá 120 ký tự');
    }

    // UC-04: CHILD_OF / PARENT_OF / SPOUSE_OF
    // - BY_CLAN_CODE bắt buộc relativeName; declaredRelation không bắt buộc (tự ghép nếu trống).
    // - OTHER (hoặc client cũ không gửi relationKind): declaredRelation bắt buộc như hiện nay.
    const rawDeclaredRelation = dto.declaredRelation?.trim() ?? '';
    if (rawDeclaredRelation.length > 200) {
      throw new BadRequestException('Quan hệ khai báo không vượt quá 200 ký tự');
    }
    if (isStructuredRelation) {
      if (dto.kind === JoinRequestKind.BY_CLAN_CODE && !rawRelativeName) {
        throw new BadRequestException('Vui lòng nhập tên người thân khi chọn quan hệ cụ thể');
      }
    } else if (!rawDeclaredRelation) {
      throw new BadRequestException(
        dto.kind === JoinRequestKind.BY_ACCOUNT_CODE
          ? 'Vui lòng khai báo mối quan hệ với người thân (FR-04)'
          : 'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ (FR-05)',
      );
    }

    const refCode = dto.referenceCode.trim().toUpperCase();
    const storedRelativeName =
      dto.kind === JoinRequestKind.BY_CLAN_CODE && rawRelativeName ? rawRelativeName : null;
    const declaredRelation =
      rawDeclaredRelation ||
      buildAutoDeclaredRelation(relationKind, dto.kind, storedRelativeName, refCode);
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

    // Xác định nhất quán targetBranchId, targetProfileId & relativeProfileId (UC-04)
    const targetProfileId = refProfile?.id ?? defaultTargetProfileId;
    const relativeProfileId =
      dto.kind === JoinRequestKind.BY_ACCOUNT_CODE ? defaultTargetProfileId : null;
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
            relationKind,
            relativeName: storedRelativeName,
            relativeProfileId,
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
          content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_CREATED),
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
      data: hideRelativeProfile(joinRequest),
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
        ...hideRelativeProfile(item),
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
        relativeProfile: {
          select: {
            id: true,
            fullName: true,
            gender: true,
            generation: true,
            branchId: true,
            status: true,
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

      const relativeProfile = item.relativeProfile
        ? {
            id: item.relativeProfile.id,
            fullName:
              item.relativeProfile.status === MemberStatus.REMOVED
                ? ANONYMOUS_MEMBER_NAME
                : item.relativeProfile.fullName,
            gender: item.relativeProfile.gender,
            generation: item.relativeProfile.generation,
            branchId: item.relativeProfile.branchId,
            status: item.relativeProfile.status,
          }
        : null;

      return {
        ...item,
        relativeProfile,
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
          targetClanId: req.targetClanId,
          targetBranchId: req.targetBranchId,
        },
        data: {
          status: RequestStatus.REJECTED,
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt hoặc phạm vi duyệt đã thay đổi',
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
        content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED),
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
   * UC-05: Trưởng chi chuyển cấp yêu cầu gia nhập lên Trưởng họ (`targetBranchId = null`).
   * Theo mẫu `escalateRequest` của yêu cầu phả hệ: cập nhật có điều kiện `PENDING`,
   * ghi `AuditLog` (`ESCALATE_JOIN_REQUEST`), và gửi thông báo `JOIN_REQUEST_ESCALATED` cho Trưởng họ.
   */
  async escalateJoinRequest(reviewer: AuthUser, requestId: string, dto: EscalateJoinRequestDto) {
    if (this.policy.isTechSupport(reviewer)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền chuyển cấp yêu cầu gia nhập');
    }

    const reason = dto.reason?.trim() ?? '';
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do chuyển cấp lên Trưởng họ');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'join_request', requestId);

      const req = await tx.joinRequest.findUnique({ where: { id: requestId } });
      if (!req) {
        throw new NotFoundException('Yêu cầu gia nhập không tồn tại');
      }

      if (req.requesterId === reviewer.id) {
        throw new BadRequestException('Người tạo yêu cầu không được tự chuyển cấp xử lý (BR-12)');
      }

      const scope = await this.resolveTargetClanAndBranch(req);
      if (!scope) {
        throw new BadRequestException('Không tìm thấy phạm vi dòng họ tương ứng');
      }

      if (!scope.branchId) {
        throw new BadRequestException('Yêu cầu này đã thuộc thẩm quyền phê duyệt của Trưởng họ');
      }

      const canEscalate =
        this.policy.isClanHead(reviewer, scope.clanId) ||
        this.policy.isBranchHead(reviewer, scope.branchId);
      if (!canEscalate) {
        throw new ForbiddenException('Bạn không có quyền chuyển cấp yêu cầu gia nhập này');
      }

      if (req.status !== RequestStatus.PENDING) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      // BR-12: người gửi không được tự duyệt, nên phải có Trưởng họ khác người gửi mới chuyển cấp được
      const otherClanHead = await tx.roleAssignment.findFirst({
        where: {
          clanId: scope.clanId,
          type: RoleType.CLAN_HEAD,
          accountId: { not: req.requesterId },
          account: { status: AccountStatus.ACTIVE },
          OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
        },
        select: { id: true },
      });
      if (!otherClanHead) {
        throw new ConflictException(
          'Không có Trưởng họ nào khác người gửi để duyệt yêu cầu này. Vui lòng xử lý yêu cầu ở cấp chi.',
        );
      }

      const updated = await tx.joinRequest.updateMany({
        where: {
          id: requestId,
          status: RequestStatus.PENDING,
          // So với giá trị đang lưu, vì bản ghi cũ có thể để trống `targetClanId`
          targetClanId: req.targetClanId,
          targetBranchId: req.targetBranchId,
        },
        data: {
          targetClanId: scope.clanId,
          targetBranchId: null,
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt hoặc đã được chuyển cấp trước đó',
        );
      }

      const escalated = await tx.joinRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      await this.audit.log({
        tx,
        actorId: reviewer.id,
        action: 'ESCALATE_JOIN_REQUEST',
        entityType: 'JOIN_REQUEST',
        entityId: requestId,
        reason,
        before: { targetBranchId: scope.branchId, status: RequestStatus.PENDING },
        after: { targetBranchId: null, status: RequestStatus.PENDING, reason },
      });

      const approverIds = await this.notifications.resolveApproverIds(tx, {
        clanId: scope.clanId,
        branchId: null,
        excludeAccountId: req.requesterId,
        requestType: NOTIFICATION_TYPES.JOIN_REQUEST_ESCALATED,
        requestId,
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.JOIN_REQUEST_ESCALATED,
        recipientIds: approverIds,
        content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_ESCALATED),
        refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
        refId: requestId,
        dedupeScope: requestId,
        email: false,
      });

      return {
        success: true,
        message: 'Đã chuyển cấp yêu cầu gia nhập lên Trưởng họ',
        data: escalated,
        routing: {
          clanId: scope.clanId,
          branchId: null,
          routedToRole: RoleType.CLAN_HEAD,
        },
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

    // Chuẩn hóa & kiểm tra sơ bộ lựa chọn placement (chỉ bắt buộc ngay nếu tạo hồ sơ mới;
    // với hồ sơ có sẵn sẽ kiểm tra lại trong transaction xem hồ sơ đã có vị trí chưa).
    const rawPlacement = dto.placement;
    let connectSpec: { relation: PlacementRelation; relativeProfileId: string } | null = null;
    if (rawPlacement) {
      if (
        rawPlacement.mode !== PlacementMode.CONNECT &&
        rawPlacement.mode !== PlacementMode.UNDETERMINED
      ) {
        throw new BadRequestException('Chế độ xếp vị trí phải là CONNECT hoặc UNDETERMINED');
      }
      if (rawPlacement.mode === PlacementMode.CONNECT) {
        const rel = rawPlacement.relation;
        const relProfileId = rawPlacement.relativeProfileId?.trim() || '';
        if (!rel || !VALID_PLACEMENT_RELATIONS.has(rel) || !relProfileId) {
          throw new BadRequestException(
            'Khi chọn nối vào cây (CONNECT), vui lòng chọn loại quan hệ và hồ sơ người thân',
          );
        }
        connectSpec = { relation: rel, relativeProfileId: relProfileId };
      }
    }

    if (hasNewProfileData && !rawPlacement) {
      throw new BadRequestException(
        'Vui lòng chọn phương án xếp vị trí trên cây (CONNECT hoặc UNDETERMINED)',
      );
    }

    if (hasNewProfileData && connectSpec) {
      const preRelative = await this.prisma.memberProfile.findUnique({
        where: { id: connectSpec.relativeProfileId },
        select: { id: true, clanId: true, branchId: true, status: true },
      });
      if (!preRelative) {
        throw new NotFoundException('Không tìm thấy hồ sơ người thân được chọn');
      }
      if (preRelative.clanId !== clanId) {
        throw new BadRequestException('Hồ sơ người thân không thuộc dòng họ này');
      }
      if (preRelative.status === MemberStatus.REMOVED) {
        throw new BadRequestException('Không thể nối quan hệ với hồ sơ đã xóa mềm');
      }
      if (!this.policy.canManageMember(approver, clanId, preRelative.branchId)) {
        throw new ForbiddenException(
          'Người thân thuộc chi khác hoặc chưa thuộc chi. Vui lòng chuyển yêu cầu lên Trưởng họ để duyệt.',
        );
      }
    }

    // Thực hiện toàn vẹn trong một Database Transaction duy nhất (NFR-07)
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 0. Thứ tự khóa chống deadlock với luồng xóa mềm:
        //    gọi acquireProfileLifecycleLocks cho hồ sơ được chọn và người thân TRƯỚC FOR UPDATE
        //    trên Account và MemberProfile.
        const lifecycleLockIds: string[] = [];
        if (chosenProfileId) lifecycleLockIds.push(chosenProfileId);
        if (connectSpec) lifecycleLockIds.push(connectSpec.relativeProfileId);
        if (lifecycleLockIds.length > 0) {
          await acquireProfileLifecycleLocks(tx, lifecycleLockIds);
        }

        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Account" WHERE "id" = ${req.requesterId} FOR UPDATE`,
        );
        if (chosenProfileId) {
          await tx.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`SELECT "id" FROM "MemberProfile" WHERE "id" = ${chosenProfileId} FOR UPDATE`,
          );
        }

        // 1. Cập nhật có điều kiện chỉ khi yêu cầu còn PENDING và giữ nguyên phạm vi đã kiểm tra
        //    (chống race condition với cancel/approve/escalate đồng thời)
        const updated = await tx.joinRequest.updateMany({
          where: {
            id: requestId,
            status: RequestStatus.PENDING,
            targetClanId: req.targetClanId,
            targetBranchId: req.targetBranchId,
          },
          data: {
            status: RequestStatus.APPROVED,
          },
        });

        if (updated.count === 0) {
          throw new ConflictException(
            'Yêu cầu không còn ở trạng thái chờ duyệt hoặc phạm vi duyệt đã thay đổi',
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

        // 2b. Xác định hồ sơ có sẵn đã có vị trí chưa; nếu đã có vị trí thì bỏ qua placement.
        let skipPlacement = false;
        let existingProfileInTx: { id: string; generation: number | null } | null = null;
        if (chosenProfileId) {
          const clanRootId = await this.treeRepo.resolveClanRootProfileId(clanId, tx);
          const connectedBefore = clanRootId
            ? await this.treeRepo.getConnectedProfileIds(clanId, clanRootId, tx)
            : new Set<string>();
          skipPlacement = connectedBefore.has(chosenProfileId);

          existingProfileInTx = await tx.memberProfile.findUnique({
            where: { id: chosenProfileId },
            select: { id: true, generation: true },
          });
        }

        if (!skipPlacement && !rawPlacement) {
          throw new BadRequestException(
            'Vui lòng chọn phương án xếp vị trí trên cây (CONNECT hoặc UNDETERMINED)',
          );
        }

        // 2c. Khi CONNECT: kiểm tra lại hồ sơ người thân và thẩm quyền quản lý chi trong transaction sau khi khóa.
        let verifiedRelative: {
          id: string;
          clanId: string;
          branchId: string | null;
          status: MemberStatus;
          generation: number | null;
        } | null = null;
        let computedGeneration: number | null = null;

        if (!skipPlacement && connectSpec) {
          if (chosenProfileId && connectSpec.relativeProfileId === chosenProfileId) {
            throw new BadRequestException('Hồ sơ người thân phải khác hồ sơ được duyệt');
          }

          verifiedRelative = await tx.memberProfile.findUnique({
            where: { id: connectSpec.relativeProfileId },
            select: {
              id: true,
              clanId: true,
              branchId: true,
              status: true,
              generation: true,
            },
          });
          if (!verifiedRelative) {
            throw new NotFoundException('Không tìm thấy hồ sơ người thân được chọn');
          }
          if (verifiedRelative.clanId !== clanId) {
            throw new BadRequestException('Hồ sơ người thân không thuộc dòng họ này');
          }
          if (verifiedRelative.status === MemberStatus.REMOVED) {
            throw new BadRequestException('Không thể nối quan hệ với hồ sơ đã xóa mềm');
          }
          if (!this.policy.canManageMember(approver, clanId, verifiedRelative.branchId)) {
            throw new ForbiddenException(
              'Người thân thuộc chi khác hoặc chưa thuộc chi. Vui lòng chuyển yêu cầu lên Trưởng họ để duyệt.',
            );
          }

          computedGeneration = computeGenerationFromRelative(
            connectSpec.relation,
            verifiedRelative.generation,
          );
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
              // Khi CONNECT, bỏ qua generation client gửi và dùng đời tính từ người thân.
              generation:
                !skipPlacement && connectSpec ? computedGeneration : validatedNewProfile.generation,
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

        // 4b. Khi CONNECT: cập nhật đời cho hồ sơ có sẵn (chỉ đặt lại khi chưa có quan hệ active nào;
        //     ngược lại chỉ điền khi đang trống) rồi nối quan hệ trong cùng transaction.
        let placementResult:
          | {
              mode: PlacementMode.CONNECT;
              relation: PlacementRelation;
              relativeProfileId: string;
              relationshipId: string;
            }
          | { mode: PlacementMode.UNDETERMINED }
          | null = null;

        if (!skipPlacement && connectSpec && verifiedRelative) {
          if (!createdNewProfile) {
            await syncProfileGenerationBeforePlacementInTx(tx, {
              profileId: finalProfileId,
              currentGeneration: existingProfileInTx?.generation ?? null,
              relation: connectSpec.relation,
              relativeGeneration: verifiedRelative.generation,
            });
          }

          const relEdge = mapPlacementRelationToEdge(
            finalProfileId,
            connectSpec.relation,
            verifiedRelative.id,
          );
          const createdRelationship = await this.relationshipService.applyCreateRelationshipInTx(
            tx,
            {
              clanId,
              actorId: approver.id,
              dto: relEdge,
            },
          );

          placementResult = {
            mode: PlacementMode.CONNECT,
            relation: connectSpec.relation,
            relativeProfileId: verifiedRelative.id,
            relationshipId: createdRelationship.id,
          };
        } else if (!skipPlacement && rawPlacement?.mode === PlacementMode.UNDETERMINED) {
          placementResult = { mode: PlacementMode.UNDETERMINED };
        }

        // 5. Tạo bản ghi AccountProfileLink (CSDL v1.2 §3.5 & ADR-0002)
        await tx.accountProfileLink.create({
          data: {
            accountId: req.requesterId,
            clanId,
            profileId: finalProfileId,
          },
        });

        await this.conversationSync?.syncAccountAutoRooms(req.requesterId, clanId, tx);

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

        // 6b. Kiểm tra trạng thái đã có vị trí theo định nghĩa sau khi hoàn tất nối quan hệ
        const finalClanRootId = await this.treeRepo.resolveClanRootProfileId(clanId, tx);
        const connectedAfter = finalClanRootId
          ? await this.treeRepo.getConnectedProfileIds(clanId, finalClanRootId, tx)
          : new Set<string>();
        const placed = connectedAfter.has(finalProfileId);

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
            placement: placementResult,
            placed,
          },
        });

        await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [req.requesterId],
          content: buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED),
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId: requestId,
          dedupeScope: requestId,
          email: true,
        });

        const message = placed
          ? 'Đã duyệt yêu cầu gia nhập và hoàn tất liên kết hồ sơ phả hệ'
          : 'Đã duyệt yêu cầu gia nhập và liên kết hồ sơ; hồ sơ đang chờ xếp vị trí trên cây gia phả';

        return {
          success: true,
          message,
          profileId: finalProfileId,
          clanId,
          placement: placementResult,
          placed,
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
      activeBranchHeads.filter((r) => Boolean(r.branchId)).map((r) => `${r.clanId}:${r.branchId}`),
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
