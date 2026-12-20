import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberProfile,
  MemberStatus,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateProfileDto,
  FindDuplicateProfilesQueryDto,
  ListProfilesQueryDto,
  UpdateProfileDto,
} from './dto';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GENEALOGY_DOMAIN_EVENT_BUS,
  GenealogyDomainEventPublisher,
  MemberDeceasedEvent,
} from './death-record.events';
import {
  acquireProfileLifecycleLocks,
  assertDateNotFutureVietnam,
  AUDIT_ENTITY_TYPES,
  parseOptionalDate,
  parseStrictIsoDate,
  resolveMemberClanId,
  toUtcDateKey,
} from './genealogy.helpers';
import {
  mapProfileById,
  mapProfileDetail,
  mapProfileListItem,
  ProfileByIdDto,
  ProfileDetailDto,
  ProfileListItemDto,
  ProfilePrivacySource,
  ProfileRelationshipSource,
  ProfileViewerContext,
} from './profile-privacy.mapper';

export {
  ANONYMOUS_PROFILE_NAME,
  ProfileByIdDto,
  ProfileContactDto,
  ProfileDetailDto,
  ProfileEventItemDto,
  ProfileListItemDto,
  ProfileRelationItemDto,
  ProfileRelationsDto,
  SensitiveFieldDto,
  SensitiveFieldState,
} from './profile-privacy.mapper';

const RELATION_NODE_SELECT = {
  id: true,
  fullName: true,
  status: true,
  gender: true,
  generation: true,
  branchId: true,
  branch: { select: { name: true } },
} as const;

export interface CreateUnlinkedProfileInput {
  clanId: string;
  branchId?: string | null;
  fullName: string;
  gender: Gender;
  birthDate?: string | Date | null;
  deathDate?: string | Date | null;
  deathCalendar?: CalendarType | null;
  status?: MemberStatus;
  generation?: number | null;
  bio?: string | null;
  accountId?: string | null;
}

export interface ApplyDeathRecordInTxParams {
  clanId: string;
  profileId: string;
  actorId: string;
  deathDate: string;
  deathCalendar: CalendarType;
  burialPlace?: string | null;
  reason?: string | null;
  expectedUpdatedAt: Date;
}

export interface ApplyDeathRecordResult {
  profile: MemberProfile;
  lockedAccountId: string | null;
  revokedRoleIds: string[];
}

/**
 * Domain service managing MemberProfile lifecycle, branch-scoped RBAC, optimistic locking,
 * suspected duplicate checks (UC-10), soft-delete preservation (BR-13), and deceased account locking (BR-16).
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(GENEALOGY_DOMAIN_EVENT_BUS)
    private readonly domainEvents?: GenealogyDomainEventPublisher,
  ) {}

  /**
   * Creates an unlinked member profile (used directly in Sprint 1 and by JoinService B1-08 in Sprint 2).
   */
  async createUnlinkedProfile(
    input: CreateUnlinkedProfileInput,
    tx?: Prisma.TransactionClient,
  ): Promise<MemberProfile> {
    const db = tx ?? this.prisma;
    const status = input.status ?? MemberStatus.ALIVE;
    if (status === MemberStatus.REMOVED) {
      throw new BadRequestException('Không thể tạo hồ sơ ở trạng thái đã xóa');
    }

    const birthDate = this.coerceDate(input.birthDate, 'Ngày sinh') ?? null;
    const deathDate = this.coerceDate(input.deathDate, 'Ngày mất') ?? null;
    this.validateProfileDatesAndStatus(status, birthDate, deathDate);

    if (input.branchId) {
      await this.assertBranchBelongsToClan(db, input.clanId, input.branchId);
    }

    return db.memberProfile.create({
      data: {
        clanId: input.clanId,
        branchId: input.branchId ?? null,
        accountId: input.accountId ?? null,
        fullName: input.fullName.trim(),
        gender: input.gender,
        birthDate,
        deathDate,
        deathCalendar: status === MemberStatus.DECEASED ? (input.deathCalendar ?? null) : null,
        status,
        generation: input.generation ?? null,
        bio: input.bio?.trim() || null,
      },
    });
  }

  /**
   * Lists member profiles in the caller's clan using cursor pagination and optional filters (UC-17 / UI-12).
   * Áp dụng bộ lọc quyền riêng tư và ẩn danh cho từng hồ sơ (không rò rỉ SĐT/địa chỉ hay tên thật hồ sơ REMOVED).
   */
  async listProfiles(
    user: AuthUser,
    query: ListProfilesQueryDto,
  ): Promise<PaginatedResult<ProfileListItemDto>> {
    const clanId = resolveMemberClanId(this.policy, user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const search = query.search?.trim();

    if (search && query.status === MemberStatus.REMOVED) {
      throw new BadRequestException(
        'Không thể tìm kiếm theo tên trên hồ sơ đã xóa mềm (Khuyết danh)',
      );
    }

    const where: Prisma.MemberProfileWhereInput = {
      clanId,
      ...(query.branchId !== undefined ? { branchId: query.branchId } : {}),
      ...(query.generation !== undefined ? { generation: query.generation } : {}),
      ...(search
        ? {
            status: query.status !== undefined ? query.status : { not: MemberStatus.REMOVED },
          }
        : query.status !== undefined
          ? { status: query.status }
          : query.unlinkedOnly
            ? { status: { not: MemberStatus.REMOVED } }
            : {}),
      ...(query.unlinkedOnly ? { accountId: null, accountProfileLink: null } : {}),
      ...(search
        ? {
            fullName: {
              contains: search,
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [rows, viewer] = await Promise.all([
      this.prisma.memberProfile.findMany({
        where,
        include: {
          branch: { select: { name: true } },
          account: { select: { id: true, phone: true } },
          privacy: true,
        },
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.resolveViewerContext(user, clanId),
    ]);

    const hasMore = rows.length > limit;
    const rawItems = hasMore ? rows.slice(0, limit) : rows;
    const items = rawItems.map((item) => mapProfileListItem(item as ProfilePrivacySource, viewer));
    const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

    return { items, nextCursor };
  }

  /**
   * UC-10 suspected duplicate detection (Sequence Diagram Fig. 15 steps 7-10):
   * returns non-removed profiles in the same clan sharing the same full name (case-insensitive),
   * prioritizing profiles with matching birthDate when provided.
   */
  async findPotentialDuplicates(
    user: AuthUser,
    query: FindDuplicateProfilesQueryDto,
  ): Promise<MemberProfile[]> {
    const clanId = resolveMemberClanId(this.policy, user);
    const normalizedName = query.fullName.trim();
    const targetBirthDate = parseOptionalDate(query.birthDate, 'Ngày sinh') ?? null;
    const targetBirthKey = targetBirthDate ? toUtcDateKey(targetBirthDate) : null;
    const baseWhere: Prisma.MemberProfileWhereInput = {
      clanId,
      status: { not: MemberStatus.REMOVED },
      fullName: { equals: normalizedName, mode: 'insensitive' },
    };

    if (!targetBirthKey) {
      return this.prisma.memberProfile.findMany({
        where: {
          ...baseWhere,
          ...(query.excludeProfileId ? { id: { not: query.excludeProfileId } } : {}),
        },
        take: 10,
        orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }],
      });
    }

    const exactBirthDate = new Date(`${targetBirthKey}T00:00:00.000Z`);
    const exactMatches = await this.prisma.memberProfile.findMany({
      where: {
        ...baseWhere,
        birthDate: exactBirthDate,
        ...(query.excludeProfileId ? { id: { not: query.excludeProfileId } } : {}),
      },
      take: 10,
      orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }],
    });

    if (exactMatches.length >= 10) {
      return exactMatches;
    }

    const excludedIds = [
      ...(query.excludeProfileId ? [query.excludeProfileId] : []),
      ...exactMatches.map((m) => m.id),
    ];

    const otherMatches = await this.prisma.memberProfile.findMany({
      where: {
        ...baseWhere,
        ...(excludedIds.length > 0 ? { id: { notIn: excludedIds } } : {}),
      },
      take: 10 - exactMatches.length,
      orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }],
    });

    return [...exactMatches, ...otherMatches];
  }

  private async resolveViewerContext(
    user: AuthUser,
    clanId: string,
  ): Promise<ProfileViewerContext> {
    const viewerProfileId =
      user.profileId ??
      user.profileLinks?.find((link) => link.clanId === clanId)?.profileId ??
      null;
    const viewerProfile = viewerProfileId
      ? await this.prisma.memberProfile.findUnique({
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

  private async loadProfileWithRelations(
    user: AuthUser,
    profileId: string,
  ): Promise<{
    profile: ProfilePrivacySource;
    relationships: ProfileRelationshipSource[];
    viewer: ProfileViewerContext;
  }> {
    const clanId = resolveMemberClanId(this.policy, user);

    const [profile, viewer] = await Promise.all([
      this.prisma.memberProfile.findUnique({
        where: { id: profileId },
        include: {
          branch: { select: { name: true } },
          account: { select: { id: true, phone: true } },
          privacy: true,
        },
      }),
      this.resolveViewerContext(user, clanId),
    ]);

    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
    }

    const relationships = await this.prisma.relationship.findMany({
      where: {
        active: true,
        OR: [{ fromId: profile.id }, { toId: profile.id }],
        from: { clanId },
        to: { clanId },
      },
      select: {
        type: true,
        fromId: true,
        toId: true,
        from: { select: RELATION_NODE_SELECT },
        to: { select: RELATION_NODE_SELECT },
      },
    });

    return {
      profile: profile as ProfilePrivacySource,
      relationships: relationships as ProfileRelationshipSource[],
      viewer,
    };
  }

  /**
   * UC-18 (B3-03): Lấy hồ sơ thành viên theo ID kèm lọc quyền riêng tư (`PrivacySetting`),
   * ẩn danh hồ sơ `REMOVED` (BR-13) và danh sách quan hệ trực hệ (cha/mẹ, vợ/chồng, con).
   * Giữ nguyên `updatedAt` phục vụ optimistic locking.
   */
  async getProfileById(user: AuthUser, profileId: string): Promise<ProfileByIdDto> {
    const { profile, relationships, viewer } = await this.loadProfileWithRelations(user, profileId);
    return mapProfileById(profile, relationships, viewer);
  }

  /**
   * UC-17 / UC-18 (B3-03 / UI-10): Chi tiết hồ sơ trên ngăn kéo cây gia phả & tra cứu quan hệ.
   * Dùng chung bộ lọc `PrivacySetting` (chủ hồ sơ, Trưởng họ, Trưởng chi / cùng chi, khác chi)
   * và bảo toàn nút `REMOVED` theo BR-13.
   */
  async getProfileDetail(user: AuthUser, profileId: string): Promise<ProfileDetailDto> {
    const { profile, relationships, viewer } = await this.loadProfileWithRelations(user, profileId);
    return mapProfileDetail(profile, relationships, viewer);
  }

  /**
   * Creates a member profile directly within the caller's authorized branch scope (B2-03 / UC-10).
   */
  async createProfile(user: AuthUser, dto: CreateProfileDto): Promise<MemberProfile> {
    const clanId = resolveMemberClanId(this.policy, user);
    const targetBranchId = dto.branchId ?? null;
    this.policy.assertCanManageMember(user, clanId, targetBranchId);

    return this.prisma.$transaction(async (tx) => {
      const created = await this.createUnlinkedProfile(
        {
          clanId,
          branchId: targetBranchId,
          fullName: dto.fullName,
          gender: dto.gender,
          birthDate: dto.birthDate,
          deathDate: dto.deathDate,
          deathCalendar: dto.deathCalendar,
          status: dto.status ?? MemberStatus.ALIVE,
          generation: dto.generation ?? null,
          bio: dto.bio ?? null,
        },
        tx,
      );

      await this.audit.log({
        actorId: user.id,
        action: 'CREATE_PROFILE',
        entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
        entityId: created.id,
        before: null,
        after: created,
        tx,
      });

      return created;
    });
  }

  /**
   * Updates a member profile with branch-scope RBAC, optimistic locking (expectedUpdatedAt -> 409),
   * strict UC-14 lifecycle protection (blocks direct ALIVE <-> DECEASED transitions),
   * before/after audit logging, and post-commit `death_date_updated` event emission for DECEASED profiles.
   */
  async updateProfile(
    user: AuthUser,
    profileId: string,
    dto: UpdateProfileDto,
  ): Promise<MemberProfile> {
    const clanId = resolveMemberClanId(this.policy, user);
    const expectedUpdatedAt = new Date(dto.expectedUpdatedAt);
    if (Number.isNaN(expectedUpdatedAt.getTime())) {
      throw new BadRequestException('expectedUpdatedAt không hợp lệ');
    }

    const { before, after } = await this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [profileId]);

      const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
      if (!existing || existing.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
      }

      // Check branch scope before disclosing profile lifecycle state (prevents leaking REMOVED status).
      this.policy.assertCanManageMember(user, existing.clanId, existing.branchId);

      if (dto.branchId !== undefined && dto.branchId !== existing.branchId) {
        this.policy.assertCanManageMember(user, clanId, dto.branchId);
      }

      const updated = await this.applyProfileUpdateInTx(tx, {
        clanId,
        profileId,
        actorId: user.id,
        dto,
        expectedUpdatedAt,
        existing,
      });

      return { before: existing, after: updated };
    });

    // Đồng bộ lịch giỗ (UC-15 / B2-09) sau khi transaction commit nếu chỉnh sửa ngày mất trên hồ sơ DECEASED.
    if (
      before.status === MemberStatus.DECEASED &&
      after.status === MemberStatus.DECEASED &&
      after.deathDate
    ) {
      const prevDateKey = before.deathDate ? toUtcDateKey(before.deathDate) : null;
      const nextDateKey = toUtcDateKey(after.deathDate);
      const prevCal = before.deathCalendar ?? null;
      const nextCal = after.deathCalendar ?? CalendarType.SOLAR;
      if (prevDateKey !== nextDateKey || prevCal !== nextCal) {
        const event: MemberDeceasedEvent = {
          eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
          eventId: randomUUID(),
          clanId,
          branchId: after.branchId,
          profileId: after.id,
          fullName: after.fullName,
          deathDate: nextDateKey,
          deathCalendar: nextCal,
          previousDeathDate: prevDateKey,
          previousDeathCalendar: prevCal,
          requestId: null,
          approverId: user.id,
          approvedAt: after.updatedAt.toISOString(),
          lockedAccountId: null,
          revokedRoleIds: [],
        };
        this.domainEvents?.publishMemberDeceased(event);
      }
    }

    return after;
  }

  /**
   * Executes a profile update inside an existing Prisma transaction (reusable by Phase 2 UC-13).
   * Blocks direct `ALIVE -> DECEASED` (must use UC-14 `applyDeathRecordInTx`) and `DECEASED -> ALIVE`.
   */
  async applyProfileUpdateInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      profileId: string;
      actorId: string;
      dto: UpdateProfileDto;
      expectedUpdatedAt?: Date;
      existing?: MemberProfile;
    },
  ): Promise<MemberProfile> {
    const { clanId, profileId, actorId, dto } = params;
    const expectedUpdatedAt = params.expectedUpdatedAt ?? new Date(dto.expectedUpdatedAt);
    if (Number.isNaN(expectedUpdatedAt.getTime())) {
      throw new BadRequestException('expectedUpdatedAt không hợp lệ');
    }

    await acquireProfileLifecycleLocks(tx, [profileId]);

    const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
    if (!existing || existing.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
    }

    if (existing.status === MemberStatus.REMOVED) {
      throw new BadRequestException('Không thể chỉnh sửa hồ sơ đã xóa mềm');
    }

    const nextStatus = dto.status ?? existing.status;
    if (nextStatus === MemberStatus.REMOVED) {
      throw new BadRequestException(
        'Không thể xóa mềm hồ sơ qua cập nhật trực tiếp; vui lòng sử dụng thao tác xóa mềm',
      );
    }
    if (existing.status !== MemberStatus.DECEASED && nextStatus === MemberStatus.DECEASED) {
      throw new BadRequestException(
        'Không thể đánh dấu Đã mất trực tiếp qua cập nhật hồ sơ; vui lòng sử dụng quy trình ghi nhận qua đời (UC-14)',
      );
    }
    if (existing.status === MemberStatus.DECEASED && nextStatus === MemberStatus.ALIVE) {
      throw new BadRequestException(
        'Không thể chuyển ngược hồ sơ Đã mất sang trạng thái Còn sống (tài khoản liên kết đã bị khóa theo BR-06)',
      );
    }

    const branchChanged = dto.branchId !== undefined && dto.branchId !== existing.branchId;
    if (branchChanged && dto.branchId !== null && dto.branchId !== undefined) {
      await this.assertBranchBelongsToClan(tx, clanId, dto.branchId);
    }

    const linkedAccountId = branchChanged
      ? await this.resolveLinkedAccountIdInTx(tx, clanId, existing)
      : existing.accountId;

    const now = new Date();
    const parsedBirth = parseOptionalDate(dto.birthDate, 'Ngày sinh');
    let parsedDeath: Date | null | undefined;
    if (dto.deathDate === undefined) {
      parsedDeath = undefined;
    } else if (dto.deathDate === null) {
      parsedDeath = null;
    } else {
      parsedDeath = parseStrictIsoDate(dto.deathDate, 'Ngày mất');
      assertDateNotFutureVietnam(parsedDeath, 'Ngày mất');
    }

    const effectiveBirth = parsedBirth !== undefined ? parsedBirth : existing.birthDate;
    const effectiveDeath = parsedDeath !== undefined ? parsedDeath : existing.deathDate;

    this.validateProfileDatesAndStatus(nextStatus, effectiveBirth, effectiveDeath);

    const updateData: Prisma.MemberProfileUncheckedUpdateManyInput = {
      ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
      ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
      ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
      ...(parsedBirth !== undefined ? { birthDate: parsedBirth } : {}),
      ...(dto.deathDate !== undefined ? { deathDate: effectiveDeath } : {}),
      ...(nextStatus === MemberStatus.ALIVE
        ? { deathCalendar: null }
        : dto.deathCalendar !== undefined
          ? { deathCalendar: dto.deathCalendar }
          : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.generation !== undefined ? { generation: dto.generation } : {}),
      ...(dto.bio !== undefined ? { bio: dto.bio === null ? null : dto.bio.trim() || null } : {}),
    };

    const result = await tx.memberProfile.updateMany({
      where: {
        id: profileId,
        clanId,
        updatedAt: expectedUpdatedAt,
        status: { not: MemberStatus.REMOVED },
      },
      data: updateData,
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Hồ sơ đã bị thay đổi bởi một phiên làm việc khác, vui lòng tải lại trước khi lưu',
      );
    }

    if (linkedAccountId && branchChanged) {
      await tx.roleAssignment.updateMany({
        where: {
          clanId,
          accountId: linkedAccountId,
          type: RoleType.BRANCH_HEAD,
          ...(existing.branchId === null ? {} : { branchId: existing.branchId }),
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        data: { validTo: now },
      });
    }

    const after = await tx.memberProfile.findUniqueOrThrow({ where: { id: profileId } });

    await this.audit.log({
      actorId,
      action: 'UPDATE_PROFILE',
      entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
      entityId: profileId,
      before: existing,
      after,
      tx,
    });

    return after;
  }

  /**
   * UC-14 (B2-08): Áp dụng ghi nhận qua đời đã được phê duyệt bên trong một Prisma transaction duy nhất.
   * - Cập nhật `status = DECEASED`, `deathDate`, `deathCalendar` có kiểm tra khóa lạc quan & chống lặp.
   * - Giữ nguyên toàn bộ nút và quan hệ trên cây gia phả (BR-13).
   * - Khóa tài khoản liên kết (`Account.status = LOCKED`, BR-06 / FR-18) và thu hồi mọi vai trò đang giữ.
   * - Ghi đầy đủ `AuditLog` (`LOCK_ACCOUNT`, `REVOKE_ROLE_ON_DEATH`, `MARK_DECEASED`) trong cùng `tx`.
   */
  async applyDeathRecordInTx(
    tx: Prisma.TransactionClient,
    params: ApplyDeathRecordInTxParams,
  ): Promise<ApplyDeathRecordResult> {
    const {
      clanId,
      profileId,
      actorId,
      deathDate: rawDeathDate,
      deathCalendar,
      burialPlace = null,
      reason = null,
      expectedUpdatedAt,
    } = params;

    if (Number.isNaN(expectedUpdatedAt.getTime())) {
      throw new BadRequestException('expectedUpdatedAt không hợp lệ');
    }

    await acquireProfileLifecycleLocks(tx, [profileId]);

    const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
    if (!existing || existing.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
    }

    if (existing.status === MemberStatus.REMOVED) {
      throw new BadRequestException('Không thể ghi nhận qua đời cho hồ sơ đã xóa mềm');
    }

    if (existing.status === MemberStatus.DECEASED) {
      throw new ConflictException('Hồ sơ đã được ghi nhận qua đời trước đó');
    }

    const parsedDeathDate = parseStrictIsoDate(rawDeathDate, 'Ngày mất');
    assertDateNotFutureVietnam(parsedDeathDate, 'Ngày mất');
    this.validateProfileDatesAndStatus(MemberStatus.DECEASED, existing.birthDate, parsedDeathDate);

    const linkedAccountId = await this.resolveLinkedAccountIdInTx(tx, clanId, existing);
    const now = new Date();

    if (linkedAccountId) {
      const activeHeadRole = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          accountId: linkedAccountId,
          type: RoleType.CLAN_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });
      if (activeHeadRole) {
        throw new BadRequestException(
          'Không thể chuyển hồ sơ Trưởng họ đang đương nhiệm sang trạng thái Đã mất trước khi chuyển giao vai trò',
        );
      }
    }

    // Conditional update requiring ALIVE + expectedUpdatedAt prevents double death-recording races.
    const updateResult = await tx.memberProfile.updateMany({
      where: {
        id: profileId,
        clanId,
        updatedAt: expectedUpdatedAt,
        status: MemberStatus.ALIVE,
      },
      data: {
        status: MemberStatus.DECEASED,
        deathDate: parsedDeathDate,
        deathCalendar,
      },
    });

    if (updateResult.count === 0) {
      throw new ConflictException(
        'Hồ sơ đã bị thay đổi hoặc đã được ghi nhận qua đời bởi thao tác khác, vui lòng tải lại',
      );
    }

    let lockedAccountId: string | null = null;
    const revokedRoleIds: string[] = [];

    if (linkedAccountId) {
      // 1. Khóa tài khoản liên kết (BR-06 / FR-18) — có hiệu lực ngay ở request kế tiếp qua JwtAuthGuard (NFR-02).
      const lockResult = await tx.account.updateMany({
        where: {
          id: linkedAccountId,
          status: AccountStatus.ACTIVE,
        },
        data: { status: AccountStatus.LOCKED },
      });

      if (lockResult.count > 0) {
        lockedAccountId = linkedAccountId;
        await this.audit.log({
          actorId,
          action: 'LOCK_ACCOUNT',
          entityType: AUDIT_ENTITY_TYPES.ACCOUNT,
          entityId: linkedAccountId,
          before: { status: AccountStatus.ACTIVE },
          after: {
            status: AccountStatus.LOCKED,
            clanId,
            branchId: existing.branchId,
            triggerProfileId: profileId,
          },
          reason,
          tx,
        });
      }

      // 2. Thu hồi toàn bộ vai trò đang hiệu lực trong dòng họ (FR-18) và ghi AuditLog từng vai trò.
      const activeRoles = await tx.roleAssignment.findMany({
        where: {
          clanId,
          accountId: linkedAccountId,
          type: { not: RoleType.CLAN_HEAD },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });

      if (activeRoles.length > 0) {
        const activeRoleIds = activeRoles.map((r) => r.id);
        await tx.roleAssignment.updateMany({
          where: {
            id: { in: activeRoleIds },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
          },
          data: { validTo: now },
        });

        for (const role of activeRoles) {
          revokedRoleIds.push(role.id);
          await this.audit.log({
            actorId,
            action: 'REVOKE_ROLE_ON_DEATH',
            entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
            entityId: role.id,
            before: {
              type: role.type,
              clanId: role.clanId,
              branchId: role.branchId,
              accountId: role.accountId,
              validTo: role.validTo,
            },
            after: {
              type: role.type,
              clanId: role.clanId,
              branchId: role.branchId,
              accountId: role.accountId,
              validTo: now,
              triggerProfileId: profileId,
            },
            reason,
            tx,
          });
        }
      }
    }

    const after = await tx.memberProfile.findUniqueOrThrow({ where: { id: profileId } });

    await this.audit.log({
      actorId,
      action: 'MARK_DECEASED',
      entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
      entityId: profileId,
      before: existing,
      after: {
        ...after,
        ...(burialPlace ? { burialPlace } : {}),
        lockedAccountId,
        revokedRoleIds,
      },
      reason,
      tx,
    });

    return {
      profile: after,
      lockedAccountId,
      revokedRoleIds,
    };
  }

  /**
   * Soft-deletes a member profile (status = REMOVED), preserving its node and edges
   * so the family tree renders "Khuyết danh" without breaking ancestry (BR-13).
   */
  async softDeleteProfile(
    user: AuthUser,
    profileId: string,
    expectedUpdatedAtRaw?: string,
  ): Promise<MemberProfile> {
    const clanId = resolveMemberClanId(this.policy, user);
    let expectedUpdatedAt: Date | undefined;
    if (expectedUpdatedAtRaw !== undefined) {
      expectedUpdatedAt = new Date(expectedUpdatedAtRaw);
      if (Number.isNaN(expectedUpdatedAt.getTime())) {
        throw new BadRequestException('expectedUpdatedAt không hợp lệ');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [profileId]);

      const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
      if (!existing || existing.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
      }

      this.policy.assertCanManageMember(user, existing.clanId, existing.branchId);

      return this.applySoftDeleteInTx(tx, {
        clanId,
        profileId,
        actorId: user.id,
        expectedUpdatedAt,
        existing,
      });
    });
  }

  /**
   * Executes soft-delete inside an existing Prisma transaction (reusable by Phase 2).
   */
  async applySoftDeleteInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      profileId: string;
      actorId: string;
      expectedUpdatedAt?: Date;
      existing?: MemberProfile;
    },
  ): Promise<MemberProfile> {
    const { clanId, profileId, actorId, expectedUpdatedAt } = params;
    await acquireProfileLifecycleLocks(tx, [profileId]);

    const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
    if (!existing || existing.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
    }

    if (existing.status === MemberStatus.REMOVED) {
      throw new BadRequestException('Hồ sơ đã được xóa mềm trước đó');
    }

    const linkedAccountId = await this.resolveLinkedAccountIdInTx(tx, clanId, existing);

    const now = new Date();
    if (linkedAccountId) {
      const activeHeadRole = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          accountId: linkedAccountId,
          type: RoleType.CLAN_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });
      if (activeHeadRole) {
        throw new BadRequestException('Không thể xóa mềm hồ sơ của Trưởng họ đang đương nhiệm');
      }
    }

    const result = await tx.memberProfile.updateMany({
      where: {
        id: profileId,
        clanId,
        status: { not: MemberStatus.REMOVED },
        ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      },
      data: { status: MemberStatus.REMOVED },
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Hồ sơ đã được cập nhật hoặc xóa bởi thao tác khác, vui lòng tải lại',
      );
    }

    if (linkedAccountId) {
      await tx.roleAssignment.updateMany({
        where: {
          clanId,
          accountId: linkedAccountId,
          type: RoleType.BRANCH_HEAD,
          validTo: null,
        },
        data: { validTo: new Date() },
      });
    }

    const after = await tx.memberProfile.findUniqueOrThrow({ where: { id: profileId } });

    await this.audit.log({
      actorId,
      action: 'SOFT_DELETE_PROFILE',
      entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
      entityId: profileId,
      before: existing,
      after,
      tx,
    });

    return after;
  }

  private async resolveLinkedAccountIdInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    profile: MemberProfile,
  ): Promise<string | null> {
    if (profile.accountId) {
      return profile.accountId;
    }
    const link = await tx.accountProfileLink.findFirst({
      where: { profileId: profile.id, clanId },
      select: { accountId: true },
    });
    return link?.accountId ?? null;
  }

  private coerceDate(
    value: string | Date | null | undefined,
    label: string,
  ): Date | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        throw new BadRequestException(`${label} không hợp lệ`);
      }
      return value;
    }
    return parseOptionalDate(value, label);
  }

  private validateProfileDatesAndStatus(
    status: MemberStatus,
    birthDate: Date | null,
    deathDate: Date | null,
  ): void {
    if (status === MemberStatus.ALIVE && deathDate !== null) {
      throw new BadRequestException('Hồ sơ còn sống (ALIVE) không thể có ngày mất');
    }
    if (birthDate && deathDate && toUtcDateKey(deathDate) < toUtcDateKey(birthDate)) {
      throw new BadRequestException('Ngày mất không được nhỏ hơn ngày sinh');
    }
  }

  private async assertBranchBelongsToClan(
    db: Prisma.TransactionClient | PrismaService,
    clanId: string,
    branchId: string,
  ): Promise<void> {
    const branch = await db.branch.findUnique({ where: { id: branchId } });
    if (!branch || branch.clanId !== clanId) {
      throw new BadRequestException('Chi được chọn không tồn tại trong dòng họ');
    }
  }
}
