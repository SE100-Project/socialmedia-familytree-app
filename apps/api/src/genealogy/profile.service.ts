import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MediaKind,
  MediaStatus,
  MemberProfile,
  MemberStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { isDeathBeforeBirth, isDeathDateInFuture } from '../events/lunar-calendar';
import { assertNotVoucher, lockMediaForAttach } from '../media/media-lock';
import { MediaService } from '../media/media.service';
import { ConversationSyncService } from '../messaging/conversation-sync.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateProfileDto,
  ExportPersonalDataQueryDto,
  FindDuplicateProfilesQueryDto,
  ListProfilesQueryDto,
  PersonalDataAnonymizationResultDto,
  PersonalDataExportDto,
  RequestPersonalDataDeletionDto,
  UpdateMyPersonalInfoDto,
  UpdateMyPrivacySettingsDto,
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
  acquireTxAdvisoryLock,
  assertDateNotFutureVietnam,
  AUDIT_ENTITY_TYPES,
  isPrismaUniqueError,
  parseOptionalDate,
  parseStrictIsoDate,
  resolveMemberClanId,
  toUtcDateKey,
} from './genealogy.helpers';
import {
  ANONYMOUS_PROFILE_NAME,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
  mapPrivacySettingsDto,
  mapProfileById,
  mapProfileDetail,
  mapProfileListItem,
  normalizeVisibilityScopeInput,
  ProfileByIdDto,
  ProfileDetailDto,
  ProfileListItemDto,
  ProfilePrivacySettingsDto,
  ProfilePrivacySource,
  ProfileRelationshipSource,
  ProfileViewerContext,
} from './profile-privacy.mapper';

export {
  ANONYMOUS_PROFILE_NAME,
  DEFAULT_PRIVACY_SCOPES,
  PRIVACY_FIELD_KEYS,
  PrivacyFieldKey,
  ProfileByIdDto,
  ProfileContactDto,
  ProfileDetailDto,
  ProfileEventItemDto,
  ProfileListItemDto,
  ProfilePersonalFieldsDto,
  ProfilePrivacySettingsDto,
  ProfileRelationItemDto,
  ProfileRelationsDto,
  SensitiveFieldDto,
  SensitiveFieldState,
} from './profile-privacy.mapper';

const PROFILE_PRIVACY_INCLUDE = {
  branch: { select: { name: true } },
  privacy: true,
} as const;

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
  portraitMediaId?: string | null;
  /** Người tải ảnh lên (dùng kiểm tra quyền sở hữu khi `MediaAsset.clanId === null`). */
  portraitUploaderId?: string;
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
 * Kiểm tra tính hợp lệ của `MediaAsset` khi gắn làm ảnh chân dung hồ sơ phả hệ:
 * - Khóa advisory lock theo `mediaId` (chống race condition `@unique` `P2002`) và khóa dòng
 *   `MediaAsset` ở mức `FOR SHARE` qua `lockMediaForAttach` (tuần tự hóa với `deleteMedia` / cleanup).
 * - Tồn tại, `status === READY`, `kind === IMAGE`.
 * - Đúng phạm vi dòng họ (`clanId`) và bắt buộc đúng chủ tải ảnh (`uploaderId`) khi gắn ảnh mới.
 * - Không đang được dùng làm ảnh đại diện tài khoản (`Account.avatarMediaId`), đính kèm bài viết (`Attachment`)
 *   hoặc ảnh chân dung của hồ sơ thành viên khác (`MemberProfile.portraitMediaId`).
 */
export async function assertPortraitMediaValidInTx(
  tx: Prisma.TransactionClient,
  clanId: string,
  mediaId: string,
  options?: { uploaderId?: string; currentProfileId?: string | null },
): Promise<void> {
  await acquireTxAdvisoryLock(tx, 'portrait_media', mediaId);

  // Khóa dòng MediaAsset ở mức FOR SHARE trong transaction để chống race với deleteMedia / MediaCleanupService.
  const locked =
    typeof tx.$queryRaw === 'function' ? await lockMediaForAttach(tx, mediaId) : null;

  const assetRecord = await tx.mediaAsset.findUnique({
    where: { id: mediaId },
    include: {
      profilePortrait: { select: { id: true } },
      accountAvatar: { select: { id: true } },
      _count: { select: { attachments: true } },
    },
  });

  const asset = locked ?? assetRecord;
  if (!asset || asset.status !== MediaStatus.READY) {
    throw new BadRequestException('Tệp ảnh chân dung chưa sẵn sàng hoặc không tồn tại');
  }
  if (asset.kind !== MediaKind.IMAGE) {
    throw new BadRequestException('Ảnh chân dung hồ sơ phải là tệp ảnh');
  }
  assertNotVoucher(locked);

  const alreadyAttachedToCurrent =
    Boolean(options?.currentProfileId) &&
    assetRecord?.profilePortrait?.id === options?.currentProfileId;

  if (assetRecord?.accountAvatar) {
    throw new ConflictException(
      'Tệp ảnh này đang được dùng làm ảnh đại diện tài khoản, vui lòng tải ảnh chân dung riêng',
    );
  }
  if ((assetRecord?._count?.attachments ?? 0) > 0) {
    throw new ConflictException(
      'Tệp ảnh này đang được đính kèm trong bài viết hoặc chứng từ, vui lòng tải ảnh chân dung riêng',
    );
  }
  if (
    assetRecord?.profilePortrait &&
    assetRecord.profilePortrait.id !== (options?.currentProfileId ?? null)
  ) {
    throw new ConflictException(
      'Ảnh chân dung này đã được gắn cho một hồ sơ thành viên khác',
    );
  }

  if (asset.clanId !== null && asset.clanId !== clanId) {
    throw new ForbiddenException('Không thể dùng ảnh thuộc dòng họ khác');
  }
  if (!alreadyAttachedToCurrent && (!options?.uploaderId || asset.uploaderId !== options.uploaderId)) {
    throw new ForbiddenException('Bạn chỉ có thể gắn ảnh chân dung do chính mình tải lên');
  }

  if (asset.clanId === null && typeof tx.mediaAsset.update === 'function') {
    await tx.mediaAsset.update({
      where: { id: mediaId },
      data: { clanId },
    });
  }
}

/**
 * Domain service managing MemberProfile lifecycle, branch-scoped RBAC, optimistic locking,
 * suspected duplicate checks (UC-10), soft-delete preservation (BR-13), and deceased account locking (BR-16).
 */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(GENEALOGY_DOMAIN_EVENT_BUS)
    private readonly domainEvents?: GenealogyDomainEventPublisher,
    @Optional() private readonly media?: MediaService,
    @Optional() private readonly conversationSync?: ConversationSyncService,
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
    this.validateProfileDatesAndStatus(status, birthDate, deathDate, input.deathCalendar ?? null);

    if (input.branchId) {
      await this.assertBranchBelongsToClan(db, input.clanId, input.branchId);
    }
    if (input.portraitMediaId) {
      await assertPortraitMediaValidInTx(db, input.clanId, input.portraitMediaId, {
        uploaderId: input.portraitUploaderId,
        currentProfileId: null,
      });
    }

    try {
      return await db.memberProfile.create({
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
          ...(input.portraitMediaId !== undefined ? { portraitMediaId: input.portraitMediaId } : {}),
        },
      });
    } catch (err) {
      if (isPrismaUniqueError(err) && input.portraitMediaId) {
        const target = (err as Prisma.PrismaClientKnownRequestError).meta?.target;
        const targetText = Array.isArray(target) ? target.join(',') : String(target ?? '');
        if (!targetText || targetText.includes('portrait')) {
          throw new ConflictException(
            'Ảnh chân dung này đã được gắn cho một hồ sơ thành viên khác',
          );
        }
      }
      throw err;
    }
  }

  /**
   * Lists member profiles in the caller's clan using cursor pagination and optional filters (UC-17).
   * Dùng chung mapper lọc 7 trường cá nhân theo `PrivacySetting` và ẩn danh hồ sơ `REMOVED`.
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
        include: PROFILE_PRIVACY_INCLUDE,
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

  private resolveUserProfileIdInClan(user: AuthUser, clanId: string): string | null {
    return user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? user.profileId ?? null;
  }

  private resolveOwnProfileScope(user: AuthUser): { clanId: string; profileId: string } {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId = this.resolveUserProfileIdInClan(user, clanId);
    if (!profileId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    return { clanId, profileId };
  }

  private async resolveViewerContext(
    user: AuthUser,
    clanId: string,
  ): Promise<ProfileViewerContext> {
    const viewerProfileId = this.resolveUserProfileIdInClan(user, clanId);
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

  private async loadProfileRelationships(
    clanId: string,
    profileId: string,
  ): Promise<ProfileRelationshipSource[]> {
    const rows = await this.prisma.relationship.findMany({
      where: {
        active: true,
        OR: [{ fromId: profileId }, { toId: profileId }],
        from: { clanId },
        to: { clanId },
      },
      select: {
        type: true,
        fromId: true,
        toId: true,
        endReason: true,
        from: { select: RELATION_NODE_SELECT },
        to: { select: RELATION_NODE_SELECT },
      },
    });
    return rows as ProfileRelationshipSource[];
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
          ...PROFILE_PRIVACY_INCLUDE,
          portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
          account: {
            select: {
              avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
            },
          },
        },
      }),
      this.resolveViewerContext(user, clanId),
    ]);

    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
    }

    const relationships = await this.loadProfileRelationships(clanId, profile.id);

    return {
      profile: profile as ProfilePrivacySource,
      relationships,
      viewer,
    };
  }

  /**
   * UC-18 (B3-03, B3-06): Lấy hồ sơ thành viên theo ID qua bộ lọc 7 trường riêng tư (`PrivacySetting`),
   * ẩn danh hồ sơ `REMOVED` (BR-13), kèm quan hệ trực hệ, `version` và `updatedAt`.
   */
  async getProfileById(user: AuthUser, profileId: string): Promise<ProfileByIdDto> {
    const { profile, relationships, viewer } = await this.loadProfileWithRelations(user, profileId);
    return mapProfileById(profile, relationships, viewer);
  }

  /**
   * UC-17 / UC-18 (B3-03, B3-06 / UI-10): Chi tiết hồ sơ trên ngăn kéo cây gia phả.
   * Dùng chung bộ lọc 7 trường cá nhân (`profile-privacy.mapper.ts`) và bảo toàn nút `REMOVED`.
   */
  async getProfileDetail(user: AuthUser, profileId: string): Promise<ProfileDetailDto> {
    const { profile, relationships, viewer } = await this.loadProfileWithRelations(user, profileId);
    const detail = mapProfileDetail(profile, relationships, viewer);
    const canViewAvatar =
      !detail.isAnonymous && !detail.personalFields?.portraitMediaId?.isPrivate;
    if (canViewAvatar && this.media) {
      const mediaCarrier = profile as unknown as {
        portraitMedia?: {
          storageKey: string;
          thumbnailKey: string | null;
          status: 'PENDING' | 'READY' | 'DELETED';
        } | null;
        account?: {
          avatarMedia?: {
            storageKey: string;
            thumbnailKey: string | null;
            status: 'PENDING' | 'READY' | 'DELETED';
          } | null;
        } | null;
      };
      const resolvedMedia =
        mediaCarrier.portraitMedia?.status === 'READY'
          ? mediaCarrier.portraitMedia
          : mediaCarrier.account?.avatarMedia?.status === 'READY'
            ? mediaCarrier.account.avatarMedia
            : null;
      if (resolvedMedia) {
        try {
          const resolved =
            typeof this.media.resolvePreferredSignedUrl === 'function'
              ? await this.media.resolvePreferredSignedUrl(resolvedMedia, 'original')
              : await this.media
                  .resolveSignedUrls(resolvedMedia)
                  .then((urls) => urls?.url ?? urls?.thumbnailUrl ?? null);
          detail.portraitUrl = resolved;
        } catch (err) {
          this.logger.warn(
            `Không thể ký URL ảnh chân dung cho hồ sơ ${profileId}: ${err instanceof Error ? err.message : String(err)}`,
          );
          detail.portraitUrl = null;
        }
      } else {
        detail.portraitUrl = null;
      }
    } else {
      detail.portraitUrl = null;
    }
    return detail;
  }

  /**
   * UC-11 (B3-06): Thành viên tự cập nhật các trường cá nhân được phép trên hồ sơ của chính mình
   * (`phone`, `email`, `address`, `hometown`, `birthDate`, `bio`; ảnh chân dung qua MediaAsset `portraitMediaId`),
   * có kiểm tra khóa lạc quan bằng `expectedVersion` (`409 Conflict`) và ghi `AuditLog`.
   */
  async updateMyProfile(user: AuthUser, dto: UpdateMyPersonalInfoDto): Promise<ProfileByIdDto> {
    const { clanId, profileId } = this.resolveOwnProfileScope(user);

    const hasAnyField =
      dto.phone !== undefined ||
      dto.email !== undefined ||
      dto.address !== undefined ||
      dto.hometown !== undefined ||
      dto.birthDate !== undefined ||
      dto.bio !== undefined;

    if (!hasAnyField) {
      throw new BadRequestException(
        'Vui lòng cung cấp ít nhất một trường thông tin cá nhân cần cập nhật',
      );
    }

    if (!Number.isInteger(dto.expectedVersion) || dto.expectedVersion < 1) {
      throw new BadRequestException('expectedVersion phải là số nguyên dương');
    }

    let parsedBirthDate: Date | null | undefined;
    if (dto.birthDate === undefined) {
      parsedBirthDate = undefined;
    } else if (dto.birthDate === null) {
      parsedBirthDate = null;
    } else {
      parsedBirthDate = parseStrictIsoDate(dto.birthDate, 'Ngày sinh');
      assertDateNotFutureVietnam(parsedBirthDate, 'Ngày sinh');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [profileId]);

      const existing = await tx.memberProfile.findUnique({
        where: { id: profileId },
        include: PROFILE_PRIVACY_INCLUDE,
      });

      if (!existing || existing.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên của bạn');
      }

      if (existing.status === MemberStatus.REMOVED) {
        throw new BadRequestException('Không thể cập nhật hồ sơ đã xóa mềm');
      }

      if (existing.status === MemberStatus.DECEASED) {
        throw new BadRequestException('Không thể tự cập nhật hồ sơ đã ghi nhận qua đời');
      }

      const updateData: Prisma.MemberProfileUpdateManyMutationInput = {
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.hometown !== undefined ? { hometown: dto.hometown } : {}),
        ...(parsedBirthDate !== undefined ? { birthDate: parsedBirthDate } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
        version: { increment: 1 },
      };

      const result = await tx.memberProfile.updateMany({
        where: {
          id: profileId,
          clanId,
          version: dto.expectedVersion,
          status: MemberStatus.ALIVE,
        },
        data: updateData,
      });

      if (result.count === 0) {
        throw new ConflictException(
          'Hồ sơ đã được cập nhật bởi phiên làm việc khác (xung đột version), vui lòng tải lại trước khi lưu',
        );
      }

      const after = await tx.memberProfile.findUniqueOrThrow({
        where: { id: profileId },
        include: PROFILE_PRIVACY_INCLUDE,
      });

      await this.audit.log({
        actorId: user.id,
        action: 'UPDATE_MY_PROFILE',
        entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
        entityId: profileId,
        before: {
          phone: existing.phone,
          email: existing.email,
          address: existing.address,
          hometown: existing.hometown,
          birthDate: existing.birthDate,
          bio: existing.bio,
          version: existing.version,
        },
        after: {
          phone: after.phone,
          email: after.email,
          address: after.address,
          hometown: after.hometown,
          birthDate: after.birthDate,
          bio: after.bio,
          version: after.version,
        },
        tx,
      });

      return after;
    });

    const [relationships, viewer] = await Promise.all([
      this.loadProfileRelationships(clanId, profileId),
      this.resolveViewerContext(user, clanId),
    ]);

    return mapProfileById(updated as ProfilePrivacySource, relationships, viewer);
  }

  /**
   * UC-41 (B3-06): `GET /api/profiles/me/privacy`
   * Trả về cấu hình phạm vi hiển thị (`PRIVATE`/`BRANCH`/`CLAN`) cho đầy đủ 7 trường cá nhân
   * của hồ sơ đang liên kết với tài khoản.
   */
  async getMyPrivacySettings(user: AuthUser): Promise<ProfilePrivacySettingsDto> {
    const { clanId, profileId } = this.resolveOwnProfileScope(user);

    const profile = await this.prisma.memberProfile.findUnique({
      where: { id: profileId },
      select: { id: true, clanId: true, status: true, privacy: true },
    });

    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên của bạn');
    }

    return mapPrivacySettingsDto(profileId, profile.privacy);
  }

  /**
   * UC-41 (T41-1, T41-2): `GET /api/profiles/me/export`
   * Xuất gói dữ liệu cá nhân của chính tài khoản/hồ sơ đang đăng nhập (không bao gồm mật khẩu/bí mật).
   */
  async exportMyPersonalData(
    user: AuthUser,
    query: ExportPersonalDataQueryDto = {},
  ): Promise<PersonalDataExportDto> {
    const requestedProfileId = query.profileId?.trim().toLowerCase();
    if (requestedProfileId && user.profileId && requestedProfileId !== user.profileId.toLowerCase()) {
      throw new ForbiddenException('Bạn chỉ có thể xuất dữ liệu cá nhân của chính mình');
    }

    const { clanId, profileId } = this.resolveOwnProfileScope(user);
    if (requestedProfileId && requestedProfileId !== profileId.toLowerCase()) {
      throw new ForbiddenException('Bạn chỉ có thể xuất dữ liệu cá nhân của chính mình');
    }

    const profile = await this.prisma.memberProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        clanId: true,
        branchId: true,
        accountId: true,
        fullName: true,
        gender: true,
        status: true,
        generation: true,
        phone: true,
        email: true,
        address: true,
        hometown: true,
        birthDate: true,
        bio: true,
        createdAt: true,
        updatedAt: true,
        clan: { select: { id: true, name: true, clanCode: true } },
        branch: { select: { name: true } },
        privacy: true,
      },
    });

    if (!profile || profile.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên của bạn');
    }

    const account = this.prisma.account?.findUnique
      ? await this.prisma.account.findUnique({
          where: { id: user.id },
          select: {
            id: true,
            accountCode: true,
            displayName: true,
            phone: true,
            email: true,
            authType: true,
            status: true,
            gender: true,
            birthDate: true,
            createdAt: true,
          },
        })
      : null;

    const roles = this.prisma.roleAssignment?.findMany
      ? await this.prisma.roleAssignment.findMany({
          where: { accountId: user.id, clanId },
          select: { type: true, clanId: true, branchId: true, validFrom: true, validTo: true },
        })
      : [];

    const [postCount, commentCount, contributionCount] = await Promise.all([
      this.prisma.post?.count
        ? this.prisma.post.count({ where: { clanId, authorId: user.id } })
        : Promise.resolve(0),
      this.prisma.comment?.count
        ? this.prisma.comment.count({ where: { authorId: user.id } })
        : Promise.resolve(0),
      this.prisma.contributionRequest?.count
        ? this.prisma.contributionRequest.count({ where: { requesterId: user.id } })
        : Promise.resolve(0),
    ]);

    const privacyDto = mapPrivacySettingsDto(profileId, profile.privacy);
    const exportedAt = new Date().toISOString();

    await this.audit.log({
      actorId: user.id,
      action: 'EXPORT_PERSONAL_DATA',
      entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
      entityId: profileId,
      after: { exportedAt, profileId },
    });

    return {
      exportedAt,
      retentionNotice:
        'Bản xuất gồm thông tin tài khoản, hồ sơ và cài đặt riêng tư của chính bạn. Khi yêu cầu ẩn danh, nút cầu nối trên cây gia phả (BR-13), lịch sử giao dịch sổ quỹ và nhật ký kiểm toán (NFR-10) vẫn được giữ nguyên.',
      account: account
        ? {
            id: account.id,
            accountCode: account.accountCode,
            displayName: account.displayName ?? null,
            phone: account.phone,
            email: account.email ?? null,
            authType: account.authType,
            status: account.status,
            gender: account.gender ?? null,
            birthDate: account.birthDate ? toUtcDateKey(account.birthDate) : null,
            createdAt: account.createdAt.toISOString(),
          }
        : null,
      profile: {
        id: profile.id,
        clanId: profile.clanId,
        clanName: profile.clan?.name ?? null,
        clanCode: profile.clan?.clanCode ?? null,
        branchId: profile.branchId ?? null,
        branchName: profile.branch?.name ?? null,
        fullName: profile.fullName,
        gender: profile.gender,
        status: profile.status,
        generation: profile.generation ?? null,
        phone: profile.phone ?? null,
        email: profile.email ?? null,
        address: profile.address ?? null,
        hometown: profile.hometown ?? null,
        birthDate: profile.birthDate ? toUtcDateKey(profile.birthDate) : null,
        bio: profile.bio ?? null,
        createdAt: profile.createdAt.toISOString(),
        updatedAt: profile.updatedAt.toISOString(),
      },
      privacy: {
        profileId: privacyDto.profileId,
        phoneScope: privacyDto.phoneScope,
        emailScope: privacyDto.emailScope,
        addressScope: privacyDto.addressScope,
        hometownScope: privacyDto.hometownScope,
        birthDateScope: privacyDto.birthDateScope,
        bioScope: privacyDto.bioScope,
        avatarScope: privacyDto.avatarScope,
        updatedAt: privacyDto.updatedAt,
      },
      roles: roles.map((r) => ({
        type: r.type,
        clanId: r.clanId,
        branchId: r.branchId ?? null,
        validFrom: r.validFrom.toISOString(),
        validTo: r.validTo ? r.validTo.toISOString() : null,
      })),
      summary: {
        postCount,
        commentCount,
        contributionCount,
      },
    };
  }

  /**
   * UC-41 (T41-3, T41-5, T41-6): `POST /api/profiles/me/anonymize`
   * Ẩn danh dữ liệu cá nhân, chuyển hồ sơ sang REMOVED (giữ nguyên nút & cạnh cây theo BR-13),
   * đóng toàn bộ vai trò đang hiệu lực, khóa tài khoản (LOCKED) và thu hồi session cũ.
   * Trưởng họ đang đương nhiệm bị chặn (409 Conflict).
   */
  async anonymizeMyPersonalData(
    user: AuthUser,
    dto: RequestPersonalDataDeletionDto,
  ): Promise<PersonalDataAnonymizationResultDto> {
    if (dto.confirm !== true) {
      throw new BadRequestException(
        'Vui lòng xác nhận yêu cầu ẩn danh dữ liệu cá nhân (confirm = true)',
      );
    }

    const requestedProfileId = dto.profileId?.trim().toLowerCase();
    if (requestedProfileId && user.profileId && requestedProfileId !== user.profileId.toLowerCase()) {
      throw new ForbiddenException('Bạn chỉ có thể yêu cầu xóa dữ liệu cá nhân của chính mình');
    }

    const { clanId, profileId } = this.resolveOwnProfileScope(user);
    if (requestedProfileId && requestedProfileId !== profileId.toLowerCase()) {
      throw new ForbiddenException('Bạn chỉ có thể yêu cầu xóa dữ liệu cá nhân của chính mình');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [profileId]);

      const existing = await tx.memberProfile.findUnique({ where: { id: profileId } });
      if (!existing || existing.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên của bạn');
      }

      if (existing.status === MemberStatus.REMOVED) {
        throw new ConflictException('Hồ sơ của bạn đã được ẩn danh trước đó');
      }

      if (existing.status === MemberStatus.DECEASED) {
        throw new ConflictException('Không thể tự ẩn danh hồ sơ đã ghi nhận qua đời');
      }

      const now = new Date();
      const activeClanHead = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          accountId: user.id,
          type: RoleType.CLAN_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });
      if (activeClanHead) {
        throw new ConflictException(
          'Trưởng họ đang đương nhiệm không thể tự xóa dữ liệu cá nhân. Vui lòng hoàn tất chuyển quyền Trưởng họ trước.',
        );
      }

      const profileUpdate = await tx.memberProfile.updateMany({
        where: { id: profileId, clanId, status: MemberStatus.ALIVE },
        data: {
          status: MemberStatus.REMOVED,
          fullName: ANONYMOUS_PROFILE_NAME,
          phone: null,
          email: null,
          address: null,
          hometown: null,
          bio: null,
          birthDate: null,
          portraitMediaId: null,
          version: { increment: 1 },
        },
      });
      if (profileUpdate.count === 0) {
        throw new ConflictException(
          'Hồ sơ đã thay đổi trạng thái bởi thao tác khác, vui lòng tải lại',
        );
      }

      const roleRevoke = await tx.roleAssignment.updateMany({
        where: {
          clanId,
          accountId: user.id,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        data: { validTo: now },
      });

      const anonPhone = `anon_${user.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}`;
      await tx.account.update({
        where: { id: user.id },
        data: {
          phone: anonPhone,
          email: null,
          displayName: ANONYMOUS_PROFILE_NAME,
          gender: null,
          birthDate: null,
          avatarMediaId: null,
          googleSub: null,
          status: AccountStatus.LOCKED,
          sessionVersion: { increment: 1 },
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'ANONYMIZE_PERSONAL_DATA',
        entityType: AUDIT_ENTITY_TYPES.MEMBER_PROFILE,
        entityId: profileId,
        before: { status: existing.status, branchId: existing.branchId },
        after: {
          status: MemberStatus.REMOVED,
          accountStatus: AccountStatus.LOCKED,
          revokedRoleCount: roleRevoke.count,
          reason: dto.reason?.trim() || null,
        },
        tx,
      });

      return {
        profileId,
        accountId: user.id,
        profileStatus: MemberStatus.REMOVED,
        accountStatus: AccountStatus.LOCKED,
        revokedRoleCount: roleRevoke.count,
        anonymizedAt: now.toISOString(),
        preservedRecords: {
          genealogyNodeAndEdges: true,
          financialTransactions: true,
          auditLogs: true,
        },
        message:
          'Đã ẩn danh dữ liệu cá nhân và khóa tài khoản. Nút cầu nối trên cây gia phả, lịch sử giao dịch sổ quỹ và nhật ký kiểm toán vẫn được giữ nguyên.',
      };
    });
  }

  /**
   * UC-41 (B3-06): `PUT /api/profiles/me/privacy`
   * Cấu hình phạm vi hiển thị (`CHI_TOI`/`PRIVATE`, `TRONG_CHI`/`BRANCH`, `TOAN_HO`/`CLAN`)
   * cho 7 trường cá nhân theo bảng `cau_hinh_rieng_tu` và ghi `AuditLog`.
   */
  async updateMyPrivacySettings(
    user: AuthUser,
    dto: UpdateMyPrivacySettingsDto,
  ): Promise<ProfilePrivacySettingsDto> {
    const { clanId, profileId } = this.resolveOwnProfileScope(user);

    const resolveScope = (
      direct: unknown,
      fromMap: unknown,
      fieldLabel: string,
    ): VisibilityScope | undefined => {
      const candidate = direct !== undefined ? direct : fromMap;
      if (candidate === undefined) return undefined;
      const normalized = normalizeVisibilityScopeInput(candidate);
      if (
        normalized !== VisibilityScope.PRIVATE &&
        normalized !== VisibilityScope.BRANCH &&
        normalized !== VisibilityScope.CLAN
      ) {
        throw new BadRequestException(
          `${fieldLabel} chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO`,
        );
      }
      return normalized;
    };

    const nextScopes: Partial<Record<keyof typeof DEFAULT_PRIVACY_SCOPES, VisibilityScope>> = {};
    const pairs: Array<[keyof typeof DEFAULT_PRIVACY_SCOPES, unknown, unknown]> = [
      ['phoneScope', dto.phoneScope, dto.fields?.SO_DIEN_THOAI],
      ['emailScope', dto.emailScope, dto.fields?.EMAIL],
      ['addressScope', dto.addressScope, dto.fields?.DIA_CHI],
      ['hometownScope', dto.hometownScope, dto.fields?.QUE_QUAN],
      ['birthDateScope', dto.birthDateScope, dto.fields?.NGAY_SINH],
      ['bioScope', dto.bioScope, dto.fields?.TIEU_SU],
      ['avatarScope', dto.avatarScope, dto.fields?.ANH_DAI_DIEN],
    ];

    for (const [key, direct, fromMap] of pairs) {
      const resolved = resolveScope(direct, fromMap, key);
      if (resolved !== undefined) {
        nextScopes[key] = resolved;
      }
    }

    if (Object.keys(nextScopes).length === 0) {
      throw new BadRequestException(
        'Vui lòng cung cấp ít nhất một trường cấu hình riêng tư cần cập nhật',
      );
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [profileId]);

      const profile = await tx.memberProfile.findUnique({
        where: { id: profileId },
        select: { id: true, clanId: true, branchId: true, status: true, privacy: true },
      });

      if (!profile || profile.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên của bạn');
      }

      if (profile.status === MemberStatus.REMOVED || profile.status === MemberStatus.DECEASED) {
        throw new BadRequestException('Không thể thay đổi cấu hình riêng tư cho hồ sơ này');
      }

      const before = mapPrivacySettingsDto(profileId, profile.privacy);

      const upserted = await tx.privacySetting.upsert({
        where: { profileId },
        create: {
          profileId,
          ...DEFAULT_PRIVACY_SCOPES,
          ...nextScopes,
        },
        update: nextScopes,
      });

      const after = mapPrivacySettingsDto(profileId, upserted);

      await this.audit.log({
        actorId: user.id,
        action: 'UPDATE_PRIVACY_SETTINGS',
        entityType: AUDIT_ENTITY_TYPES.PRIVACY_SETTING,
        entityId: upserted.id,
        before: {
          clanId,
          branchId: profile.branchId,
          profileId,
          fields: before.fields,
        },
        after: {
          clanId,
          branchId: profile.branchId,
          profileId,
          fields: after.fields,
        },
        tx,
      });

      return after;
    });

    return saved;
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

      const existingWithPrivacy = await tx.memberProfile.findUnique({
        where: { id: profileId },
        include: { privacy: true },
      });
      if (!existingWithPrivacy || existingWithPrivacy.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên');
      }

      const { privacy: existingPrivacy, ...existing } = existingWithPrivacy;

      // Check branch scope before disclosing profile lifecycle state (prevents leaking REMOVED status).
      this.policy.assertCanManageMember(user, existing.clanId, existing.branchId);

      if (dto.branchId !== undefined && dto.branchId !== existing.branchId) {
        this.policy.assertCanManageMember(user, clanId, dto.branchId);
      }

      // Chặn mất dữ liệu birthDate / bio / portraitMediaId khi Trưởng chi lưu form lấy từ danh sách đã che trường PRIVATE (CHI_TOI).
      const canSeePrivateFields =
        isProfileOwner(existing, user) || this.policy.isClanHead(user, clanId);
      let effectiveDto = dto;
      if (!canSeePrivateFields && existingPrivacy) {
        const isBirthDatePrivate = existingPrivacy.birthDateScope === VisibilityScope.PRIVATE;
        const isBioPrivate = existingPrivacy.bioScope === VisibilityScope.PRIVATE;
        const isAvatarPrivate = existingPrivacy.avatarScope === VisibilityScope.PRIVATE;

        if (isBirthDatePrivate && dto.birthDate !== undefined && dto.birthDate !== null) {
          throw new ForbiddenException(
            'Không thể chỉnh sửa ngày sinh đang được chủ hồ sơ đặt ở chế độ riêng tư (Chỉ tôi)',
          );
        }
        if (isBioPrivate && dto.bio !== undefined && dto.bio !== null && dto.bio.trim() !== '') {
          throw new ForbiddenException(
            'Không thể chỉnh sửa tiểu sử đang được chủ hồ sơ đặt ở chế độ riêng tư (Chỉ tôi)',
          );
        }
        if (
          isAvatarPrivate &&
          dto.portraitMediaId !== undefined &&
          dto.portraitMediaId !== null
        ) {
          throw new ForbiddenException(
            'Không thể chỉnh sửa ảnh chân dung đang được chủ hồ sơ đặt ở chế độ riêng tư (Chỉ tôi)',
          );
        }

        if (
          (isBirthDatePrivate && dto.birthDate === null) ||
          (isBioPrivate && (dto.bio === null || dto.bio?.trim() === '')) ||
          (isAvatarPrivate && dto.portraitMediaId === null)
        ) {
          effectiveDto = {
            ...dto,
            ...(isBirthDatePrivate && dto.birthDate === null ? { birthDate: undefined } : {}),
            ...(isBioPrivate && (dto.bio === null || dto.bio?.trim() === '')
              ? { bio: undefined }
              : {}),
            ...(isAvatarPrivate && dto.portraitMediaId === null
              ? { portraitMediaId: undefined }
              : {}),
          };
        }
      }

      const updated = await this.applyProfileUpdateInTx(tx, {
        clanId,
        profileId,
        actorId: user.id,
        dto: effectiveDto,
        expectedUpdatedAt,
        existing,
        portraitUploaderId: user.id,
      });

      return { before: existing, after: updated };
    });

    if (
      after.accountId &&
      (before.branchId !== after.branchId || before.status !== after.status)
    ) {
      if (after.status === MemberStatus.REMOVED) {
        await this.conversationSync?.removeAccountFromAutoRooms(after.accountId, after.clanId);
      } else {
        await this.conversationSync?.syncAccountAutoRooms(after.accountId, after.clanId);
      }
    }

    this.publishDeathDateChange(before, after, user.id);
    return after;
  }

  /**
   * Đồng bộ lịch giỗ (UC-15 / B2-09) khi ngày mất, loại lịch hoặc họ tên của hồ sơ DECEASED thay đổi.
   * Chỉ gọi sau khi transaction đã commit; không làm gì nếu các thông tin đó giữ nguyên.
   */
  publishDeathDateChange(before: MemberProfile, after: MemberProfile, actorId: string): void {
    if (
      before.status === MemberStatus.DECEASED &&
      after.status === MemberStatus.DECEASED &&
      after.deathDate
    ) {
      const prevDateKey = before.deathDate ? toUtcDateKey(before.deathDate) : null;
      const nextDateKey = toUtcDateKey(after.deathDate);
      const prevCal = before.deathCalendar ?? null;
      const nextCal = after.deathCalendar ?? CalendarType.SOLAR;
      const nameChanged = before.fullName.trim() !== after.fullName.trim();
      if (prevDateKey !== nextDateKey || prevCal !== nextCal || nameChanged) {
        const event: MemberDeceasedEvent = {
          eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
          eventId: randomUUID(),
          clanId: after.clanId,
          branchId: after.branchId,
          profileId: after.id,
          fullName: after.fullName,
          deathDate: nextDateKey,
          deathCalendar: nextCal,
          previousDeathDate: prevDateKey,
          previousDeathCalendar: prevCal,
          requestId: null,
          approverId: actorId,
          approvedAt: after.updatedAt.toISOString(),
          lockedAccountId: null,
          revokedRoleIds: [],
        };
        this.domainEvents?.publishMemberDeceased(event);
      }
    }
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
      /** Người tải ảnh chân dung (khác actorId khi Trưởng họ/chi duyệt đề nghị của người khác). */
      portraitUploaderId?: string;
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

    if (
      dto.portraitMediaId !== undefined &&
      dto.portraitMediaId !== null &&
      dto.portraitMediaId !== existing.portraitMediaId
    ) {
      await assertPortraitMediaValidInTx(tx, clanId, dto.portraitMediaId, {
        uploaderId: params.portraitUploaderId ?? actorId,
        currentProfileId: profileId,
      });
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
    }

    const effectiveBirth = parsedBirth !== undefined ? parsedBirth : existing.birthDate;
    const effectiveDeath = parsedDeath !== undefined ? parsedDeath : existing.deathDate;
    const effectiveDeathCalendar =
      dto.deathCalendar !== undefined ? dto.deathCalendar : existing.deathCalendar;

    this.validateProfileDatesAndStatus(
      nextStatus,
      effectiveBirth,
      effectiveDeath,
      effectiveDeathCalendar,
    );

    const updateData: Prisma.MemberProfileUncheckedUpdateManyInput = {
      ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
      ...(dto.portraitMediaId !== undefined ? { portraitMediaId: dto.portraitMediaId } : {}),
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
      version: { increment: 1 },
    };

    let result: Prisma.BatchPayload;
    try {
      result = await tx.memberProfile.updateMany({
        where: {
          id: profileId,
          clanId,
          updatedAt: expectedUpdatedAt,
          status: { not: MemberStatus.REMOVED },
        },
        data: updateData,
      });
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        throw new ConflictException(
          'Ảnh chân dung này đã được gắn cho một hồ sơ thành viên khác',
        );
      }
      throw err;
    }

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
    this.validateProfileDatesAndStatus(
      MemberStatus.DECEASED,
      existing.birthDate,
      parsedDeathDate,
      deathCalendar,
    );

    const linkedAccountId = await this.resolveLinkedAccountIdInTx(tx, clanId, existing);
    const now = new Date();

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
        version: { increment: 1 },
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

      // 2. Thu hồi toàn bộ vai trò đang hiệu lực trong dòng họ (kể cả CLAN_HEAD theo UC-14 / ADR-0004) và ghi AuditLog từng vai trò.
      const activeRoles = await tx.roleAssignment.findMany({
        where: {
          clanId,
          accountId: linkedAccountId,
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
      data: {
        status: MemberStatus.REMOVED,
        version: { increment: 1 },
      },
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
    deathCalendar: CalendarType | null,
  ): void {
    if (status === MemberStatus.ALIVE && deathDate !== null) {
      throw new BadRequestException('Hồ sơ còn sống (ALIVE) không thể có ngày mất');
    }
    if (deathDate && isDeathDateInFuture(deathDate, deathCalendar)) {
      throw new BadRequestException('Ngày mất không được lớn hơn ngày hiện tại');
    }
    if (birthDate && deathDate && isDeathBeforeBirth(birthDate, deathDate, deathCalendar)) {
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
