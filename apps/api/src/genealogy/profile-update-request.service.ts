import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  ApprovalDecision,
  CalendarType,
  Gender,
  MemberProfile,
  MemberStatus,
  Prisma,
  ProfileRequestType,
  ProfileUpdateRequest,
  Relationship,
  RelationType,
  RequestMessage,
  RequestStatus,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { ClanHeadApprovalProxy } from '../auth/clan-head-proxy';
import { PolicyService } from '../auth/policy.service';
import { ANONYMOUS_MEMBER_NAME, loadMemberNames } from '../common/member-names';
import { isValidPersonName, PERSON_NAME_INVALID_MESSAGE } from '../common/person-name';
import { PaginatedResult } from '../common/pagination.dto';
import { isDeathBeforeBirth, isDeathDateInFuture } from '../events/lunar-calendar';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GENEALOGY_DOMAIN_EVENT_BUS,
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventPublisher,
  MemberDeceasedEvent,
} from './death-record.events';
import {
  acquireProfileLifecycleLocks,
  acquireTxAdvisoryLock,
  AUDIT_ENTITY_TYPES,
  isPrismaUniqueError,
  mapPlacementRelationToEdge,
  parseOptionalDate,
  parseStrictIsoDate,
  PlacementRelation,
  resolveMemberClanId,
  syncProfileGenerationBeforePlacementInTx,
  toUtcDateKey,
} from './genealogy.helpers';
import { PlaceProfileDto } from './dto';
import { TreeRepository } from '../tree/tree.repository';
import {
  ApproveProfileUpdateRequestDto,
  CreateDeathRecordRequestDto,
  CreateProfileUpdateRequestDto,
  CreateRequestMessageDto,
  EscalateProfileUpdateRequestDto,
  ListDeathRecordRequestsQueryDto,
  ListProfileUpdateRequestsQueryDto,
  RejectProfileUpdateRequestDto,
} from './profile-update-request.dto';
import {
  assertPortraitMediaValidInTx,
  CreateUnlinkedProfileInput,
  ProfileService,
} from './profile.service';
import {
  ANONYMOUS_PROFILE_NAME,
  buildPersonalFields,
  canViewerSeeScope,
  isProfileOwner,
  mapPrivacySettingsDto,
  ProfileViewerContext,
} from './profile-privacy.mapper';
import { RelationshipService } from './relationship.service';
import { ConversationSyncService } from '../messaging/conversation-sync.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_GENDERS = new Set<string>(Object.values(Gender));
const VALID_CALENDARS = new Set<string>(Object.values(CalendarType));
const VALID_RELATION_TYPES = new Set<string>(Object.values(RelationType));
const REQUEST_MESSAGE_AUTHOR_SELECT = {
  id: true,
  accountCode: true,
} as const;
const EXCLUSIVE_PROFILE_MUTATION_REQUEST_TYPES: ProfileRequestType[] = [
  ProfileRequestType.EDIT_PROFILE,
  ProfileRequestType.REMOVE_PROFILE,
  ProfileRequestType.MARK_DECEASED,
];

export type RelativeOperation =
  | 'CREATE_PROFILE'
  | 'CREATE_RELATIONSHIP'
  | 'UPDATE_RELATIONSHIP'
  | 'DEACTIVATE_RELATIONSHIP'
  | 'RECORD_DIVORCE'
  | 'RESTORE_MARRIAGE';

export interface ProfileUpdateRequestRouting {
  clanId: string;
  branchId: string | null;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
  escalated: boolean;
  escalationReason:
    | 'CLAN_LEVEL_PROFILE'
    | 'CROSS_BRANCH'
    | 'NO_ACTIVE_BRANCH_HEAD'
    | 'REQUESTER_IS_BRANCH_HEAD'
    | 'TARGET_IS_BRANCH_HEAD'
    | 'MANUAL_ESCALATION'
    | null;
  /** Yêu cầu của chính Trưởng họ nhưng dòng họ chưa có Trưởng chi nào khác duyệt thay được (ADR-0010). */
  noReviewer?: boolean;
}

export interface ProfileUpdateRequestDetail extends ProfileUpdateRequest {
  decision: ApprovalDecision | null;
  messages: Array<
    RequestMessage & {
      author?: { id: string; accountCode: string };
    }
  >;
  routing: ProfileUpdateRequestRouting;
  /** Có ở danh sách và chi tiết; kết quả tạo mới không kèm. */
  requesterName?: string;
}

export interface ApproveProfileUpdateResult {
  success: true;
  message: string;
  request: ProfileUpdateRequest;
  decision: ApprovalDecision;
  applied: {
    profile?: MemberProfile;
    relationship?: Relationship;
    lockedAccountId?: string | null;
    revokedRoleIds?: string[];
    deathEvent?: MemberDeceasedEvent;
  };
}

export interface RejectProfileUpdateResult {
  success: true;
  message: string;
  request: ProfileUpdateRequest;
  decision: ApprovalDecision;
}

export interface CancelProfileUpdateResult {
  success: true;
  message: string;
  request: ProfileUpdateRequest;
}

export interface EscalateProfileUpdateResult {
  success: true;
  message: string;
  request: ProfileUpdateRequest;
  routing: ProfileUpdateRequestRouting;
}

export type PlaceProfileResult =
  | {
      mode: 'DIRECT';
      relationship: Relationship;
      placed: boolean;
    }
  | {
      mode: 'REQUEST';
      requestId: string;
    };

interface NormalizedProfilePayload {
  branchId?: string | null;
  fullName: string;
  gender: Gender;
  birthDate?: string | null;
  deathDate?: string | null;
  deathCalendar?: CalendarType | null;
  status?: MemberStatus;
  generation?: number | null;
  bio?: string | null;
  portraitMediaId?: string | null;
}

interface NormalizedEditProfilePayload {
  expectedUpdatedAt?: string;
  branchId?: string | null;
  fullName?: string;
  gender?: Gender;
  birthDate?: string | null;
  deathDate?: string | null;
  deathCalendar?: CalendarType | null;
  status?: MemberStatus;
  generation?: number | null;
  bio?: string | null;
  portraitMediaId?: string | null;
}

interface PreparedRequestData {
  subjectId: string | null;
  before: Record<string, unknown> | null;
  proposed: Record<string, unknown>;
  affectedBranchIds: Array<string | null>;
  targetAccountId?: string | null;
  targetIsClanHead?: boolean;
  dedupKey: string | null;
  duplicateCheck: {
    subjectId?: string;
    types?: ProfileRequestType[];
    relationshipId?: string;
    relationshipPair?: { type: RelationType; fromId: string; toId: string };
  };
}

/**
 * Domain service for UC-10 / UC-12 / UC-13 (B2-07):
 * Manages genealogy change proposals, evidence discussions (RequestMessage),
 * scope-based routing & escalation (BR-02 / BR-12), atomic approval/rejection/cancellation (NFR-07),
 * optimistic conflict verification, and audit trail logging (FR-46).
 */
@Injectable()
export class ProfileUpdateRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly profileService: ProfileService,
    private readonly relationshipService: RelationshipService,
    @Optional()
    @Inject(GENEALOGY_DOMAIN_EVENT_BUS)
    private readonly domainEvents: GenealogyDomainEventPublisher | undefined,
    private readonly notifications: NotificationService,
    @Optional()
    private readonly treeRepo?: TreeRepository,
    @Optional()
    private readonly conversationSync?: ConversationSyncService,
  ) {}

  /**
   * UC-14 (B2-08): Gửi yêu cầu ghi nhận thành viên qua đời đi qua luồng phê duyệt (BR-01).
   * Khi còn PENDING: hồ sơ giữ nguyên ALIVE, KHÔNG khóa tài khoản, KHÔNG thu hồi vai trò,
   * KHÔNG phát sự kiện sinh lịch giỗ.
   */
  async createDeathRecordRequest(
    requester: AuthUser,
    dto: CreateDeathRecordRequestDto,
  ): Promise<ProfileUpdateRequestDetail> {
    return this.createRequest(requester, {
      type: ProfileRequestType.MARK_DECEASED,
      subjectId: dto.profileId,
      proposed: {
        deathDate: dto.deathDate,
        deathCalendar: dto.deathCalendar ?? CalendarType.SOLAR,
        ...(dto.burialPlace !== undefined ? { burialPlace: dto.burialPlace } : {}),
        ...(dto.expectedUpdatedAt !== undefined
          ? { expectedUpdatedAt: dto.expectedUpdatedAt }
          : {}),
      },
      reason: dto.reason,
    });
  }

  /**
   * UC-14 (B2-08): Lấy danh sách yêu cầu ghi nhận qua đời (type = MARK_DECEASED) theo phạm vi.
   */
  async listDeathRecordRequests(
    user: AuthUser,
    query: ListDeathRecordRequestsQueryDto,
  ): Promise<PaginatedResult<ProfileUpdateRequestDetail>> {
    return this.listRequests(user, {
      ...query,
      type: ProfileRequestType.MARK_DECEASED,
    });
  }

  /**
   * UC-12 (B2-07): Creates a pending genealogy update request.
   * Official tree data (MemberProfile / Relationship) is NOT mutated until approved (BR-01).
   */
  async createRequest(
    requester: AuthUser,
    dto: CreateProfileUpdateRequestDto,
  ): Promise<ProfileUpdateRequestDetail> {
    const clanId = resolveMemberClanId(this.policy, requester);
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do đề nghị cập nhật phả hệ');
    }

    return this.prisma.$transaction((tx) =>
      this.createRequestInTx(tx, requester, clanId, dto, reason),
    );
  }

  private async createRequestInTx(
    tx: Prisma.TransactionClient,
    requester: AuthUser,
    clanId: string,
    dto: CreateProfileUpdateRequestDto,
    reason: string,
  ): Promise<ProfileUpdateRequestDetail> {
    const prepared = await this.prepareAndValidateCreationInTx(tx, clanId, requester, dto);

    if (prepared.dedupKey) {
      await acquireTxAdvisoryLock(tx, 'profile_update_request_dedup', prepared.dedupKey);
      await this.assertNoDuplicatePendingInTx(tx, clanId, prepared.duplicateCheck);
    }

    const routing = await this.resolveRoutingInTx(
      tx,
      clanId,
      requester.id,
      prepared.affectedBranchIds,
      prepared.targetAccountId ?? null,
      prepared.targetIsClanHead === true,
    );

    const created = await tx.profileUpdateRequest.create({
      data: {
        clanId,
        branchId: routing.branchId,
        requesterId: requester.id,
        type: dto.type,
        subjectId: prepared.subjectId,
        before: prepared.before ? this.toJson(prepared.before) : Prisma.DbNull,
        proposed: this.toJson(prepared.proposed),
        reason,
        status: RequestStatus.PENDING,
      },
      include: {
        decision: true,
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });

    await this.audit.log({
      actorId: requester.id,
      action: 'CREATE_PROFILE_UPDATE_REQUEST',
      entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
      entityId: created.id,
      before: null,
      after: {
        id: created.id,
        clanId: created.clanId,
        branchId: created.branchId,
        type: created.type,
        subjectId: created.subjectId,
        status: created.status,
        routing,
      },
      reason,
      tx,
    });

    const approverIds = prepared.targetIsClanHead
      ? await this.listActiveBranchHeadsExcludingInTx(tx, clanId, [
          requester.id,
          prepared.targetAccountId,
        ])
      : await this.notifications.resolveApproverIds(tx, {
          clanId,
          branchId: routing.branchId,
          excludeAccountId: requester.id,
          requestType: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
          requestId: created.id,
          // Trưởng họ gửi mà không có ai khác duyệt: báo các Trưởng chi duyệt thay (ADR-0010)
          fallback: this.policy.isClanHead(requester, clanId)
            ? () =>
                this.listActiveBranchHeadsExcludingInTx(tx, clanId, [
                  requester.id,
                  dto.type === ProfileRequestType.MARK_DECEASED ? prepared.targetAccountId : null,
                ])
            : undefined,
        });

    await this.notifications.notifyInTx(tx, {
      type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
      recipientIds: approverIds,
      content: buildNotificationContent(NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED, created.type),
      refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
      refId: created.id,
      dedupeScope: created.id,
      email: false,
    });

    return {
      ...created,
      routing: this.isOwnRequestNeedingProxy(requester, created, [routing.branchId])
        ? { ...routing, routedToRole: RoleType.BRANCH_HEAD, noReviewer: approverIds.length === 0 }
        : routing,
    };
  }

  /**
   * UC-16 / UC-05: Nối hồ sơ đang chờ xếp vị trí vào cây gia phả (`POST /api/relationships/place`).
   * - Chỉ cho Trưởng họ hoặc Trưởng chi quản lý được cả hai hồ sơ; `reason` bắt buộc.
   * - `profileId` phải đang chờ xếp vị trí, nếu đã có vị trí thì trả `409 ConflictException`.
   * - Dùng khóa `branch_head` của dòng họ trong cùng transaction để kiểm tra xem có người khác đủ quyền duyệt hay không.
   * - Trưởng họ và không có người khác đủ quyền duyệt → nối trực tiếp + AuditLog `PLACE_PROFILE_DIRECT` (`br12Exception: true`).
   * - Ngược lại → tạo yêu cầu `ADD_RELATIVE` / `CREATE_RELATIONSHIP` qua `createRequestInTx`.
   */
  async placeProfile(user: AuthUser, dto: PlaceProfileDto): Promise<PlaceProfileResult> {
    const clanId = resolveMemberClanId(this.policy, user);
    const reason = dto.reason?.trim() ?? '';
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do nối hồ sơ vào cây gia phả');
    }

    const validRelations = new Set<string>(Object.values(PlacementRelation));
    if (!dto.relation || !validRelations.has(dto.relation)) {
      throw new BadRequestException('Quan hệ phải là CHILD_OF, PARENT_OF hoặc SPOUSE_OF');
    }

    if (dto.profileId === dto.relativeProfileId) {
      throw new BadRequestException('Không thể nối quan hệ với chính hồ sơ này');
    }

    if (!this.treeRepo) {
      throw new Error('TreeRepository chưa được cấu hình cho ProfileUpdateRequestService');
    }
    const treeRepo = this.treeRepo;

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'branch_head', clanId);
      await acquireProfileLifecycleLocks(tx, [dto.profileId, dto.relativeProfileId]);

      const profiles = await tx.memberProfile.findMany({
        where: { id: { in: [dto.profileId, dto.relativeProfileId] } },
      });
      const targetProfile = profiles.find((p) => p.id === dto.profileId);
      const relativeProfile = profiles.find((p) => p.id === dto.relativeProfileId);

      if (!targetProfile || !relativeProfile) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên được chọn');
      }
      if (targetProfile.clanId !== clanId || relativeProfile.clanId !== clanId) {
        throw new BadRequestException('Hai hồ sơ phải thuộc cùng một dòng họ');
      }
      if (
        targetProfile.status === MemberStatus.REMOVED ||
        relativeProfile.status === MemberStatus.REMOVED
      ) {
        throw new BadRequestException('Không thể nối quan hệ cho hồ sơ đã xóa mềm');
      }

      // Chỉ cho Trưởng họ/Trưởng chi quản lý được cả hai hồ sơ
      this.policy.assertCanManageMember(user, clanId, targetProfile.branchId);
      this.policy.assertCanManageMember(user, clanId, relativeProfile.branchId);

      // profileId phải đang chờ xếp vị trí; nếu đã có vị trí thì 409
      const clanRootId = await treeRepo.resolveClanRootProfileId(clanId, tx);
      const connectedIds = clanRootId
        ? await treeRepo.getConnectedProfileIds(clanId, clanRootId, tx)
        : new Set<string>();
      if (connectedIds.has(targetProfile.id)) {
        throw new ConflictException('Hồ sơ này đã có vị trí trên cây gia phả');
      }
      // Người thân cũng đang chờ thì nối xong vẫn là cụm rời, không phải xếp vị trí (ADR-0005)
      if (!connectedIds.has(relativeProfile.id)) {
        throw new BadRequestException(
          'Người thân được chọn chưa có vị trí trên cây. Vui lòng chọn người đã có trên cây gia phả.',
        );
      }

      // Kiểm tra "Có người khác đủ quyền duyệt":
      // hai hồ sơ cùng một chi và chi đó có Trưởng chi hiệu lực, tài khoản ACTIVE, khác người gọi.
      const isClanHead = this.policy.isClanHead(user, clanId);
      // Nối cha/mẹ cho gốc cây là đổi gốc toàn họ: Trưởng chi không duyệt được, chỉ Trưởng họ.
      const changesClanRoot =
        dto.relation === PlacementRelation.PARENT_OF && relativeProfile.id === clanRootId;
      let hasOtherApprover = false;
      if (
        !changesClanRoot &&
        targetProfile.branchId !== null &&
        targetProfile.branchId === relativeProfile.branchId
      ) {
        const now = new Date();
        const otherBranchHead = await tx.roleAssignment.findFirst({
          where: {
            clanId,
            branchId: targetProfile.branchId,
            type: RoleType.BRANCH_HEAD,
            accountId: { not: user.id },
            account: { status: AccountStatus.ACTIVE },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
          },
          select: { id: true },
        });
        // Cùng quy tắc định tuyến với yêu cầu thật: hồ sơ của một Trưởng chi luôn chuyển lên
        // Trưởng họ, nên tạo yêu cầu sẽ kẹt vì người gửi không được tự duyệt (BR-12)
        const routing = await this.resolveRoutingInTx(
          tx,
          clanId,
          user.id,
          [targetProfile.branchId],
          await this.resolveLinkedAccountIdInTx(tx, clanId, targetProfile),
        );
        hasOtherApprover =
          Boolean(otherBranchHead) && routing.routedToRole === RoleType.BRANCH_HEAD;
      }

      const edge = mapPlacementRelationToEdge(
        targetProfile.id,
        dto.relation,
        relativeProfile.id,
      );

      if (isClanHead && !hasOtherApprover) {
        await syncProfileGenerationBeforePlacementInTx(tx, {
          profileId: targetProfile.id,
          currentGeneration: targetProfile.generation,
          relation: dto.relation,
          relativeGeneration: relativeProfile.generation,
        });

        const createdRel = await this.relationshipService.applyCreateRelationshipInTx(tx, {
          clanId,
          actorId: user.id,
          dto: edge,
        });

        // Xác định lại gốc cây sau khi nối (vì nối cha/mẹ cho gốc sẽ chuyển gốc) để tính `placed` trong cùng transaction
        const finalClanRootId = await treeRepo.resolveClanRootProfileId(clanId, tx);
        const connectedAfter = finalClanRootId
          ? await treeRepo.getConnectedProfileIds(clanId, finalClanRootId, tx)
          : new Set<string>();
        const placed = connectedAfter.has(targetProfile.id);

        await this.audit.log({
          actorId: user.id,
          action: 'PLACE_PROFILE_DIRECT',
          entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
          entityId: targetProfile.id,
          reason,
          before: null,
          after: {
            profileId: targetProfile.id,
            relativeProfileId: relativeProfile.id,
            relation: dto.relation,
            relationshipId: createdRel.id,
            placed,
            br12Exception: true,
          },
          tx,
        });

        return {
          mode: 'DIRECT',
          relationship: createdRel,
          placed,
        };
      }

      const createdReq = await this.createRequestInTx(
        tx,
        user,
        clanId,
        {
          type: ProfileRequestType.ADD_RELATIVE,
          subjectId: targetProfile.id,
          proposed: {
            operation: 'CREATE_RELATIONSHIP',
            relationship: edge,
          },
          reason,
        },
        reason,
      );

      return {
        mode: 'REQUEST',
        requestId: createdReq.id,
      };
    });
  }

  /**
   * UC-12 / UC-13: Lists genealogy update requests with cursor pagination and RBAC scope filtering.
   */
  async listRequests(
    user: AuthUser,
    query: ListProfileUpdateRequestsQueryDto,
  ): Promise<PaginatedResult<ProfileUpdateRequestDetail>> {
    const clanId = resolveMemberClanId(this.policy, user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = this.getManagedBranchIds(user, clanId);
    const isManager = isClanHead || managedBranchIds.length > 0;

    const effectiveScope = query.scope ?? (isManager ? 'all' : 'mine');

    if (effectiveScope === 'inbox' && !isManager) {
      throw new ForbiddenException('Bạn không có quyền xem hàng đợi duyệt cập nhật phả hệ');
    }

    if (query.branchId && !isClanHead && effectiveScope === 'inbox') {
      if (!managedBranchIds.includes(query.branchId)) {
        throw new ForbiddenException('Bạn không có quyền xem hàng đợi duyệt của chi này');
      }
    }

    const proxy = await ClanHeadApprovalProxy.load(this.prisma, user, clanId);
    let accessFilter: Prisma.ProfileUpdateRequestWhereInput;
    if (effectiveScope === 'mine' || !isManager) {
      accessFilter = { requesterId: user.id };
    } else if (effectiveScope === 'inbox') {
      if (isClanHead) {
        const clanHeadDeathIds = (
          await this.prisma.profileUpdateRequest.findMany({
            where: {
              clanId,
              type: ProfileRequestType.MARK_DECEASED,
              branchId: null,
              proposed: { path: ['targetIsClanHead'], equals: true },
              ...(query.status ? { status: query.status } : {}),
            },
            select: { id: true },
          })
        ).map((row) => row.id);

        accessFilter = {
          requesterId: { not: user.id },
          ...(clanHeadDeathIds.length > 0 ? { id: { notIn: clanHeadDeathIds } } : {}),
        };
      } else {
        accessFilter = {
          requesterId: { not: user.id },
          OR: [
            { branchId: { in: managedBranchIds } },
            {
              type: ProfileRequestType.MARK_DECEASED,
              branchId: null,
              proposed: { path: ['targetIsClanHead'], equals: true },
            },
            ...this.proxyViewWhere(proxy),
          ],
        };
      }
    } else {
      // scope === 'all' for managers: clan head sees whole clan; branch head sees own requests + managed branches
      // + clan-head death requests + requests they review on the clan head's behalf
      accessFilter = isClanHead
        ? {}
        : {
            OR: [
              { requesterId: user.id },
              { branchId: { in: managedBranchIds } },
              {
                type: ProfileRequestType.MARK_DECEASED,
                branchId: null,
                proposed: { path: ['targetIsClanHead'], equals: true },
              },
              ...this.proxyViewWhere(proxy),
            ],
          };
    }

    const where: Prisma.ProfileUpdateRequestWhereInput = {
      clanId,
      ...accessFilter,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.subjectId ? { subjectId: query.subjectId } : {}),
    };

    const rows = await this.prisma.profileUpdateRequest.findMany({
      where,
      include: {
        decision: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: REQUEST_MESSAGE_AUTHOR_SELECT },
          },
        },
      },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null;
    const sanitized = await this.sanitizeRequestsBeforeForViewer(this.prisma, clanId, user, sliced);
    const [routings, names] = await Promise.all([
      this.buildStoredRoutings(user, clanId, proxy, sanitized),
      loadMemberNames(
        this.prisma,
        clanId,
        sanitized.map((req) => req.requesterId),
      ),
    ]);

    return {
      items: sanitized.map((req, index) => ({
        ...req,
        routing: routings[index],
        requesterName: names.get(req.requesterId) ?? ANONYMOUS_MEMBER_NAME,
      })),
      nextCursor,
    };
  }

  /**
   * Returns a single update request with diff (`before`/`proposed`), `decision`, and `messages`.
   */
  async getRequestById(user: AuthUser, requestId: string): Promise<ProfileUpdateRequestDetail> {
    const clanId = resolveMemberClanId(this.policy, user);
    const req = await this.prisma.profileUpdateRequest.findUnique({
      where: { id: requestId },
      include: {
        decision: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: REQUEST_MESSAGE_AUTHOR_SELECT },
          },
        },
      },
    });

    if (!req || req.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
    }

    const proxy = await ClanHeadApprovalProxy.load(this.prisma, user, clanId);
    this.assertCanViewRequest(user, req, proxy);
    const [sanitized] = await this.sanitizeRequestsBeforeForViewer(this.prisma, clanId, user, [
      req,
    ]);
    const [[routing], names] = await Promise.all([
      this.buildStoredRoutings(user, clanId, proxy, [sanitized]),
      loadMemberNames(this.prisma, clanId, [sanitized.requesterId]),
    ]);
    return {
      ...sanitized,
      routing,
      requesterName: names.get(sanitized.requesterId) ?? ANONYMOUS_MEMBER_NAME,
    };
  }

  /**
   * Adds a discussion / additional-evidence message (`RequestMessage`) on a PENDING request.
   * Allowed for the requester and authorized reviewers within scope.
   */
  async addMessage(
    user: AuthUser,
    requestId: string,
    dto: CreateRequestMessageDto,
  ): Promise<RequestMessage> {
    const clanId = resolveMemberClanId(this.policy, user);
    const content = dto.content.trim();
    if (!content) {
      throw new BadRequestException('Nội dung trao đổi không được để trống');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'profile_update_request', requestId);

      const req = await tx.profileUpdateRequest.findUnique({ where: { id: requestId } });
      if (!req || req.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
      }

      const proxy = await ClanHeadApprovalProxy.load(tx, user, clanId);
      this.assertCanViewRequest(user, { ...req, decision: null }, proxy);

      if (req.status !== RequestStatus.PENDING) {
        throw new BadRequestException('Chỉ có thể trao đổi trên yêu cầu đang chờ duyệt');
      }

      if (dto.requestAdditionalInfo) {
        if (
          req.requesterId === user.id ||
          !(this.canReviewScope(user, req) || this.isProxied(proxy, req))
        ) {
          throw new ForbiddenException(
            'Chỉ người duyệt trong phạm vi thẩm quyền mới được gửi yêu cầu bổ sung minh chứng',
          );
        }
      }

      const finalContent = dto.requestAdditionalInfo ? `[Yêu cầu bổ sung] ${content}` : content;
      const message = await tx.requestMessage.create({
        data: {
          requestId,
          accountId: user.id,
          content: finalContent,
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: dto.requestAdditionalInfo
          ? 'REQUEST_ADDITIONAL_INFO_PROFILE_UPDATE'
          : 'MESSAGE_PROFILE_UPDATE_REQUEST',
        entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
        entityId: requestId,
        before: null,
        after: { messageId: message.id, content: finalContent },
        tx,
      });

      return message;
    });
  }

  /**
   * FR-52: Cancels a PENDING request. Only the original requester may cancel.
   * Uses conditional update (`status = PENDING`) inside a transaction to prevent race with approve/reject.
   */
  async cancelRequest(requester: AuthUser, requestId: string): Promise<CancelProfileUpdateResult> {
    const clanId = resolveMemberClanId(this.policy, requester);

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'profile_update_request', requestId);

      const req = await tx.profileUpdateRequest.findUnique({ where: { id: requestId } });
      if (!req || req.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
      }

      if (req.requesterId !== requester.id) {
        throw new ForbiddenException('Bạn không có quyền hủy yêu cầu của người khác');
      }

      if (req.status !== RequestStatus.PENDING) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      const updated = await tx.profileUpdateRequest.updateMany({
        where: { id: requestId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.CANCELLED },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      const cancelled = await tx.profileUpdateRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      await this.audit.log({
        actorId: requester.id,
        action: 'CANCEL_PROFILE_UPDATE_REQUEST',
        entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
        entityId: requestId,
        before: { status: req.status },
        after: { status: cancelled.status },
        tx,
      });

      const [sanitizedCancelled] = await this.sanitizeRequestsBeforeForViewer(
        tx,
        clanId,
        requester,
        [cancelled],
      );

      return {
        success: true,
        message: 'Đã hủy yêu cầu cập nhật phả hệ thành công',
        request: sanitizedCancelled,
      };
    });
  }

  /**
   * UC-13: Escalates a branch-scoped PENDING request to the Clan Head (`branchId -> null`).
   */
  async escalateRequest(
    reviewer: AuthUser,
    requestId: string,
    dto: EscalateProfileUpdateRequestDto,
  ): Promise<EscalateProfileUpdateResult> {
    const clanId = resolveMemberClanId(this.policy, reviewer);
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do chuyển cấp lên Trưởng họ');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'profile_update_request', requestId);

      const req = await tx.profileUpdateRequest.findUnique({ where: { id: requestId } });
      if (!req || req.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
      }

      if (req.requesterId === reviewer.id) {
        throw new BadRequestException('Người tạo yêu cầu không được tự chuyển cấp xử lý (BR-12)');
      }

      if (this.isClanHeadDeathRequest(req)) {
        throw new BadRequestException(
          'Yêu cầu ghi nhận qua đời của Trưởng họ thuộc thẩm quyền phê duyệt của các Trưởng chi đương nhiệm, không thể chuyển cấp',
        );
      }

      this.assertCanReviewRequest(reviewer, req);

      if (!req.branchId) {
        throw new BadRequestException('Yêu cầu này đã thuộc thẩm quyền phê duyệt của Trưởng họ');
      }

      if (req.status !== RequestStatus.PENDING) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      const updated = await tx.profileUpdateRequest.updateMany({
        where: { id: requestId, status: RequestStatus.PENDING, branchId: req.branchId },
        data: { branchId: null },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt hoặc đã được chuyển cấp trước đó',
        );
      }

      await tx.requestMessage.create({
        data: {
          requestId,
          accountId: reviewer.id,
          content: `[Chuyển cấp lên Trưởng họ] ${reason}`,
        },
      });

      const escalated = await tx.profileUpdateRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      const routing: ProfileUpdateRequestRouting = {
        clanId,
        branchId: null,
        routedToRole: RoleType.CLAN_HEAD,
        escalated: true,
        escalationReason: 'MANUAL_ESCALATION',
      };

      await this.audit.log({
        actorId: reviewer.id,
        action: 'ESCALATE_PROFILE_UPDATE_REQUEST',
        entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
        entityId: requestId,
        before: { branchId: req.branchId, status: req.status },
        after: { branchId: null, status: escalated.status, reason },
        reason,
        tx,
      });

      const approverIds = await this.notifications.resolveApproverIds(tx, {
        clanId,
        branchId: null,
        excludeAccountId: req.requesterId,
        requestType: NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED,
        requestId,
        // Người gửi chính là Trưởng họ: chuyển cấp xong thì Trưởng chi khác duyệt thay (ADR-0010)
        fallback: async () =>
          (await this.isActiveClanHeadInTx(tx, clanId, req.requesterId))
            ? this.listActiveBranchHeadsExcludingInTx(tx, clanId, [
                req.requesterId,
                await this.findDeathTargetAccountId(tx, req),
              ])
            : [],
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED,
        recipientIds: approverIds,
        content: buildNotificationContent(NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED, req.type),
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: requestId,
        dedupeScope: requestId,
        email: false,
      });

      const [sanitizedEscalated] = await this.sanitizeRequestsBeforeForViewer(
        tx,
        clanId,
        reviewer,
        [escalated],
      );

      return {
        success: true,
        message: 'Đã chuyển cấp yêu cầu cập nhật phả hệ lên Trưởng họ',
        request: sanitizedEscalated,
        routing,
      };
    });
  }

  /**
   * UC-13 (B2-07): Approves a PENDING update request and applies the genealogy mutation atomically
   * inside a single transaction (request status + target profile/relationship + ApprovalDecision + AuditLog).
   * Enforces BR-12 (no self-approval), branch/clan scope, optimistic locking, and concurrency safety.
   */
  async approveRequest(
    approver: AuthUser,
    requestId: string,
    dto: ApproveProfileUpdateRequestDto = {},
  ): Promise<ApproveProfileUpdateResult> {
    const clanId = resolveMemberClanId(this.policy, approver);
    const decisionReason = dto.reason?.trim() || 'Chấp thuận yêu cầu cập nhật phả hệ';
    let postCommitDeathEvent: MemberDeceasedEvent | null = null;
    let postCommitRoomSync: { accountId: string; removed: boolean } | null = null;

    const result = await this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'profile_update_request', requestId);

      const req = await tx.profileUpdateRequest.findUnique({ where: { id: requestId } });
      if (!req || req.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
      }

      // BR-12: Người duyệt bắt buộc khác người tạo
      if (req.requesterId === approver.id) {
        throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
      }

      const proxied = await this.assertCanDecideInTx(tx, approver, req);

      if ((await this.findDeathTargetAccountId(tx, req)) === approver.id) {
        throw new BadRequestException(
          'Người duyệt không được tự xử lý yêu cầu ghi nhận qua đời cho hồ sơ của chính mình (BR-12)',
        );
      }

      if (req.status !== RequestStatus.PENDING) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      // Conditional status transition: guarantees two concurrent approvals only let one succeed.
      const transitioned = await tx.profileUpdateRequest.updateMany({
        where: { id: requestId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.APPROVED },
      });

      if (transitioned.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      // Apply the domain mutation inside the same transaction; any conflict/cycle rolls back everything.
      const { applied, deathEventDraft } = await this.applyApprovedChangeInTx(
        tx,
        approver,
        req,
        decisionReason,
        proxied,
      );

      if (applied.profile?.accountId) {
        postCommitRoomSync = {
          accountId: applied.profile.accountId,
          removed: applied.profile.status === MemberStatus.REMOVED,
        };
      }

      let decision: ApprovalDecision;
      try {
        decision = await tx.approvalDecision.create({
          data: {
            profileUpdateRequestId: requestId,
            approverId: approver.id,
            approved: true,
            reason: decisionReason,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException('Yêu cầu này đã có quyết định phê duyệt');
        }
        if (this.isSelfApprovalTriggerError(err)) {
          throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
        }
        throw err;
      }

      const approvedRequest = await tx.profileUpdateRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      if (deathEventDraft) {
        postCommitDeathEvent = {
          ...deathEventDraft,
          approvedAt: decision.decidedAt.toISOString(),
        };
        applied.deathEvent = postCommitDeathEvent;
      }

      if (applied.profile) {
        const approverViewer = await this.resolveViewerContextInTx(tx, approver, clanId);
        applied.profile = await this.maskProfileForViewerInTx(tx, applied.profile, approverViewer);
      }

      await this.audit.log({
        actorId: approver.id,
        action: 'APPROVE_PROFILE_UPDATE_REQUEST',
        entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
        entityId: requestId,
        before: { status: RequestStatus.PENDING, branchId: req.branchId },
        after: {
          status: RequestStatus.APPROVED,
          decisionId: decision.id,
          reason: decisionReason,
          appliedProfileId: applied.profile?.id ?? null,
          appliedRelationshipId: applied.relationship?.id ?? null,
          ...(applied.lockedAccountId !== undefined
            ? { lockedAccountId: applied.lockedAccountId }
            : {}),
          ...(applied.revokedRoleIds !== undefined
            ? { revokedRoleCount: applied.revokedRoleIds.length }
            : {}),
          ...(postCommitDeathEvent ? { emittedEventType: postCommitDeathEvent.eventType } : {}),
          ...(proxied ? { reviewedForClanHead: true } : {}),
        },
        reason: decisionReason,
        tx,
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED,
        recipientIds: [req.requesterId],
        content: buildNotificationContent(NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED, req.type),
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: requestId,
        dedupeScope: requestId,
        email: false,
      });

      const [sanitizedApproved] = await this.sanitizeRequestsBeforeForViewer(tx, clanId, approver, [
        approvedRequest,
      ]);

      return {
        success: true as const,
        message: 'Đã phê duyệt và áp dụng thay đổi phả hệ thành công',
        request: sanitizedApproved,
        decision,
        applied,
      };
    });

    // B2-08: Chỉ phát sự kiện nghiệp vụ cho lịch giỗ (UC-15 / B2-09) SAU KHI giao dịch DB commit thành công.
    if (postCommitDeathEvent) {
      this.domainEvents?.publishMemberDeceased(postCommitDeathEvent);
    }

    // Đồng bộ phòng chat & thao tác Socket.IO chỉ chạy sau khi giao dịch DB đã commit.
    if (postCommitRoomSync) {
      const syncTarget: { accountId: string; removed: boolean } = postCommitRoomSync;
      if (syncTarget.removed) {
        await this.conversationSync?.removeAccountFromAutoRooms(syncTarget.accountId, clanId);
      } else {
        await this.conversationSync?.syncAccountAutoRooms(syncTarget.accountId, clanId);
      }
    }

    return result;
  }

  /**
   * UC-13 (B2-07): Rejects a PENDING update request with a mandatory reason.
   * Official tree data remains untouched.
   */
  async rejectRequest(
    approver: AuthUser,
    requestId: string,
    dto: RejectProfileUpdateRequestDto,
  ): Promise<RejectProfileUpdateResult> {
    const clanId = resolveMemberClanId(this.policy, approver);
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do từ chối (bắt buộc theo BR-12 / UC-13)');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'profile_update_request', requestId);

      const req = await tx.profileUpdateRequest.findUnique({ where: { id: requestId } });
      if (!req || req.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy yêu cầu cập nhật phả hệ');
      }

      if (req.requesterId === approver.id) {
        throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
      }

      const proxied = await this.assertCanDecideInTx(tx, approver, req);

      if ((await this.findDeathTargetAccountId(tx, req)) === approver.id) {
        throw new BadRequestException(
          'Người duyệt không được tự xử lý yêu cầu ghi nhận qua đời cho hồ sơ của chính mình (BR-12)',
        );
      }

      if (req.status !== RequestStatus.PENDING) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      const transitioned = await tx.profileUpdateRequest.updateMany({
        where: { id: requestId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.REJECTED },
      });

      if (transitioned.count === 0) {
        throw new ConflictException(
          'Yêu cầu không còn ở trạng thái chờ duyệt (đã được xử lý hoặc đã hủy)',
        );
      }

      let decision: ApprovalDecision;
      try {
        decision = await tx.approvalDecision.create({
          data: {
            profileUpdateRequestId: requestId,
            approverId: approver.id,
            approved: false,
            reason,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException('Yêu cầu này đã có quyết định phê duyệt');
        }
        if (this.isSelfApprovalTriggerError(err)) {
          throw new BadRequestException('Người duyệt không được là người tạo yêu cầu (BR-12)');
        }
        throw err;
      }

      const rejectedRequest = await tx.profileUpdateRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      await this.audit.log({
        actorId: approver.id,
        action: 'REJECT_PROFILE_UPDATE_REQUEST',
        entityType: AUDIT_ENTITY_TYPES.PROFILE_UPDATE_REQUEST,
        entityId: requestId,
        before: { status: RequestStatus.PENDING },
        after: {
          status: RequestStatus.REJECTED,
          decisionId: decision.id,
          reason,
          ...(proxied ? { reviewedForClanHead: true } : {}),
        },
        reason,
        tx,
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED,
        recipientIds: [req.requesterId],
        content: buildNotificationContent(NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED, req.type),
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: requestId,
        dedupeScope: requestId,
        email: false,
      });

      const [sanitizedRejected] = await this.sanitizeRequestsBeforeForViewer(tx, clanId, approver, [
        rejectedRequest,
      ]);

      return {
        success: true,
        message: 'Đã từ chối yêu cầu cập nhật phả hệ',
        request: sanitizedRejected,
        decision,
      };
    });
  }

  // ───────── PRIVATE PREPARATION & VALIDATION HELPERS ─────────

  private async prepareAndValidateCreationInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    dto: CreateProfileUpdateRequestDto,
  ): Promise<PreparedRequestData> {
    const raw = dto.proposed ?? {};

    switch (dto.type) {
      case ProfileRequestType.EDIT_PROFILE:
        return this.prepareEditProfileInTx(tx, clanId, requester, dto.subjectId, raw);

      case ProfileRequestType.REMOVE_PROFILE:
        return this.prepareRemoveProfileInTx(tx, clanId, requester, dto.subjectId, raw);

      case ProfileRequestType.MARK_DECEASED:
        return this.prepareMarkDeceasedInTx(tx, clanId, requester, dto.subjectId, raw);

      case ProfileRequestType.ADD_CHILD:
        return this.prepareAddChildOrSpouseInTx(
          tx,
          clanId,
          requester,
          RelationType.PARENT_CHILD,
          dto.subjectId,
          raw,
        );

      case ProfileRequestType.ADD_SPOUSE:
        return this.prepareAddChildOrSpouseInTx(
          tx,
          clanId,
          requester,
          RelationType.SPOUSE,
          dto.subjectId,
          raw,
        );

      case ProfileRequestType.ADD_RELATIVE:
        return this.prepareAddRelativeInTx(tx, clanId, requester, dto.subjectId, raw);

      default:
        throw new BadRequestException('Loại yêu cầu cập nhật phả hệ không được hỗ trợ');
    }
  }

  private async prepareEditProfileInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    subjectId: string | undefined,
    raw: Record<string, unknown>,
  ): Promise<PreparedRequestData> {
    const subject = await this.requireActiveProfileInTx(tx, clanId, subjectId, 'subjectId');
    const normalized = this.normalizeEditProfilePayload(raw);

    // Chặn người đề nghị ghi đè/xóa birthDate/bio ngoài quyền xem theo PrivacySetting (cả PRIVATE lẫn BRANCH khác chi).
    const fieldAccess = await this.evaluateSubjectFieldAccessInTx(tx, clanId, subject, requester);

    if (!fieldAccess.canSeeBirthDate && normalized.birthDate !== undefined) {
      if (normalized.birthDate !== null) {
        throw new ForbiddenException(
          'Không thể đề nghị chỉnh sửa ngày sinh đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
        );
      }
      delete normalized.birthDate;
    }

    if (!fieldAccess.canSeeBio && normalized.bio !== undefined) {
      if (normalized.bio !== null && normalized.bio.trim() !== '') {
        throw new ForbiddenException(
          'Không thể đề nghị chỉnh sửa tiểu sử đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
        );
      }
      delete normalized.bio;
    }

    if (!fieldAccess.canSeePortrait && normalized.portraitMediaId !== undefined) {
      if (normalized.portraitMediaId !== null) {
        throw new ForbiddenException(
          'Không thể đề nghị chỉnh sửa ảnh chân dung đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
        );
      }
      delete normalized.portraitMediaId;
    }

    if (!fieldAccess.canSeeBirthDate || !fieldAccess.canSeeBio || !fieldAccess.canSeePortrait) {
      const remainingEditableKeys = Object.keys(normalized).filter(
        (key) => key !== 'expectedUpdatedAt',
      );
      if (remainingEditableKeys.length === 0) {
        throw new ForbiddenException(
          'Không thể đề nghị chỉnh sửa trường đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
        );
      }
    }

    if (normalized.status === MemberStatus.DECEASED && subject.status !== MemberStatus.DECEASED) {
      throw new BadRequestException(
        'Vui lòng sử dụng loại yêu cầu MARK_DECEASED để đề nghị ghi nhận qua đời (UC-14)',
      );
    }
    if (normalized.status === MemberStatus.ALIVE && subject.status === MemberStatus.DECEASED) {
      throw new BadRequestException(
        'Không thể chuyển ngược hồ sơ Đã mất sang trạng thái Còn sống (tài khoản liên kết đã bị khóa theo BR-06)',
      );
    }

    const expectedUpdatedAt = this.resolveBaseUpdatedAt(subject, normalized.expectedUpdatedAt);

    if (normalized.branchId !== undefined && normalized.branchId !== null) {
      await this.assertBranchExistsInClan(tx, clanId, normalized.branchId);
    }
    if (normalized.portraitMediaId) {
      await assertPortraitMediaValidInTx(tx, clanId, normalized.portraitMediaId, {
        uploaderId: requester.id,
        currentProfileId: subject.id,
      });
    }

    const nextStatus = normalized.status ?? subject.status;
    const parsedBirth = parseOptionalDate(normalized.birthDate, 'Ngày sinh');
    let parsedDeath: Date | null | undefined;
    if (normalized.deathDate === undefined) {
      parsedDeath = undefined;
    } else if (normalized.deathDate === null) {
      parsedDeath = null;
    } else {
      parsedDeath = parseStrictIsoDate(normalized.deathDate, 'Ngày mất');
    }
    const effectiveBirth = parsedBirth !== undefined ? parsedBirth : subject.birthDate;
    const effectiveDeath =
      nextStatus === MemberStatus.ALIVE && normalized.deathDate === undefined
        ? null
        : parsedDeath !== undefined
          ? parsedDeath
          : subject.deathDate;
    const effectiveDeathCalendar =
      nextStatus === MemberStatus.ALIVE && normalized.deathCalendar === undefined
        ? null
        : normalized.deathCalendar !== undefined
          ? normalized.deathCalendar
          : subject.deathCalendar;
    this.validateProfileDatesAndStatus(
      nextStatus,
      effectiveBirth,
      effectiveDeath,
      effectiveDeathCalendar,
    );

    const affectedBranchIds: Array<string | null> = [subject.branchId];
    if (normalized.branchId !== undefined && normalized.branchId !== subject.branchId) {
      affectedBranchIds.push(normalized.branchId);
    }

    const beforeSnapshot = this.snapshotProfile(subject);
    if (!fieldAccess.canSeeBirthDate) {
      beforeSnapshot.birthDate = null;
    }
    if (!fieldAccess.canSeeBio) {
      beforeSnapshot.bio = null;
    }
    if (!fieldAccess.canSeePortrait) {
      beforeSnapshot.portraitMediaId = null;
    }

    return {
      subjectId: subject.id,
      before: beforeSnapshot,
      proposed: { ...normalized, expectedUpdatedAt },
      affectedBranchIds,
      dedupKey: `profile:${clanId}:${subject.id}`,
      duplicateCheck: {
        subjectId: subject.id,
        types: EXCLUSIVE_PROFILE_MUTATION_REQUEST_TYPES,
      },
    };
  }

  private async prepareRemoveProfileInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    subjectId: string | undefined,
    raw: Record<string, unknown>,
  ): Promise<PreparedRequestData> {
    const subject = await this.requireActiveProfileInTx(tx, clanId, subjectId, 'subjectId');
    const expectedUpdatedAt = this.resolveBaseUpdatedAt(
      subject,
      this.readOptionalIsoString(raw.expectedUpdatedAt, 'expectedUpdatedAt') ?? undefined,
    );

    const targetAccountId = await this.resolveLinkedAccountIdInTx(tx, clanId, subject);
    await this.assertNotActiveClanHeadInTx(
      tx,
      clanId,
      targetAccountId,
      'Không thể đề nghị xóa mềm hồ sơ của Trưởng họ đang đương nhiệm',
    );

    const beforeSnapshot = await this.snapshotProfileForViewerInTx(tx, clanId, subject, requester);

    return {
      subjectId: subject.id,
      before: beforeSnapshot,
      proposed: { expectedUpdatedAt },
      affectedBranchIds: [subject.branchId],
      targetAccountId,
      dedupKey: `profile:${clanId}:${subject.id}`,
      duplicateCheck: {
        subjectId: subject.id,
        types: EXCLUSIVE_PROFILE_MUTATION_REQUEST_TYPES,
      },
    };
  }

  private async prepareMarkDeceasedInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    subjectId: string | undefined,
    raw: Record<string, unknown>,
  ): Promise<PreparedRequestData> {
    const allowedKeys = new Set([
      'status',
      'deathDate',
      'deathCalendar',
      'burialPlace',
      'expectedUpdatedAt',
    ]);
    for (const key of Object.keys(raw)) {
      if (!allowedKeys.has(key)) {
        throw new BadRequestException(`Trường đề nghị ghi nhận qua đời không hợp lệ: ${key}`);
      }
    }
    if (raw.status !== undefined && raw.status !== MemberStatus.DECEASED) {
      throw new BadRequestException('Trạng thái của yêu cầu MARK_DECEASED phải là DECEASED');
    }

    const subject = await this.requireActiveProfileInTx(tx, clanId, subjectId, 'subjectId');
    if (subject.status === MemberStatus.DECEASED) {
      throw new BadRequestException('Hồ sơ đã ở trạng thái Đã mất trước đó');
    }

    const targetAccountId = await this.resolveLinkedAccountIdInTx(tx, clanId, subject);
    let targetIsClanHead = false;
    if (targetAccountId) {
      const activeHeadRole = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          accountId: targetAccountId,
          type: RoleType.CLAN_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
        },
        select: { id: true },
      });
      if (activeHeadRole) {
        targetIsClanHead = true;
        // UC-14 / ADR-0004: cho phép ghi nhận qua đời của Trưởng họ đương nhiệm khi có Trưởng chi khác người tạo duyệt
        const eligibleBranchHeads = await this.listActiveBranchHeadsExcludingInTx(tx, clanId, [
          targetAccountId,
        ]);
        if (eligibleBranchHeads.length === 0) {
          throw new ConflictException(
            'Dòng họ hiện không còn Trưởng chi nào đương nhiệm để duyệt ghi nhận qua đời của Trưởng họ. Vui lòng liên hệ Kỹ thuật viên thực hiện chuyển giao quyền Trưởng họ theo nhánh ngoại lệ',
          );
        }
        const otherBranchHeads = eligibleBranchHeads.filter((id) => id !== requester.id);
        if (otherBranchHeads.length === 0) {
          throw new ConflictException(
            'Bạn là Trưởng chi duy nhất đương nhiệm nên không thể tự tạo yêu cầu ghi nhận qua đời của Trưởng họ (BR-12). Vui lòng để một thành viên khác tạo yêu cầu để bạn phê duyệt',
          );
        }
      }
    }

    if (typeof raw.deathDate !== 'string' || raw.deathDate.trim().length === 0) {
      throw new BadRequestException('Vui lòng cung cấp ngày mất hợp lệ (ISO 8601)');
    }
    const deathDate = parseStrictIsoDate(raw.deathDate, 'Ngày mất');
    const normalizedDeathDate = toUtcDateKey(deathDate);

    let deathCalendar: CalendarType = CalendarType.SOLAR;
    if (raw.deathCalendar !== undefined && raw.deathCalendar !== null) {
      if (typeof raw.deathCalendar !== 'string' || !VALID_CALENDARS.has(raw.deathCalendar)) {
        throw new BadRequestException('Loại lịch ngày mất phải là SOLAR hoặc LUNAR');
      }
      deathCalendar = raw.deathCalendar as CalendarType;
    }
    this.validateProfileDatesAndStatus(
      MemberStatus.DECEASED,
      subject.birthDate,
      deathDate,
      deathCalendar,
    );

    let burialPlace: string | null | undefined;
    if (raw.burialPlace !== undefined) {
      if (raw.burialPlace === null) {
        burialPlace = null;
      } else if (typeof raw.burialPlace === 'string') {
        const trimmed = raw.burialPlace.trim();
        if (trimmed.length > 300) {
          throw new BadRequestException('Nơi an táng không được vượt quá 300 ký tự');
        }
        burialPlace = trimmed || null;
      } else {
        throw new BadRequestException('Nơi an táng phải là chuỗi văn bản');
      }
    }

    const expectedUpdatedAt = this.resolveBaseUpdatedAt(
      subject,
      this.readOptionalIsoString(raw.expectedUpdatedAt, 'expectedUpdatedAt') ?? undefined,
    );

    const beforeSnapshot = await this.snapshotProfileForViewerInTx(tx, clanId, subject, requester);

    return {
      subjectId: subject.id,
      before: beforeSnapshot,
      proposed: {
        status: MemberStatus.DECEASED,
        deathDate: normalizedDeathDate,
        deathCalendar,
        ...(burialPlace !== undefined ? { burialPlace } : {}),
        ...(targetIsClanHead ? { targetIsClanHead: true } : {}),
        expectedUpdatedAt,
      },
      affectedBranchIds: [subject.branchId],
      targetAccountId,
      ...(targetIsClanHead ? { targetIsClanHead: true } : {}),
      dedupKey: `profile:${clanId}:${subject.id}`,
      duplicateCheck: {
        subjectId: subject.id,
        types: EXCLUSIVE_PROFILE_MUTATION_REQUEST_TYPES,
      },
    };
  }

  private async prepareAddChildOrSpouseInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    relationType: RelationType,
    subjectId: string | undefined,
    raw: Record<string, unknown>,
  ): Promise<PreparedRequestData> {
    const subject = await this.requireActiveProfileInTx(tx, clanId, subjectId, 'subjectId');
    const startDate = this.readOptionalIsoString(raw.startDate, 'Ngày bắt đầu') ?? null;
    const hasProfile = raw.profile !== undefined && raw.profile !== null;
    const hasTargetId = raw.targetProfileId !== undefined && raw.targetProfileId !== null;

    if (hasProfile === hasTargetId) {
      throw new BadRequestException(
        'Vui lòng truyền đúng một trong hai trường proposed.profile (tạo hồ sơ mới) hoặc proposed.targetProfileId (liên kết hồ sơ sẵn có)',
      );
    }

    if (hasProfile) {
      if (typeof raw.profile !== 'object' || Array.isArray(raw.profile)) {
        throw new BadRequestException('proposed.profile phải là đối tượng thông tin hồ sơ');
      }
      const profileInput = this.normalizeCreateProfilePayload(
        raw.profile as Record<string, unknown>,
      );
      const effectiveBranchId =
        profileInput.branchId !== undefined ? profileInput.branchId : subject.branchId;
      if (effectiveBranchId) {
        await this.assertBranchExistsInClan(tx, clanId, effectiveBranchId);
      }
      if (profileInput.portraitMediaId) {
        await assertPortraitMediaValidInTx(tx, clanId, profileInput.portraitMediaId, {
          uploaderId: requester.id,
          currentProfileId: null,
        });
      }

      const effectiveGeneration =
        profileInput.generation !== undefined
          ? profileInput.generation
          : relationType === RelationType.PARENT_CHILD
            ? subject.generation !== null
              ? subject.generation + 1
              : null
            : subject.generation;

      const normalizedProposedProfile: NormalizedProfilePayload = {
        ...profileInput,
        branchId: effectiveBranchId,
        generation: effectiveGeneration,
      };

      return {
        subjectId: subject.id,
        before: {
          subject: await this.snapshotProfileForViewerInTx(tx, clanId, subject, requester),
        },
        proposed: {
          profile: normalizedProposedProfile,
          ...(startDate ? { startDate } : {}),
        },
        affectedBranchIds: [subject.branchId, effectiveBranchId],
        dedupKey: null,
        duplicateCheck: {},
      };
    }

    const targetId = this.readRequiredUuid(raw.targetProfileId, 'proposed.targetProfileId');
    const target = await this.requireActiveProfileInTx(tx, clanId, targetId, 'targetProfileId');

    await this.relationshipService.validateCreateRelationshipCandidate(tx, {
      type: relationType,
      fromId: subject.id,
      toId: target.id,
    });

    const canonicalPair = [subject.id, target.id].sort().join(':');
    return {
      subjectId: subject.id,
      before: {
        subject: await this.snapshotProfileForViewerInTx(tx, clanId, subject, requester),
        targetProfile: await this.snapshotProfileForViewerInTx(tx, clanId, target, requester),
      },
      proposed: {
        targetProfileId: target.id,
        ...(startDate ? { startDate } : {}),
      },
      affectedBranchIds: [subject.branchId, target.branchId],
      dedupKey: `rel:${clanId}:${relationType}:${canonicalPair}`,
      duplicateCheck: {
        relationshipPair: { type: relationType, fromId: subject.id, toId: target.id },
      },
    };
  }

  private async prepareAddRelativeInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requester: AuthUser,
    subjectId: string | undefined,
    raw: Record<string, unknown>,
  ): Promise<PreparedRequestData> {
    const operation = this.resolveRelativeOperation(raw);

    if (operation === 'CREATE_PROFILE') {
      const profileSource =
        raw.profile && typeof raw.profile === 'object' && !Array.isArray(raw.profile)
          ? (raw.profile as Record<string, unknown>)
          : raw;
      const profileInput = this.normalizeCreateProfilePayload(profileSource);
      const effectiveBranchId = profileInput.branchId ?? null;
      if (effectiveBranchId) {
        await this.assertBranchExistsInClan(tx, clanId, effectiveBranchId);
      }
      if (profileInput.portraitMediaId) {
        await assertPortraitMediaValidInTx(tx, clanId, profileInput.portraitMediaId, {
          uploaderId: requester.id,
          currentProfileId: null,
        });
      }

      let subject: MemberProfile | null = null;
      const affectedBranchIds: Array<string | null> = [effectiveBranchId];
      let relationType: RelationType | undefined;
      let relationDirection: 'SUBJECT_TO_NEW' | 'NEW_TO_SUBJECT' | undefined;
      let startDate: string | null = null;

      if (subjectId) {
        subject = await this.requireActiveProfileInTx(tx, clanId, subjectId, 'subjectId');
        affectedBranchIds.push(subject.branchId);
        if (raw.relationType !== undefined) {
          if (typeof raw.relationType !== 'string' || !VALID_RELATION_TYPES.has(raw.relationType)) {
            throw new BadRequestException('relationType phải là PARENT_CHILD hoặc SPOUSE');
          }
          relationType = raw.relationType as RelationType;
          if (raw.relationDirection === undefined) {
            relationDirection = 'SUBJECT_TO_NEW';
          } else if (
            raw.relationDirection === 'SUBJECT_TO_NEW' ||
            raw.relationDirection === 'NEW_TO_SUBJECT'
          ) {
            relationDirection = raw.relationDirection;
          } else {
            throw new BadRequestException(
              'relationDirection phải là SUBJECT_TO_NEW hoặc NEW_TO_SUBJECT',
            );
          }
          startDate = this.readOptionalIsoString(raw.startDate, 'Ngày bắt đầu') ?? null;
        }
      }

      return {
        subjectId: subject?.id ?? null,
        before: subject
          ? { subject: await this.snapshotProfileForViewerInTx(tx, clanId, subject, requester) }
          : null,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: { ...profileInput, branchId: effectiveBranchId },
          ...(relationType ? { relationType, relationDirection } : {}),
          ...(startDate ? { startDate } : {}),
        },
        affectedBranchIds,
        dedupKey: null,
        duplicateCheck: {},
      };
    }

    if (operation === 'CREATE_RELATIONSHIP') {
      const relSource =
        raw.relationship && typeof raw.relationship === 'object' && !Array.isArray(raw.relationship)
          ? (raw.relationship as Record<string, unknown>)
          : raw;

      if (typeof relSource.type !== 'string' || !VALID_RELATION_TYPES.has(relSource.type)) {
        throw new BadRequestException('Loại quan hệ phải là PARENT_CHILD hoặc SPOUSE');
      }
      const relType = relSource.type as RelationType;
      const fromId = this.readRequiredUuid(relSource.fromId ?? subjectId, 'fromId');
      const toId = this.readRequiredUuid(relSource.toId, 'toId');
      const startDate = this.readOptionalIsoString(relSource.startDate, 'Ngày bắt đầu') ?? null;

      const fromProfile = await this.requireActiveProfileInTx(tx, clanId, fromId, 'fromId');
      const toProfile = await this.requireActiveProfileInTx(tx, clanId, toId, 'toId');

      let resolvedSubjectId = fromId;
      if (subjectId !== undefined) {
        const normalizedSubjectId = this.readRequiredUuid(subjectId, 'subjectId');
        if (normalizedSubjectId !== fromId && normalizedSubjectId !== toId) {
          throw new BadRequestException(
            'subjectId phải khớp với một trong hai hồ sơ tham gia quan hệ (fromId hoặc toId)',
          );
        }
        resolvedSubjectId = normalizedSubjectId;
      }

      await this.relationshipService.validateCreateRelationshipCandidate(tx, {
        type: relType,
        fromId,
        toId,
      });

      const canonicalPair = [fromId, toId].sort().join(':');
      return {
        subjectId: resolvedSubjectId,
        before: {
          fromProfile: await this.snapshotProfileForViewerInTx(tx, clanId, fromProfile, requester),
          toProfile: await this.snapshotProfileForViewerInTx(tx, clanId, toProfile, requester),
        },
        proposed: {
          operation: 'CREATE_RELATIONSHIP',
          relationship: {
            type: relType,
            fromId,
            toId,
            ...(startDate ? { startDate } : {}),
          },
        },
        affectedBranchIds: [fromProfile.branchId, toProfile.branchId],
        dedupKey: `rel:${clanId}:${relType}:${canonicalPair}`,
        duplicateCheck: {
          relationshipPair: { type: relType, fromId, toId },
        },
      };
    }

    // UPDATE_RELATIONSHIP, DEACTIVATE_RELATIONSHIP, RECORD_DIVORCE, or RESTORE_MARRIAGE
    const relationshipId = this.readRequiredUuid(raw.relationshipId, 'proposed.relationshipId');
    const existingRel = await tx.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        from: true,
        to: true,
      },
    });

    if (!existingRel || existingRel.from.clanId !== clanId || existingRel.to.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    if (
      existingRel.from.status === MemberStatus.REMOVED ||
      existingRel.to.status === MemberStatus.REMOVED
    ) {
      throw new BadRequestException(
        'Không thể thay đổi hoặc kết thúc quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      );
    }

    let resolvedSubjectId = existingRel.fromId;
    if (subjectId !== undefined) {
      const normalizedSubjectId = this.readRequiredUuid(subjectId, 'subjectId');
      if (normalizedSubjectId !== existingRel.fromId && normalizedSubjectId !== existingRel.toId) {
        throw new BadRequestException(
          'subjectId phải khớp với một trong hai hồ sơ của quan hệ phả hệ',
        );
      }
      resolvedSubjectId = normalizedSubjectId;
    }

    const beforeRel = {
      id: existingRel.id,
      type: existingRel.type,
      fromId: existingRel.fromId,
      toId: existingRel.toId,
      startDate: existingRel.startDate ? existingRel.startDate.toISOString() : null,
      endReason: existingRel.endReason ?? null,
      endDate: existingRel.endDate ? existingRel.endDate.toISOString() : null,
      active: existingRel.active,
    };

    const commonRelResult = {
      subjectId: resolvedSubjectId,
      before: { relationship: beforeRel },
      affectedBranchIds: [existingRel.from.branchId, existingRel.to.branchId],
      dedupKey: `rel_id:${clanId}:${existingRel.id}`,
      duplicateCheck: { relationshipId: existingRel.id },
    };

    if (operation === 'RECORD_DIVORCE') {
      let parsedEndDate: Date | null = null;
      let normalizedEndDate: string | null = null;
      if (raw.endDate !== undefined && raw.endDate !== null) {
        if (typeof raw.endDate !== 'string' || raw.endDate.trim().length === 0) {
          throw new BadRequestException('Ngày ly hôn phải đúng định dạng ISO 8601 (YYYY-MM-DD)');
        }
        parsedEndDate = parseStrictIsoDate(raw.endDate, 'Ngày ly hôn');
        normalizedEndDate = toUtcDateKey(parsedEndDate);
      }
      this.relationshipService.assertCanRecordDivorce(existingRel, parsedEndDate, [
        existingRel.from,
        existingRel.to,
      ]);

      return {
        ...commonRelResult,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: existingRel.id,
          endDate: normalizedEndDate,
        },
      };
    }

    if (operation === 'RESTORE_MARRIAGE') {
      this.relationshipService.assertCanRestoreMarriage(existingRel);

      return {
        ...commonRelResult,
        proposed: {
          operation: 'RESTORE_MARRIAGE',
          relationshipId: existingRel.id,
        },
      };
    }

    if (!existingRel.active) {
      throw new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó');
    }

    if (operation === 'UPDATE_RELATIONSHIP') {
      if (raw.startDate === undefined) {
        throw new BadRequestException(
          'Vui lòng truyền trường startDate (hoặc null) để cập nhật quan hệ',
        );
      }
      const nextStartDate =
        raw.startDate === null
          ? null
          : (this.readOptionalIsoString(raw.startDate, 'Ngày bắt đầu') ?? null);
      const parsedNextStartDate =
        nextStartDate === null ? null : (parseOptionalDate(nextStartDate, 'Ngày bắt đầu') ?? null);
      this.relationshipService.assertStartDateNotAfterEndDate(
        parsedNextStartDate,
        existingRel.endDate,
      );

      return {
        ...commonRelResult,
        proposed: {
          operation: 'UPDATE_RELATIONSHIP',
          relationshipId: existingRel.id,
          startDate: nextStartDate,
        },
      };
    }

    return {
      ...commonRelResult,
      proposed: {
        operation: 'DEACTIVATE_RELATIONSHIP',
        relationshipId: existingRel.id,
      },
    };
  }

  // ───────── PRIVATE APPLY LOGIC INSIDE APPROVAL TRANSACTION ─────────

  private async applyApprovedChangeInTx(
    tx: Prisma.TransactionClient,
    approver: AuthUser,
    req: ProfileUpdateRequest,
    decisionReason: string,
    /** Duyệt thay yêu cầu của Trưởng họ: phạm vi thay đổi theo quyền của Trưởng họ, không theo chi của người duyệt. */
    proxied: boolean,
  ): Promise<{
    applied: ApproveProfileUpdateResult['applied'];
    deathEventDraft?: Omit<MemberDeceasedEvent, 'approvedAt'>;
  }> {
    const proposed = (req.proposed ?? {}) as Record<string, unknown>;
    const before = (req.before ?? null) as Record<string, unknown> | null;
    const assertInScope = (branchIds: Array<string | null>) => {
      if (!proxied) this.assertApproverCanManageBranches(approver, req.clanId, branchIds);
    };

    switch (req.type) {
      case ProfileRequestType.EDIT_PROFILE: {
        const subject = await this.requireProfileForApprovalInTx(tx, req.clanId, req.subjectId);
        assertInScope([
          subject.branchId,
          ...(proposed.branchId !== undefined ? [proposed.branchId as string | null] : []),
        ]);

        // Phòng thủ vòng duyệt (UC-13): kiểm tra quyền theo PrivacySetting (cả PRIVATE lẫn BRANCH)
        // nếu đề nghị không do chính chủ hồ sơ gửi lên.
        const requesterIsOwner =
          subject.accountId !== null && req.requesterId === subject.accountId;
        let effectiveBirthDate = proposed.birthDate as string | null | undefined;
        let effectiveBio = proposed.bio as string | null | undefined;
        let effectivePortraitMediaId = proposed.portraitMediaId as string | null | undefined;

        if (
          !requesterIsOwner &&
          (effectiveBirthDate !== undefined ||
            effectiveBio !== undefined ||
            effectivePortraitMediaId !== undefined)
        ) {
          const approverAccess = await this.evaluateSubjectFieldAccessInTx(
            tx,
            req.clanId,
            subject,
            approver,
          );
          if (!approverAccess.canSeeBirthDate && effectiveBirthDate !== undefined) {
            if (effectiveBirthDate !== null) {
              throw new ForbiddenException(
                'Không thể phê duyệt thay đổi ngày sinh đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
              );
            }
            effectiveBirthDate = undefined;
          }
          if (!approverAccess.canSeeBio && effectiveBio !== undefined) {
            if (effectiveBio !== null && effectiveBio.trim() !== '') {
              throw new ForbiddenException(
                'Không thể phê duyệt thay đổi tiểu sử đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
              );
            }
            effectiveBio = undefined;
          }
          if (!approverAccess.canSeePortrait && effectivePortraitMediaId !== undefined) {
            if (effectivePortraitMediaId !== null) {
              throw new ForbiddenException(
                'Không thể phê duyệt thay đổi ảnh chân dung đang được chủ hồ sơ giới hạn theo cài đặt riêng tư',
              );
            }
            effectivePortraitMediaId = undefined;
          }
        }

        const baseUpdatedAt = this.extractExpectedUpdatedAt(before, proposed);
        const updated = await this.profileService.applyProfileUpdateInTx(tx, {
          clanId: req.clanId,
          profileId: subject.id,
          actorId: approver.id,
          dto: {
            expectedUpdatedAt: baseUpdatedAt.toISOString(),
            ...(proposed.branchId !== undefined
              ? { branchId: proposed.branchId as string | null }
              : {}),
            ...(proposed.fullName !== undefined ? { fullName: proposed.fullName as string } : {}),
            ...(proposed.gender !== undefined ? { gender: proposed.gender as Gender } : {}),
            ...(effectiveBirthDate !== undefined ? { birthDate: effectiveBirthDate } : {}),
            ...(proposed.deathDate !== undefined
              ? { deathDate: proposed.deathDate as string | null }
              : {}),
            ...(proposed.deathCalendar !== undefined
              ? { deathCalendar: proposed.deathCalendar as CalendarType | null }
              : {}),
            ...(proposed.status !== undefined ? { status: proposed.status as MemberStatus } : {}),
            ...(proposed.generation !== undefined
              ? { generation: proposed.generation as number | null }
              : {}),
            ...(effectiveBio !== undefined ? { bio: effectiveBio } : {}),
            ...(effectivePortraitMediaId !== undefined
              ? { portraitMediaId: effectivePortraitMediaId }
              : {}),
          },
          expectedUpdatedAt: baseUpdatedAt,
          existing: subject,
          portraitUploaderId: req.requesterId,
        });

        let deathEventDraft: Omit<MemberDeceasedEvent, 'approvedAt'> | undefined;
        if (
          subject.status === MemberStatus.DECEASED &&
          updated.status === MemberStatus.DECEASED &&
          updated.deathDate
        ) {
          const prevDateKey = subject.deathDate ? toUtcDateKey(subject.deathDate) : null;
          const nextDateKey = toUtcDateKey(updated.deathDate);
          const prevCal = subject.deathCalendar ?? null;
          const nextCal = updated.deathCalendar ?? CalendarType.SOLAR;
          if (prevDateKey !== nextDateKey || prevCal !== nextCal) {
            deathEventDraft = {
              eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
              eventId: req.id,
              clanId: req.clanId,
              branchId: updated.branchId,
              profileId: updated.id,
              fullName: updated.fullName,
              deathDate: nextDateKey,
              deathCalendar: nextCal,
              previousDeathDate: prevDateKey,
              previousDeathCalendar: prevCal,
              requestId: req.id,
              approverId: approver.id,
              lockedAccountId: null,
              revokedRoleIds: [],
            };
          }
        }

        return { applied: { profile: updated }, deathEventDraft };
      }

      case ProfileRequestType.REMOVE_PROFILE: {
        const subject = await this.requireProfileForApprovalInTx(tx, req.clanId, req.subjectId);
        assertInScope([subject.branchId]);

        const baseUpdatedAt = this.extractExpectedUpdatedAt(before, proposed);
        const removed = await this.profileService.applySoftDeleteInTx(tx, {
          clanId: req.clanId,
          profileId: subject.id,
          actorId: approver.id,
          expectedUpdatedAt: baseUpdatedAt,
          existing: subject,
        });
        return { applied: { profile: removed } };
      }

      case ProfileRequestType.MARK_DECEASED: {
        const subject = await this.requireProfileForApprovalInTx(tx, req.clanId, req.subjectId);
        const targetAccountId = await this.resolveLinkedAccountIdInTx(tx, req.clanId, subject);
        if (targetAccountId && targetAccountId === approver.id) {
          throw new BadRequestException(
            'Người duyệt không được tự phê duyệt ghi nhận qua đời cho hồ sơ của chính mình (BR-12)',
          );
        }

        const activeClanHeadRole = targetAccountId
          ? await tx.roleAssignment.findFirst({
              where: {
                clanId: req.clanId,
                accountId: targetAccountId,
                type: RoleType.CLAN_HEAD,
                OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
              },
              select: { id: true },
            })
          : null;
        const isClanHeadTarget = Boolean(activeClanHeadRole) || this.isClanHeadDeathRequest(req);

        if (isClanHeadTarget) {
          const isEligibleBranchHead =
            this.getManagedBranchIds(approver, req.clanId).length > 0 &&
            !this.policy.isClanHead(approver, req.clanId);
          if (!isEligibleBranchHead) {
            throw new ForbiddenException(
              'Yêu cầu ghi nhận qua đời của Trưởng họ thuộc thẩm quyền phê duyệt của Trưởng chi đương nhiệm',
            );
          }
        } else {
          assertInScope([subject.branchId]);
          if (targetAccountId && !proxied && !this.policy.isClanHead(approver, req.clanId)) {
            const targetBranchHeadRole = await tx.roleAssignment.findFirst({
              where: {
                clanId: req.clanId,
                accountId: targetAccountId,
                type: RoleType.BRANCH_HEAD,
                OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
              },
            });
            if (targetBranchHeadRole) {
              throw new ForbiddenException(
                'Yêu cầu ghi nhận qua đời của Trưởng chi thuộc thẩm quyền phê duyệt của Trưởng họ',
              );
            }
          }
        }

        const baseUpdatedAt = this.extractExpectedUpdatedAt(before, proposed);
        const deathCalendar = (proposed.deathCalendar as CalendarType | null) ?? CalendarType.SOLAR;
        const burialPlace = typeof proposed.burialPlace === 'string' ? proposed.burialPlace : null;

        const deathResult = await this.profileService.applyDeathRecordInTx(tx, {
          clanId: req.clanId,
          profileId: subject.id,
          actorId: approver.id,
          deathDate: proposed.deathDate as string,
          deathCalendar,
          burialPlace,
          reason: decisionReason,
          expectedUpdatedAt: baseUpdatedAt,
        });

        const deathEventDraft: Omit<MemberDeceasedEvent, 'approvedAt'> = {
          eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
          eventId: req.id,
          clanId: req.clanId,
          branchId: deathResult.profile.branchId,
          profileId: deathResult.profile.id,
          fullName: deathResult.profile.fullName,
          deathDate: toUtcDateKey(deathResult.profile.deathDate!),
          deathCalendar: deathResult.profile.deathCalendar ?? deathCalendar,
          burialPlace,
          previousDeathDate: null,
          previousDeathCalendar: null,
          requestId: req.id,
          approverId: approver.id,
          lockedAccountId: deathResult.lockedAccountId,
          revokedRoleIds: deathResult.revokedRoleIds,
        };

        return {
          applied: {
            profile: deathResult.profile,
            lockedAccountId: deathResult.lockedAccountId,
            revokedRoleIds: deathResult.revokedRoleIds,
          },
          deathEventDraft,
        };
      }

      case ProfileRequestType.ADD_CHILD:
      case ProfileRequestType.ADD_SPOUSE: {
        const relType =
          req.type === ProfileRequestType.ADD_CHILD
            ? RelationType.PARENT_CHILD
            : RelationType.SPOUSE;
        const subject = await this.requireProfileForApprovalInTx(tx, req.clanId, req.subjectId);
        const startDate =
          typeof proposed.startDate === 'string'
            ? (parseOptionalDate(proposed.startDate, 'Ngày bắt đầu') ?? null)
            : undefined;

        if (proposed.profile && typeof proposed.profile === 'object') {
          const p = proposed.profile as unknown as NormalizedProfilePayload;
          const targetBranchId = p.branchId !== undefined ? p.branchId : subject.branchId;
          assertInScope([
            subject.branchId,
            targetBranchId,
          ]);

          const createdProfile = await this.createProfileWithAuditInTx(tx, approver.id, {
            clanId: req.clanId,
            branchId: targetBranchId,
            fullName: p.fullName,
            gender: p.gender,
            birthDate: p.birthDate ?? null,
            deathDate: p.deathDate ?? null,
            deathCalendar: p.deathCalendar ?? null,
            status: p.status ?? MemberStatus.ALIVE,
            generation: p.generation ?? null,
            bio: p.bio ?? null,
            ...(p.portraitMediaId !== undefined
              ? { portraitMediaId: p.portraitMediaId, portraitUploaderId: req.requesterId }
              : {}),
          });

          const createdRel = await this.relationshipService.applyCreateRelationshipInTx(tx, {
            clanId: req.clanId,
            actorId: approver.id,
            requesterId: req.requesterId,
            dto: {
              type: relType,
              fromId: subject.id,
              toId: createdProfile.id,
              ...(typeof proposed.startDate === 'string' ? { startDate: proposed.startDate } : {}),
            },
            startDate,
          });

          return { applied: { profile: createdProfile, relationship: createdRel } };
        }

        const targetId = proposed.targetProfileId as string;
        const target = await this.requireProfileForApprovalInTx(tx, req.clanId, targetId);
        assertInScope([
          subject.branchId,
          target.branchId,
        ]);

        const createdRel = await this.relationshipService.applyCreateRelationshipInTx(tx, {
          clanId: req.clanId,
          actorId: approver.id,
          requesterId: req.requesterId,
          dto: {
            type: relType,
            fromId: subject.id,
            toId: target.id,
            ...(typeof proposed.startDate === 'string' ? { startDate: proposed.startDate } : {}),
          },
          startDate,
        });

        return { applied: { relationship: createdRel } };
      }

      case ProfileRequestType.ADD_RELATIVE: {
        const operation = this.resolveRelativeOperation(proposed);

        if (operation === 'CREATE_PROFILE') {
          const p = proposed.profile as unknown as NormalizedProfilePayload;
          const targetBranchId = p.branchId ?? null;
          let subject: MemberProfile | null = null;
          const branches: Array<string | null> = [targetBranchId];

          if (req.subjectId) {
            subject = await this.requireProfileForApprovalInTx(tx, req.clanId, req.subjectId);
            branches.push(subject.branchId);
          }

          assertInScope(branches);

          const createdProfile = await this.createProfileWithAuditInTx(tx, approver.id, {
            clanId: req.clanId,
            branchId: targetBranchId,
            fullName: p.fullName,
            gender: p.gender,
            birthDate: p.birthDate ?? null,
            deathDate: p.deathDate ?? null,
            deathCalendar: p.deathCalendar ?? null,
            status: p.status ?? MemberStatus.ALIVE,
            generation: p.generation ?? null,
            bio: p.bio ?? null,
            ...(p.portraitMediaId !== undefined
              ? { portraitMediaId: p.portraitMediaId, portraitUploaderId: req.requesterId }
              : {}),
          });

          if (subject && typeof proposed.relationType === 'string') {
            const relType = proposed.relationType as RelationType;
            const isReverse = proposed.relationDirection === 'NEW_TO_SUBJECT';
            const createdRel = await this.relationshipService.applyCreateRelationshipInTx(tx, {
              clanId: req.clanId,
              actorId: approver.id,
              requesterId: req.requesterId,
              dto: {
                type: relType,
                fromId: isReverse ? createdProfile.id : subject.id,
                toId: isReverse ? subject.id : createdProfile.id,
                ...(typeof proposed.startDate === 'string'
                  ? { startDate: proposed.startDate }
                  : {}),
              },
            });
            const refreshedProfile =
              createdProfile.generation === null
                ? await tx.memberProfile.findUniqueOrThrow({ where: { id: createdProfile.id } })
                : createdProfile;
            return { applied: { profile: refreshedProfile, relationship: createdRel } };
          }

          return { applied: { profile: createdProfile } };
        }

        if (operation === 'CREATE_RELATIONSHIP') {
          const rel = proposed.relationship as {
            type: RelationType;
            fromId: string;
            toId: string;
            startDate?: string;
          };
          const fromProfile = await this.requireProfileForApprovalInTx(tx, req.clanId, rel.fromId);
          const toProfile = await this.requireProfileForApprovalInTx(tx, req.clanId, rel.toId);
          assertInScope([
            fromProfile.branchId,
            toProfile.branchId,
          ]);
          await this.syncWaitingProfileGenerationInTx(tx, req.clanId, rel.type, fromProfile, toProfile);

          const createdRel = await this.relationshipService.applyCreateRelationshipInTx(tx, {
            clanId: req.clanId,
            actorId: approver.id,
            requesterId: req.requesterId,
            dto: {
              type: rel.type,
              fromId: rel.fromId,
              toId: rel.toId,
              ...(rel.startDate ? { startDate: rel.startDate } : {}),
            },
          });
          return { applied: { relationship: createdRel } };
        }

        const relationshipId = proposed.relationshipId as string;
        const existingRel = await tx.relationship.findUnique({
          where: { id: relationshipId },
          include: {
            from: { select: { clanId: true, branchId: true } },
            to: { select: { clanId: true, branchId: true } },
          },
        });
        if (
          !existingRel ||
          existingRel.from.clanId !== req.clanId ||
          existingRel.to.clanId !== req.clanId
        ) {
          throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
        }
        assertInScope([
          existingRel.from.branchId,
          existingRel.to.branchId,
        ]);

        if (operation === 'RECORD_DIVORCE') {
          const parsedEndDate =
            typeof proposed.endDate === 'string'
              ? parseStrictIsoDate(proposed.endDate, 'Ngày ly hôn')
              : null;
          const divorcedRel = await this.relationshipService.applyRecordDivorceInTx(tx, {
            clanId: req.clanId,
            relationshipId,
            actorId: approver.id,
            endDate: parsedEndDate,
          });
          return { applied: { relationship: divorcedRel } };
        }

        if (operation === 'RESTORE_MARRIAGE') {
          const restoredRel = await this.relationshipService.applyRestoreMarriageInTx(tx, {
            clanId: req.clanId,
            relationshipId,
            actorId: approver.id,
          });
          return { applied: { relationship: restoredRel } };
        }

        if (operation === 'UPDATE_RELATIONSHIP') {
          const parsedStartDate =
            proposed.startDate === null
              ? null
              : (parseOptionalDate(proposed.startDate as string, 'Ngày bắt đầu') ?? null);
          const updatedRel = await this.relationshipService.applyUpdateRelationshipInTx(tx, {
            clanId: req.clanId,
            relationshipId,
            actorId: approver.id,
            startDate: parsedStartDate,
          });
          return { applied: { relationship: updatedRel } };
        }

        const deactivatedRel = await this.relationshipService.applyDeactivateRelationshipInTx(tx, {
          clanId: req.clanId,
          relationshipId,
          actorId: approver.id,
        });
        return { applied: { relationship: deactivatedRel } };
      }
    }
  }

  /** Duyệt nối hồ sơ đang chờ vào cây: tính đời giống nhánh nối trực tiếp của `placeProfile`. */
  private async syncWaitingProfileGenerationInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    type: RelationType,
    from: MemberProfile,
    to: MemberProfile,
  ): Promise<void> {
    if (!this.treeRepo) return;
    const rootId = await this.treeRepo.resolveClanRootProfileId(clanId, tx);
    if (!rootId) return;
    const connected = await this.treeRepo.getConnectedProfileIds(clanId, rootId, tx);
    if (connected.has(from.id) === connected.has(to.id)) return;

    const [waiting, relative] = connected.has(from.id) ? [to, from] : [from, to];
    let relation: PlacementRelation = PlacementRelation.SPOUSE_OF;
    if (type === RelationType.PARENT_CHILD) {
      relation = waiting === to ? PlacementRelation.CHILD_OF : PlacementRelation.PARENT_OF;
    }
    await syncProfileGenerationBeforePlacementInTx(tx, {
      profileId: waiting.id,
      currentGeneration: waiting.generation,
      relation,
      relativeGeneration: relative.generation,
    });
  }

  private async createProfileWithAuditInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    input: CreateUnlinkedProfileInput,
  ): Promise<MemberProfile> {
    const created = await this.profileService.createUnlinkedProfile(input, tx);
    await this.audit.log({
      actorId,
      action: 'CREATE_PROFILE',
      entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
      entityId: created.id,
      before: null,
      after: created,
      tx,
    });
    return created;
  }

  // ───────── ROUTING, PERMISSIONS & DEDUP HELPERS ─────────

  private isClanHeadDeathRequest(req: Pick<ProfileUpdateRequest, 'type' | 'proposed'>): boolean {
    return (
      req.type === ProfileRequestType.MARK_DECEASED &&
      Boolean(
        req.proposed &&
          typeof req.proposed === 'object' &&
          !Array.isArray(req.proposed) &&
          (req.proposed as Record<string, unknown>).targetIsClanHead === true,
      )
    );
  }

  private async listActiveBranchHeadsExcludingInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    excludeAccountIds: Array<string | null | undefined>,
  ): Promise<string[]> {
    const excluded = Array.from(
      new Set(excludeAccountIds.filter((id): id is string => Boolean(id))),
    );
    const now = new Date();
    const rows = await tx.roleAssignment.findMany({
      where: {
        clanId,
        type: RoleType.BRANCH_HEAD,
        branchId: { not: null },
        account: { status: AccountStatus.ACTIVE },
        ...(excluded.length > 0 ? { accountId: { notIn: excluded } } : {}),
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { accountId: true },
    });
    return Array.from(new Set(rows.map((r) => r.accountId)));
  }

  private async resolveRoutingInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    requesterId: string,
    affectedBranchIds: Array<string | null>,
    targetAccountId: string | null = null,
    targetIsClanHead = false,
  ): Promise<ProfileUpdateRequestRouting> {
    if (targetIsClanHead) {
      return {
        clanId,
        branchId: null,
        routedToRole: RoleType.BRANCH_HEAD,
        escalated: false,
        escalationReason: null,
      };
    }

    if (affectedBranchIds.length === 0 || affectedBranchIds.some((id) => id === null)) {
      return {
        clanId,
        branchId: null,
        routedToRole: RoleType.CLAN_HEAD,
        escalated: true,
        escalationReason: 'CLAN_LEVEL_PROFILE',
      };
    }

    const distinctBranches = Array.from(new Set(affectedBranchIds as string[]));
    if (distinctBranches.length > 1) {
      return {
        clanId,
        branchId: null,
        routedToRole: RoleType.CLAN_HEAD,
        escalated: true,
        escalationReason: 'CROSS_BRANCH',
      };
    }

    const singleBranchId = distinctBranches[0];
    const now = new Date();
    const activeBranchHeads = await tx.roleAssignment.findMany({
      where: {
        clanId,
        branchId: singleBranchId,
        type: RoleType.BRANCH_HEAD,
        // Trưởng chi bị khóa tài khoản không duyệt được, nên không giữ yêu cầu ở cấp chi
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { accountId: true },
    });

    if (activeBranchHeads.length === 0) {
      return {
        clanId,
        branchId: null,
        routedToRole: RoleType.CLAN_HEAD,
        escalated: true,
        escalationReason: 'NO_ACTIVE_BRANCH_HEAD',
      };
    }

    const hasOtherBranchHead = activeBranchHeads.some((r) => r.accountId !== requesterId);
    if (!hasOtherBranchHead) {
      return {
        clanId,
        branchId: null,
        routedToRole: RoleType.CLAN_HEAD,
        escalated: true,
        escalationReason: 'REQUESTER_IS_BRANCH_HEAD',
      };
    }

    if (targetAccountId) {
      // Kiểm tra vai trò BRANCH_HEAD trên toàn clanId (khớp với bước kiểm tra ở approveRequest)
      // để tránh định tuyến nhầm vào chi khác rồi bị 403 lúc phê duyệt.
      const targetBranchHeadRole = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          accountId: targetAccountId,
          type: RoleType.BRANCH_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: { id: true },
      });
      if (targetBranchHeadRole) {
        return {
          clanId,
          branchId: null,
          routedToRole: RoleType.CLAN_HEAD,
          escalated: true,
          escalationReason: 'TARGET_IS_BRANCH_HEAD',
        };
      }
    }

    return {
      clanId,
      branchId: singleBranchId,
      routedToRole: RoleType.BRANCH_HEAD,
      escalated: false,
      escalationReason: null,
    };
  }

  /**
   * Yêu cầu do chính Trưởng họ đang đăng nhập gửi, thuộc cấp toàn họ hoặc thuộc chi không còn Trưởng
   * chi nào duyệt được: cần một Trưởng chi duyệt thay.
   */
  private isOwnRequestNeedingProxy(
    user: AuthUser,
    req: Pick<ProfileUpdateRequest, 'clanId' | 'branchId' | 'requesterId' | 'type' | 'proposed'>,
    staffedBranchIds: ReadonlyArray<string | null> = [],
  ): boolean {
    return (
      (req.branchId === null || !staffedBranchIds.includes(req.branchId)) &&
      req.requesterId === user.id &&
      this.policy.isClanHead(user, req.clanId) &&
      !this.isClanHeadDeathRequest(req)
    );
  }

  private async buildStoredRoutings(
    user: AuthUser,
    clanId: string,
    proxy: ClanHeadApprovalProxy,
    requests: ProfileUpdateRequest[],
  ): Promise<ProfileUpdateRequestRouting[]> {
    const mayWait = requests.some(
      (req) => req.status === RequestStatus.PENDING && this.isOwnRequestNeedingProxy(user, req),
    );
    const reviewers = mayWait
      ? await this.prisma.roleAssignment.findMany({
          where: {
            clanId,
            type: RoleType.BRANCH_HEAD,
            accountId: { not: user.id },
            account: { status: AccountStatus.ACTIVE },
            OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
          },
          select: { accountId: true, branchId: true },
        })
      : [];
    const staffedBranchIds = reviewers.map((role) => role.branchId);
    return Promise.all(
      requests.map(async (req) => {
        const routing = this.buildStoredRouting(req);
        if (
          req.status === RequestStatus.PENDING &&
          this.isOwnRequestNeedingProxy(user, req, staffedBranchIds)
        ) {
          const targetAccountId = await this.findDeathTargetAccountId(this.prisma, req);
          return {
            ...routing,
            routedToRole: RoleType.BRANCH_HEAD,
            noReviewer: !reviewers.some((role) => role.accountId !== targetAccountId),
          };
        }
        return this.isProxied(proxy, req)
          ? { ...routing, routedToRole: RoleType.BRANCH_HEAD }
          : routing;
      }),
    );
  }

  /** Tài khoản của người được báo mất; người này không được tự duyệt hay từ chối (BR-12). */
  private async findDeathTargetAccountId(
    db: Prisma.TransactionClient,
    req: Pick<ProfileUpdateRequest, 'clanId' | 'type' | 'subjectId'>,
  ): Promise<string | null> {
    if (req.type !== ProfileRequestType.MARK_DECEASED || !req.subjectId) return null;
    const subject = await db.memberProfile.findUnique({ where: { id: req.subjectId } });
    return subject && subject.clanId === req.clanId
      ? this.resolveLinkedAccountIdInTx(db, req.clanId, subject)
      : null;
  }

  private buildStoredRouting(req: ProfileUpdateRequest): ProfileUpdateRequestRouting {
    if (this.isClanHeadDeathRequest(req)) {
      return {
        clanId: req.clanId,
        branchId: null,
        routedToRole: RoleType.BRANCH_HEAD,
        escalated: false,
        escalationReason: null,
      };
    }
    return {
      clanId: req.clanId,
      branchId: req.branchId,
      routedToRole: req.branchId ? RoleType.BRANCH_HEAD : RoleType.CLAN_HEAD,
      escalated: req.branchId === null,
      escalationReason: null,
    };
  }

  private getManagedBranchIds(user: AuthUser, clanId: string): string[] {
    return user.roles
      .filter((r) => r.type === RoleType.BRANCH_HEAD && r.clanId === clanId && r.branchId)
      .map((r) => r.branchId as string);
  }

  private canReviewScope(user: AuthUser, req: ProfileUpdateRequest): boolean {
    if (this.isClanHeadDeathRequest(req)) {
      return (
        this.getManagedBranchIds(user, req.clanId).length > 0 &&
        !this.policy.isClanHead(user, req.clanId)
      );
    }
    if (this.policy.isClanHead(user, req.clanId)) {
      return true;
    }
    if (req.branchId && this.policy.isBranchHead(user, req.branchId)) {
      return true;
    }
    return false;
  }

  /** Yêu cầu của Trưởng họ mà người dùng được duyệt thay; báo mất Trưởng họ có quy tắc riêng (UC-14). */
  private isProxied(proxy: ClanHeadApprovalProxy, req: ProfileUpdateRequest): boolean {
    return !this.isClanHeadDeathRequest(req) && proxy.covers(req);
  }

  /** Người duyệt thay xem được khi đang chờ, hoặc khi chính mình đã xử lý. */
  private proxyViewWhere(proxy: ClanHeadApprovalProxy): Prisma.ProfileUpdateRequestWhereInput[] {
    return [
      ...proxy.requesters.map(({ requesterId, staffedBranchIds }) => ({
        status: RequestStatus.PENDING,
        requesterId,
        OR: [{ branchId: null }, { branchId: { notIn: staffedBranchIds } }],
      })),
      { decision: { is: { approverId: proxy.userId } } },
    ];
  }

  private assertCanViewRequest(
    user: AuthUser,
    req: ProfileUpdateRequest & { decision: Pick<ApprovalDecision, 'approverId'> | null },
    proxy: ClanHeadApprovalProxy,
  ): void {
    if (
      req.requesterId === user.id ||
      this.canReviewScope(user, req) ||
      (req.status === RequestStatus.PENDING && this.isProxied(proxy, req)) ||
      (proxy.isBranchHead && req.decision?.approverId === user.id)
    ) {
      return;
    }
    throw new ForbiddenException('Bạn không có quyền xem yêu cầu cập nhật phả hệ này');
  }

  /**
   * Kiểm quyền duyệt/từ chối trong transaction. Trả `true` khi người duyệt đang duyệt thay yêu cầu
   * của Trưởng họ (ADR-0010), quyền này được đọc lại từ CSDL và khóa cho đến khi ghi xong.
   */
  private async assertCanDecideInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    req: ProfileUpdateRequest,
  ): Promise<boolean> {
    if (!this.canReviewScope(user, req)) {
      const proxy = await ClanHeadApprovalProxy.loadForDecision(tx, user, req.clanId);
      if (this.isProxied(proxy, req)) return true;
    }
    this.assertCanReviewRequest(user, req);
    return false;
  }

  private assertCanReviewRequest(user: AuthUser, req: ProfileUpdateRequest): void {
    if (this.isClanHeadDeathRequest(req)) {
      if (
        this.getManagedBranchIds(user, req.clanId).length === 0 ||
        this.policy.isClanHead(user, req.clanId)
      ) {
        throw new ForbiddenException(
          'Yêu cầu ghi nhận qua đời của Trưởng họ thuộc thẩm quyền phê duyệt của Trưởng chi đương nhiệm',
        );
      }
      return;
    }
    if (req.branchId === null) {
      if (!this.policy.isClanHead(user, req.clanId)) {
        throw new ForbiddenException('Yêu cầu này thuộc thẩm quyền phê duyệt của Trưởng họ');
      }
      return;
    }

    this.policy.assertCanManageMember(user, req.clanId, req.branchId);
  }

  private assertApproverCanManageBranches(
    approver: AuthUser,
    clanId: string,
    branchIds: Array<string | null>,
  ): void {
    for (const branchId of branchIds) {
      this.policy.assertCanManageMember(approver, clanId, branchId);
    }
  }

  private async assertNoDuplicatePendingInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    check: PreparedRequestData['duplicateCheck'],
  ): Promise<void> {
    if (check.subjectId && check.types && check.types.length > 0) {
      const existing = await tx.profileUpdateRequest.findFirst({
        where: {
          clanId,
          subjectId: check.subjectId,
          status: RequestStatus.PENDING,
          type: { in: check.types },
        },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException(
          'Hồ sơ này đang có một yêu cầu cập nhật tương tự ở trạng thái chờ duyệt',
        );
      }
    }

    if (check.relationshipId) {
      const dup = await tx.profileUpdateRequest.findFirst({
        where: {
          clanId,
          status: RequestStatus.PENDING,
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: { path: ['relationshipId'], equals: check.relationshipId },
        },
        select: { id: true },
      });
      if (dup) {
        throw new ConflictException(
          'Quan hệ phả hệ này đang có một yêu cầu thay đổi ở trạng thái chờ duyệt',
        );
      }
    }

    if (check.relationshipPair) {
      const { type, fromId, toId } = check.relationshipPair;
      const pairConditions: Prisma.ProfileUpdateRequestWhereInput[] =
        type === RelationType.PARENT_CHILD
          ? [
              {
                type: ProfileRequestType.ADD_CHILD,
                subjectId: fromId,
                proposed: { path: ['targetProfileId'], equals: toId },
              },
              {
                type: ProfileRequestType.ADD_RELATIVE,
                AND: [
                  { proposed: { path: ['operation'], equals: 'CREATE_RELATIONSHIP' } },
                  { proposed: { path: ['relationship', 'type'], equals: type } },
                  { proposed: { path: ['relationship', 'fromId'], equals: fromId } },
                  { proposed: { path: ['relationship', 'toId'], equals: toId } },
                ],
              },
            ]
          : [
              {
                type: ProfileRequestType.ADD_SPOUSE,
                subjectId: fromId,
                proposed: { path: ['targetProfileId'], equals: toId },
              },
              {
                type: ProfileRequestType.ADD_SPOUSE,
                subjectId: toId,
                proposed: { path: ['targetProfileId'], equals: fromId },
              },
              {
                type: ProfileRequestType.ADD_RELATIVE,
                AND: [
                  { proposed: { path: ['operation'], equals: 'CREATE_RELATIONSHIP' } },
                  { proposed: { path: ['relationship', 'type'], equals: type } },
                  {
                    OR: [
                      {
                        AND: [
                          { proposed: { path: ['relationship', 'fromId'], equals: fromId } },
                          { proposed: { path: ['relationship', 'toId'], equals: toId } },
                        ],
                      },
                      {
                        AND: [
                          { proposed: { path: ['relationship', 'fromId'], equals: toId } },
                          { proposed: { path: ['relationship', 'toId'], equals: fromId } },
                        ],
                      },
                    ],
                  },
                ],
              },
            ];

      const dup = await tx.profileUpdateRequest.findFirst({
        where: {
          clanId,
          status: RequestStatus.PENDING,
          OR: pairConditions,
        },
        select: { id: true },
      });

      if (dup) {
        throw new ConflictException(
          'Quan hệ giữa hai hồ sơ này đang có một yêu cầu ở trạng thái chờ duyệt',
        );
      }
    }
  }

  // ───────── FIELD NORMALIZATION & SNAPSHOT HELPERS ─────────

  private resolveRelativeOperation(raw: Record<string, unknown>): RelativeOperation {
    if (raw.operation !== undefined) {
      if (
        raw.operation === 'CREATE_PROFILE' ||
        raw.operation === 'CREATE_RELATIONSHIP' ||
        raw.operation === 'UPDATE_RELATIONSHIP' ||
        raw.operation === 'DEACTIVATE_RELATIONSHIP' ||
        raw.operation === 'RECORD_DIVORCE' ||
        raw.operation === 'RESTORE_MARRIAGE'
      ) {
        return raw.operation;
      }
      throw new BadRequestException(
        'operation phải là CREATE_PROFILE, CREATE_RELATIONSHIP, UPDATE_RELATIONSHIP, DEACTIVATE_RELATIONSHIP, RECORD_DIVORCE hoặc RESTORE_MARRIAGE',
      );
    }

    if (raw.relationship && typeof raw.relationship === 'object') {
      return 'CREATE_RELATIONSHIP';
    }
    if (raw.relationshipId) {
      return raw.startDate !== undefined ? 'UPDATE_RELATIONSHIP' : 'DEACTIVATE_RELATIONSHIP';
    }
    return 'CREATE_PROFILE';
  }

  private normalizeCreateProfilePayload(raw: Record<string, unknown>): NormalizedProfilePayload {
    if (typeof raw.fullName !== 'string' || raw.fullName.trim().length === 0) {
      throw new BadRequestException('Họ tên thành viên không được để trống');
    }
    const fullName = raw.fullName.trim();
    if (fullName.length > 120) {
      throw new BadRequestException('Họ tên thành viên không được vượt quá 120 ký tự');
    }
    if (!isValidPersonName(fullName)) {
      throw new BadRequestException(PERSON_NAME_INVALID_MESSAGE);
    }

    if (typeof raw.gender !== 'string' || !VALID_GENDERS.has(raw.gender)) {
      throw new BadRequestException('Giới tính không hợp lệ');
    }
    const gender = raw.gender as Gender;

    let branchId: string | null | undefined = undefined;
    if (raw.branchId !== undefined) {
      branchId = raw.branchId === null ? null : this.readRequiredUuid(raw.branchId, 'branchId');
    }

    const status =
      raw.status === undefined ? MemberStatus.ALIVE : this.readAllowedProfileStatus(raw.status);
    const birthDate = this.readOptionalIsoString(raw.birthDate, 'Ngày sinh');
    const deathDate = this.readOptionalIsoString(raw.deathDate, 'Ngày mất');
    const deathCalendar = this.readOptionalCalendar(raw.deathCalendar);
    const generation = this.readOptionalGeneration(raw.generation);
    const bio = this.readOptionalBio(raw.bio);
    let portraitMediaId: string | null | undefined = undefined;
    if (raw.portraitMediaId !== undefined) {
      portraitMediaId =
        raw.portraitMediaId === null
          ? null
          : this.readRequiredUuid(raw.portraitMediaId, 'portraitMediaId');
    }

    const parsedBirth = parseOptionalDate(birthDate, 'Ngày sinh') ?? null;
    const parsedDeath = parseOptionalDate(deathDate, 'Ngày mất') ?? null;
    this.validateProfileDatesAndStatus(status, parsedBirth, parsedDeath, deathCalendar ?? null);

    return {
      ...(branchId !== undefined ? { branchId } : {}),
      fullName,
      gender,
      ...(birthDate !== undefined ? { birthDate } : {}),
      ...(deathDate !== undefined ? { deathDate } : {}),
      ...(deathCalendar !== undefined ? { deathCalendar } : {}),
      status,
      ...(generation !== undefined ? { generation } : {}),
      ...(bio !== undefined ? { bio } : {}),
      ...(portraitMediaId !== undefined ? { portraitMediaId } : {}),
    };
  }

  private normalizeEditProfilePayload(raw: Record<string, unknown>): NormalizedEditProfilePayload {
    const allowedKeys = new Set([
      'expectedUpdatedAt',
      'branchId',
      'fullName',
      'gender',
      'birthDate',
      'deathDate',
      'deathCalendar',
      'status',
      'generation',
      'bio',
      'portraitMediaId',
    ]);
    for (const key of Object.keys(raw)) {
      if (!allowedKeys.has(key)) {
        throw new BadRequestException(`Trường đề nghị chỉnh sửa không hợp lệ: ${key}`);
      }
    }

    const result: NormalizedEditProfilePayload = {};
    let hasMutationField = false;

    if (raw.expectedUpdatedAt !== undefined) {
      result.expectedUpdatedAt =
        this.readOptionalIsoString(raw.expectedUpdatedAt, 'expectedUpdatedAt') ?? undefined;
    }
    if (raw.branchId !== undefined) {
      result.branchId =
        raw.branchId === null ? null : this.readRequiredUuid(raw.branchId, 'branchId');
      hasMutationField = true;
    }
    if (raw.fullName !== undefined) {
      if (typeof raw.fullName !== 'string' || raw.fullName.trim().length === 0) {
        throw new BadRequestException('Họ tên thành viên không được để trống');
      }
      if (raw.fullName.trim().length > 120) {
        throw new BadRequestException('Họ tên thành viên không được vượt quá 120 ký tự');
      }
      if (!isValidPersonName(raw.fullName)) {
        throw new BadRequestException(PERSON_NAME_INVALID_MESSAGE);
      }
      result.fullName = raw.fullName.trim();
      hasMutationField = true;
    }
    if (raw.gender !== undefined) {
      if (typeof raw.gender !== 'string' || !VALID_GENDERS.has(raw.gender)) {
        throw new BadRequestException('Giới tính không hợp lệ');
      }
      result.gender = raw.gender as Gender;
      hasMutationField = true;
    }
    if (raw.birthDate !== undefined) {
      result.birthDate = this.readOptionalIsoString(raw.birthDate, 'Ngày sinh') ?? null;
      hasMutationField = true;
    }
    if (raw.deathDate !== undefined) {
      result.deathDate = this.readOptionalIsoString(raw.deathDate, 'Ngày mất') ?? null;
      hasMutationField = true;
    }
    if (raw.deathCalendar !== undefined) {
      result.deathCalendar = this.readOptionalCalendar(raw.deathCalendar) ?? null;
      hasMutationField = true;
    }
    if (raw.status !== undefined) {
      result.status = this.readAllowedProfileStatus(raw.status);
      hasMutationField = true;
    }
    if (raw.generation !== undefined) {
      result.generation = this.readOptionalGeneration(raw.generation) ?? null;
      hasMutationField = true;
    }
    if (raw.bio !== undefined) {
      result.bio = this.readOptionalBio(raw.bio) ?? null;
      hasMutationField = true;
    }
    if (raw.portraitMediaId !== undefined) {
      result.portraitMediaId =
        raw.portraitMediaId === null
          ? null
          : this.readRequiredUuid(raw.portraitMediaId, 'portraitMediaId');
      hasMutationField = true;
    }

    if (!hasMutationField) {
      throw new BadRequestException('Vui lòng cung cấp ít nhất một trường cần cập nhật cho hồ sơ');
    }

    return result;
  }

  private async requireActiveProfileInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    profileId: string | undefined,
    fieldName: string,
  ): Promise<MemberProfile> {
    const id = this.readRequiredUuid(profileId, fieldName);
    const profile = await tx.memberProfile.findUnique({ where: { id } });
    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ');
    }
    if (profile.status === MemberStatus.REMOVED) {
      throw new BadRequestException('Không thể thực hiện yêu cầu trên hồ sơ đã xóa mềm');
    }
    return profile;
  }

  private async requireProfileForApprovalInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    profileId: string | null,
  ): Promise<MemberProfile> {
    if (!profileId) {
      throw new BadRequestException('Yêu cầu thiếu thông tin hồ sơ đối tượng (subjectId)');
    }
    const profile = await tx.memberProfile.findUnique({ where: { id: profileId } });
    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên trong dòng họ');
    }
    return profile;
  }

  private async assertBranchExistsInClan(
    tx: Prisma.TransactionClient,
    clanId: string,
    branchId: string,
  ): Promise<void> {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || branch.clanId !== clanId) {
      throw new BadRequestException('Chi được chọn không tồn tại trong dòng họ');
    }
  }

  private async resolveLinkedAccountIdInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    profile: MemberProfile,
  ): Promise<string | null> {
    if (profile.accountId) return profile.accountId;
    const link = await tx.accountProfileLink.findFirst({
      where: { profileId: profile.id, clanId },
      select: { accountId: true },
    });
    return link?.accountId ?? null;
  }

  private async isActiveClanHeadInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    accountId: string,
  ): Promise<boolean> {
    const headRole = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        accountId,
        type: RoleType.CLAN_HEAD,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
    });
    return Boolean(headRole);
  }

  private async assertNotActiveClanHeadInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    linkedAccountId: string | null,
    message: string,
  ): Promise<void> {
    if (linkedAccountId && (await this.isActiveClanHeadInTx(tx, clanId, linkedAccountId))) {
      throw new BadRequestException(message);
    }
  }

  private resolveBaseUpdatedAt(subject: MemberProfile, provided?: string): string {
    const actualIso = subject.updatedAt.toISOString();
    if (!provided) return actualIso;

    const parsed = new Date(provided);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('expectedUpdatedAt không hợp lệ');
    }
    if (parsed.getTime() !== subject.updatedAt.getTime()) {
      throw new ConflictException(
        'Hồ sơ đã bị thay đổi bởi một phiên làm việc khác, vui lòng tải lại trước khi gửi đề nghị',
      );
    }
    return actualIso;
  }

  private extractExpectedUpdatedAt(
    before: Record<string, unknown> | null,
    proposed: Record<string, unknown>,
  ): Date {
    const raw =
      (typeof proposed.expectedUpdatedAt === 'string' ? proposed.expectedUpdatedAt : null) ??
      (typeof before?.updatedAt === 'string' ? before.updatedAt : null);
    if (!raw) {
      throw new BadRequestException('Yêu cầu thiếu thông tin phiên bản cơ sở (expectedUpdatedAt)');
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Phiên bản cơ sở (expectedUpdatedAt) không hợp lệ');
    }
    return parsed;
  }

  private async resolveViewerContextInTx(
    db: Prisma.TransactionClient | PrismaService,
    user: AuthUser,
    clanId: string,
  ): Promise<ProfileViewerContext> {
    const viewerProfileId =
      user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? user.profileId ?? null;
    const viewerProfile = viewerProfileId
      ? await db.memberProfile.findUnique({
          where: { id: viewerProfileId },
          select: { id: true, branchId: true },
        })
      : null;

    return {
      user,
      clanId,
      viewerBranchId: viewerProfile?.branchId ?? null,
      policy: this.policy,
    };
  }

  /**
   * Lọc lại trường `before` (`birthDate`, `bio` và ẩn danh nếu hồ sơ đã `REMOVED`) trên danh sách/chi tiết
   * yêu cầu cập nhật phả hệ theo quyền hiện hành của `viewerUser` dựa trên `PrivacySetting` trong DB.
   * Tránh rò rỉ dữ liệu `PRIVATE` / `BRANCH` khi chủ hồ sơ hoặc Trưởng họ tạo đề nghị rồi Trưởng chi đọc lại từ hàng đợi.
   */
  private async sanitizeRequestsBeforeForViewer<T extends ProfileUpdateRequest>(
    db: Prisma.TransactionClient | PrismaService,
    clanId: string,
    viewerUser: AuthUser,
    requests: readonly T[],
  ): Promise<T[]> {
    const NESTED_SNAPSHOT_KEYS = ['subject', 'targetProfile', 'fromProfile', 'toProfile'] as const;
    const collectedProfileIds = new Set<string>();

    for (const r of requests) {
      if (r.before === null || typeof r.before !== 'object' || Array.isArray(r.before)) continue;
      if (r.subjectId) collectedProfileIds.add(r.subjectId);
      const beforeObj = r.before as Record<string, unknown>;
      for (const key of NESTED_SNAPSHOT_KEYS) {
        const nested = beforeObj[key];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          const nestedId = (nested as Record<string, unknown>).id;
          if (typeof nestedId === 'string' && nestedId.length > 0) {
            collectedProfileIds.add(nestedId);
          }
        }
      }
      const beforeRel = beforeObj.relationship;
      if (beforeRel && typeof beforeRel === 'object' && !Array.isArray(beforeRel)) {
        const relObj = beforeRel as Record<string, unknown>;
        for (const idKey of ['fromId', 'toId'] as const) {
          const endpointId = relObj[idKey];
          if (typeof endpointId === 'string' && endpointId.length > 0) {
            collectedProfileIds.add(endpointId);
          }
        }
      }
    }

    const subjectIds = Array.from(collectedProfileIds);
    if (subjectIds.length === 0) {
      return [...requests];
    }

    const [viewer, subjects, privacies] = await Promise.all([
      this.resolveViewerContextInTx(db, viewerUser, clanId),
      db.memberProfile.findMany({
        where: { id: { in: subjectIds }, clanId },
      }),
      db.privacySetting.findMany({
        where: { profileId: { in: subjectIds } },
      }),
    ]);

    const subjectMap = new Map(subjects.map((s) => [s.id, s]));
    const privacyMap = new Map(privacies.map((p) => [p.profileId, p]));
    const viewerIsClanHead = this.policy.isClanHead(viewerUser, clanId);

    const sanitizeSnapshotObject = (
      rawSnapshot: Record<string, unknown>,
      profileId: string,
    ): Record<string, unknown> => {
      const next: Record<string, unknown> = { ...rawSnapshot };
      const subject = subjectMap.get(profileId);

      if (!subject || subject.status === MemberStatus.REMOVED) {
        if ('fullName' in next) next.fullName = ANONYMOUS_PROFILE_NAME;
        if ('gender' in next) next.gender = null;
        if ('birthDate' in next) next.birthDate = null;
        if ('deathDate' in next) next.deathDate = null;
        if ('deathCalendar' in next) next.deathCalendar = null;
        if ('bio' in next) next.bio = null;
        if ('portraitMediaId' in next) next.portraitMediaId = null;
        return next;
      }

      const isOwner = isProfileOwner(subject, viewerUser);
      if (!isOwner && !viewerIsClanHead) {
        const privacy = privacyMap.get(subject.id) ?? null;
        const hasPrivacyOwner = subject.accountId !== null || privacy !== null;
        if (hasPrivacyOwner) {
          const scopes = mapPrivacySettingsDto(subject.id, privacy);
          if (
            'birthDate' in next &&
            !canViewerSeeScope(scopes.birthDateScope, subject.branchId, false, viewer).allowed
          ) {
            next.birthDate = null;
          }
          if (
            'bio' in next &&
            !canViewerSeeScope(scopes.bioScope, subject.branchId, false, viewer).allowed
          ) {
            next.bio = null;
          }
          if (
            'portraitMediaId' in next &&
            !canViewerSeeScope(scopes.avatarScope, subject.branchId, false, viewer).allowed
          ) {
            next.portraitMediaId = null;
          }
        }
      }

      return next;
    };

    /**
     * Giá trị đề nghị của trường riêng tư mà người xem không được thấy cũng phải bỏ, như lúc duyệt.
     * Chính chủ tự gửi thì giữ nguyên, kể cả khi Trưởng chi chi khác duyệt thay Trưởng họ: người duyệt
     * phải thấy giá trị mình đang duyệt. Giá trị hiện tại trong `before` vẫn bị che (ADR-0010).
     */
    const sanitizeProposed = (req: T): T => {
      const subject = req.subjectId ? subjectMap.get(req.subjectId) : undefined;
      const proposed = req.proposed;
      if (
        req.type !== ProfileRequestType.EDIT_PROFILE ||
        !subject ||
        viewerIsClanHead ||
        isProfileOwner(subject, viewerUser) ||
        req.requesterId === viewerUser.id ||
        req.requesterId === subject.accountId ||
        !proposed ||
        typeof proposed !== 'object' ||
        Array.isArray(proposed)
      ) {
        return req;
      }
      const privacy = privacyMap.get(subject.id) ?? null;
      if (subject.accountId === null && privacy === null) return req;
      const scopes = mapPrivacySettingsDto(subject.id, privacy);
      const next: Record<string, unknown> = { ...(proposed as Record<string, unknown>) };
      for (const [field, scope] of [
        ['birthDate', scopes.birthDateScope],
        ['bio', scopes.bioScope],
        ['portraitMediaId', scopes.avatarScope],
      ] as const) {
        if (field in next && !canViewerSeeScope(scope, subject.branchId, false, viewer).allowed) {
          delete next[field];
        }
      }
      return { ...req, proposed: next as Prisma.JsonValue };
    };

    return requests.map((original) => {
      const req = sanitizeProposed(original);
      if (req.before === null || typeof req.before !== 'object' || Array.isArray(req.before)) {
        return req;
      }

      const beforeObj = req.before as Record<string, unknown>;
      let nextBefore: Record<string, unknown> = req.subjectId
        ? sanitizeSnapshotObject(beforeObj, req.subjectId)
        : { ...beforeObj };

      for (const key of NESTED_SNAPSHOT_KEYS) {
        const nested = nextBefore[key];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          const nestedObj = nested as Record<string, unknown>;
          const nestedId =
            typeof nestedObj.id === 'string' && nestedObj.id.length > 0
              ? nestedObj.id
              : req.subjectId;
          if (nestedId) {
            nextBefore = {
              ...nextBefore,
              [key]: sanitizeSnapshotObject(nestedObj, nestedId),
            };
          }
        }
      }

      const relSnapshot = nextBefore.relationship;
      if (relSnapshot && typeof relSnapshot === 'object' && !Array.isArray(relSnapshot)) {
        const relObj = relSnapshot as Record<string, unknown>;
        const hasRemovedEndpoint = (['fromId', 'toId'] as const).some((idKey) => {
          const endpointId = relObj[idKey];
          if (typeof endpointId !== 'string' || endpointId.length === 0) return false;
          const endpoint = subjectMap.get(endpointId);
          return !endpoint || endpoint.status === MemberStatus.REMOVED;
        });
        if (hasRemovedEndpoint && ('endReason' in relObj || 'endDate' in relObj)) {
          const maskedRel: Record<string, unknown> = { ...relObj };
          if ('endReason' in maskedRel) maskedRel.endReason = null;
          if ('endDate' in maskedRel) maskedRel.endDate = null;
          nextBefore = { ...nextBefore, relationship: maskedRel };
        }
      }

      return { ...req, before: nextBefore as Prisma.JsonValue };
    });
  }

  private async evaluateSubjectFieldAccessInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    subject: MemberProfile,
    actor: AuthUser,
  ): Promise<{ canSeeBirthDate: boolean; canSeeBio: boolean; canSeePortrait: boolean }> {
    const isOwner = isProfileOwner(subject, actor);
    if (isOwner || this.policy.isClanHead(actor, clanId)) {
      return { canSeeBirthDate: true, canSeeBio: true, canSeePortrait: true };
    }

    const privacy = await tx.privacySetting.findUnique({ where: { profileId: subject.id } });
    const hasPrivacyOwner = subject.accountId !== null || privacy !== null;
    if (!hasPrivacyOwner) {
      return { canSeeBirthDate: true, canSeeBio: true, canSeePortrait: true };
    }

    const viewer = await this.resolveViewerContextInTx(tx, actor, clanId);
    const scopes = mapPrivacySettingsDto(subject.id, privacy);
    return {
      canSeeBirthDate: canViewerSeeScope(scopes.birthDateScope, subject.branchId, false, viewer)
        .allowed,
      canSeeBio: canViewerSeeScope(scopes.bioScope, subject.branchId, false, viewer).allowed,
      canSeePortrait: canViewerSeeScope(scopes.avatarScope, subject.branchId, false, viewer)
        .allowed,
    };
  }

  private async snapshotProfileForViewerInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    subject: MemberProfile,
    actor: AuthUser,
  ): Promise<Record<string, unknown>> {
    const snapshot = this.snapshotProfile(subject);
    const { canSeeBirthDate, canSeeBio, canSeePortrait } = await this.evaluateSubjectFieldAccessInTx(
      tx,
      clanId,
      subject,
      actor,
    );
    if (!canSeeBirthDate) {
      snapshot.birthDate = null;
    }
    if (!canSeeBio) {
      snapshot.bio = null;
    }
    if (!canSeePortrait) {
      snapshot.portraitMediaId = null;
    }
    return snapshot;
  }

  private async maskProfileForViewerInTx(
    tx: Prisma.TransactionClient,
    profile: MemberProfile,
    viewer: ProfileViewerContext,
  ): Promise<MemberProfile> {
    if (profile.status === MemberStatus.REMOVED) {
      return {
        ...profile,
        fullName: ANONYMOUS_PROFILE_NAME,
        phone: null,
        email: null,
        address: null,
        hometown: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        bio: null,
        portraitMediaId: null,
        accountId: null,
      };
    }

    const privacy = await tx.privacySetting.findUnique({ where: { profileId: profile.id } });
    const isOwner = isProfileOwner(profile, viewer.user);
    const personalFields = buildPersonalFields({ ...profile, privacy }, isOwner, viewer);

    return {
      ...profile,
      phone: personalFields.phone.value,
      email: personalFields.email.value,
      address: personalFields.address.value,
      hometown: personalFields.hometown.value,
      birthDate: personalFields.birthDate.isPrivate ? null : profile.birthDate,
      bio: personalFields.bio.value,
      portraitMediaId: personalFields.portraitMediaId.value,
    };
  }

  private snapshotProfile(profile: MemberProfile): Record<string, unknown> {
    return {
      id: profile.id,
      clanId: profile.clanId,
      branchId: profile.branchId,
      fullName: profile.fullName,
      gender: profile.gender,
      bio: profile.bio,
      birthDate: profile.birthDate ? profile.birthDate.toISOString() : null,
      deathDate: profile.deathDate ? profile.deathDate.toISOString() : null,
      deathCalendar: profile.deathCalendar,
      status: profile.status,
      generation: profile.generation,
      portraitMediaId: profile.portraitMediaId ?? null,
      updatedAt: profile.updatedAt.toISOString(),
    };
  }

  private readRequiredUuid(value: unknown, fieldName: string): string {
    if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
      throw new BadRequestException(`${fieldName} phải là UUID hợp lệ`);
    }
    return value.trim();
  }

  private readOptionalIsoString(value: unknown, label: string): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(`${label} phải là chuỗi ngày ISO 8601 hợp lệ`);
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${label} không hợp lệ`);
    }
    return value.trim();
  }

  private readAllowedProfileStatus(value: unknown): MemberStatus {
    if (value === MemberStatus.ALIVE || value === MemberStatus.DECEASED) {
      return value;
    }
    throw new BadRequestException(
      'Trạng thái hồ sơ chỉ được là ALIVE hoặc DECEASED (muốn xóa mềm hãy dùng REMOVE_PROFILE)',
    );
  }

  private readOptionalCalendar(value: unknown): CalendarType | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string' || !VALID_CALENDARS.has(value)) {
      throw new BadRequestException('Loại lịch ngày mất phải là SOLAR hoặc LUNAR');
    }
    return value as CalendarType;
  }

  private readOptionalGeneration(value: unknown): number | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) {
      throw new BadRequestException('Đời / thế hệ phải là số nguyên từ 1 đến 50');
    }
    return value;
  }

  private readOptionalBio(value: unknown): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') {
      throw new BadRequestException('Tiểu sử phải là chuỗi văn bản');
    }
    const trimmed = value.trim();
    if (trimmed.length > 1000) {
      throw new BadRequestException('Tiểu sử không được vượt quá 1000 ký tự');
    }
    return trimmed || null;
  }

  private validateProfileDatesAndStatus(
    status: MemberStatus,
    birthDate: Date | null,
    deathDate: Date | null,
    deathCalendar: CalendarType | null = null,
  ): void {
    if (status === MemberStatus.ALIVE && deathDate !== null) {
      throw new BadRequestException('Hồ sơ còn sống (ALIVE) không thể có ngày mất');
    }
    if (status === MemberStatus.ALIVE && deathCalendar !== null) {
      throw new BadRequestException('Hồ sơ còn sống (ALIVE) không thể có loại lịch ngày mất');
    }
    if (deathDate && isDeathDateInFuture(deathDate, deathCalendar)) {
      throw new BadRequestException('Ngày mất không được lớn hơn ngày hiện tại');
    }
    if (birthDate && deathDate && isDeathBeforeBirth(birthDate, deathDate, deathCalendar)) {
      throw new BadRequestException('Ngày mất không được nhỏ hơn ngày sinh');
    }
  }

  private isSelfApprovalTriggerError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    const msg = err.message.toLowerCase();
    return msg.includes('br-12') || msg.includes('tu duyet');
  }

  private toJson(value: Record<string, unknown>): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
