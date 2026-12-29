import {
  CalendarType,
  Gender,
  MemberStatus,
  RelationshipEndReason,
  RelationType,
  VisibilityScope,
} from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';

export const ANONYMOUS_PROFILE_NAME = 'Khuyết danh';

/** 7 trường cá nhân trong bảng `cau_hinh_rieng_tu` (CSDL v1.2 / UC-41). */
export const PRIVACY_FIELD_KEYS = [
  'SO_DIEN_THOAI',
  'EMAIL',
  'DIA_CHI',
  'QUE_QUAN',
  'NGAY_SINH',
  'TIEU_SU',
  'ANH_DAI_DIEN',
] as const;
export type PrivacyFieldKey = (typeof PRIVACY_FIELD_KEYS)[number];

export const DEFAULT_PRIVACY_SCOPES: Record<
  | 'phoneScope'
  | 'emailScope'
  | 'addressScope'
  | 'hometownScope'
  | 'birthDateScope'
  | 'bioScope'
  | 'avatarScope',
  VisibilityScope
> = {
  phoneScope: VisibilityScope.BRANCH,
  emailScope: VisibilityScope.BRANCH,
  addressScope: VisibilityScope.BRANCH,
  hometownScope: VisibilityScope.CLAN,
  birthDateScope: VisibilityScope.CLAN,
  bioScope: VisibilityScope.CLAN,
  avatarScope: VisibilityScope.CLAN,
};

const SCOPE_ALIAS_MAP: Record<string, VisibilityScope> = {
  private: VisibilityScope.PRIVATE,
  chi_toi: VisibilityScope.PRIVATE,
  branch: VisibilityScope.BRANCH,
  trong_chi: VisibilityScope.BRANCH,
  clan: VisibilityScope.CLAN,
  toan_ho: VisibilityScope.CLAN,
};

/**
 * Chuẩn hóa phạm vi hiển thị: chấp nhận cả enum Prisma (`PRIVATE`, `BRANCH`, `CLAN`)
 * lẫn mã tiếng Việt trong tài liệu thiết kế (`CHI_TOI`, `TRONG_CHI`, `TOAN_HO`).
 */
export function normalizeVisibilityScopeInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return SCOPE_ALIAS_MAP[trimmed.toLowerCase()] ?? trimmed;
}

export type SensitiveFieldState = 'VISIBLE' | 'HIDDEN_BY_PRIVACY' | 'NOT_PROVIDED';

export interface SensitiveFieldDto {
  state: SensitiveFieldState;
  value: string | null;
  isPrivate: boolean;
  scope: VisibilityScope | null;
  hiddenMessage: string | null;
}

export interface ProfileContactDto {
  phone: SensitiveFieldDto;
  email: SensitiveFieldDto;
  address: SensitiveFieldDto;
}

export interface ProfilePersonalFieldsDto {
  phone: SensitiveFieldDto;
  email: SensitiveFieldDto;
  address: SensitiveFieldDto;
  hometown: SensitiveFieldDto;
  birthDate: SensitiveFieldDto;
  bio: SensitiveFieldDto;
  portraitMediaId: SensitiveFieldDto;
}

export interface ProfilePrivacySettingsDto {
  profileId: string;
  phoneScope: VisibilityScope;
  emailScope: VisibilityScope;
  addressScope: VisibilityScope;
  hometownScope: VisibilityScope;
  birthDateScope: VisibilityScope;
  bioScope: VisibilityScope;
  avatarScope: VisibilityScope;
  fields: Record<PrivacyFieldKey, VisibilityScope>;
  updatedAt: string | null;
}

export interface ProfileRelationItemDto {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
  isDivorced: boolean;
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
}

export interface ProfileRelationsDto {
  parents: ProfileRelationItemDto[];
  spouses: ProfileRelationItemDto[];
  children: ProfileRelationItemDto[];
}

export interface ProfileEventItemDto {
  id: string;
  title: string;
  dateLabel: string;
  calendarType: CalendarType | null;
  kind: 'ANNIVERSARY' | 'EVENT';
}

export interface ProfileListItemDto {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  fullName: string;
  displayName: string;
  gender: Gender | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  hometown: string | null;
  portraitMediaId: string | null;
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  isAnonymous: boolean;
  generation: number | null;
  version: number;
  hasAccount: boolean;
  contact: ProfileContactDto;
  personalFields: ProfilePersonalFieldsDto;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProfileByIdDto extends ProfileListItemDto {
  isOwner: boolean;
  relations: ProfileRelationsDto;
  events: ProfileEventItemDto[];
}

export interface ProfileDetailDto {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
  isOwner: boolean;
  portraitUrl?: string | null;
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  birthDate: string | null;
  deathDate: string | null;
  deathCalendar: CalendarType | null;
  bio: string | null;
  hometown: string | null;
  portraitMediaId: string | null;
  version: number;
  hasAccount: boolean;
  contact: ProfileContactDto;
  personalFields: ProfilePersonalFieldsDto;
  relations: ProfileRelationsDto;
  events: ProfileEventItemDto[];
}

export interface PrivacySettingSource {
  phoneScope: VisibilityScope;
  emailScope?: VisibilityScope;
  addressScope: VisibilityScope;
  hometownScope?: VisibilityScope;
  birthDateScope?: VisibilityScope;
  bioScope?: VisibilityScope;
  avatarScope?: VisibilityScope;
  updatedAt?: Date | null;
}

export interface ProfilePrivacySource {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  hometown?: string | null;
  portraitMediaId?: string | null;
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  version?: number;
  createdAt?: Date;
  updatedAt?: Date;
  branch?: { name: string } | null;
  privacy?: PrivacySettingSource | null;
}

export interface ProfileRelationNodeSource {
  id: string;
  fullName: string;
  status: MemberStatus;
  gender?: Gender | null;
  generation: number | null;
  branchId?: string | null;
  branch?: { name: string } | null;
}

export interface ProfileRelationshipSource {
  type: RelationType;
  fromId: string;
  toId: string;
  endReason?: RelationshipEndReason | null;
  from?: ProfileRelationNodeSource | null;
  to?: ProfileRelationNodeSource | null;
}

export interface ProfileViewerContext {
  user: AuthUser;
  clanId: string;
  viewerBranchId: string | null;
  policy: PolicyService;
}

const ANONYMOUS_SENSITIVE_FIELD: SensitiveFieldDto = {
  state: 'HIDDEN_BY_PRIVACY',
  value: null,
  isPrivate: true,
  scope: null,
  hiddenMessage: 'Hồ sơ đã ẩn danh — không hiển thị thông tin cá nhân',
};

export function isProfileOwner(
  profile: Pick<ProfilePrivacySource, 'id' | 'accountId'>,
  user: AuthUser,
): boolean {
  const ownsViaLinks = user.profileLinks?.some((link) => link.profileId === profile.id) ?? false;
  return (
    (profile.accountId !== null && profile.accountId === user.id) ||
    (user.profileId !== null && user.profileId === profile.id) ||
    ownsViaLinks
  );
}

export function mapPrivacySettingsDto(
  profileId: string,
  privacy?: PrivacySettingSource | null,
): ProfilePrivacySettingsDto {
  const phoneScope = privacy?.phoneScope ?? DEFAULT_PRIVACY_SCOPES.phoneScope;
  const emailScope = privacy?.emailScope ?? DEFAULT_PRIVACY_SCOPES.emailScope;
  const addressScope = privacy?.addressScope ?? DEFAULT_PRIVACY_SCOPES.addressScope;
  const hometownScope = privacy?.hometownScope ?? DEFAULT_PRIVACY_SCOPES.hometownScope;
  const birthDateScope = privacy?.birthDateScope ?? DEFAULT_PRIVACY_SCOPES.birthDateScope;
  const bioScope = privacy?.bioScope ?? DEFAULT_PRIVACY_SCOPES.bioScope;
  const avatarScope = privacy?.avatarScope ?? DEFAULT_PRIVACY_SCOPES.avatarScope;

  return {
    profileId,
    phoneScope,
    emailScope,
    addressScope,
    hometownScope,
    birthDateScope,
    bioScope,
    avatarScope,
    fields: {
      SO_DIEN_THOAI: phoneScope,
      EMAIL: emailScope,
      DIA_CHI: addressScope,
      QUE_QUAN: hometownScope,
      NGAY_SINH: birthDateScope,
      TIEU_SU: bioScope,
      ANH_DAI_DIEN: avatarScope,
    },
    updatedAt: privacy?.updatedAt ? privacy.updatedAt.toISOString() : null,
  };
}

/**
 * Ma trận quyền xem trường cá nhân theo `cau_hinh_rieng_tu` (UC-18, UC-41 / B3-03, B3-06):
 * - Chủ hồ sơ (`isOwner`) hoặc Trưởng họ (`isClanHead`): xem đầy đủ mọi phạm vi (`PRIVATE`, `BRANCH`, `CLAN`).
 * - Trưởng chi (`isBranchHead` của chi đó) hoặc thành viên cùng chi (`TRONG_CHI`): xem được `BRANCH` và `CLAN`; bị che `PRIVATE`.
 * - Thành viên khác chi: chỉ xem được `CLAN`; bị che `BRANCH` và `PRIVATE`.
 */
export function canViewerSeeScope(
  scope: VisibilityScope,
  targetBranchId: string | null,
  isOwner: boolean,
  viewer: ProfileViewerContext,
): { allowed: boolean; deniedMessage: string | null } {
  if (isOwner || viewer.policy.isClanHead(viewer.user, viewer.clanId)) {
    return { allowed: true, deniedMessage: null };
  }

  if (scope === VisibilityScope.CLAN) {
    return { allowed: true, deniedMessage: null };
  }

  if (scope === VisibilityScope.BRANCH) {
    const isSameBranch =
      viewer.viewerBranchId !== null &&
      targetBranchId !== null &&
      viewer.viewerBranchId === targetBranchId;
    const isTargetBranchHead =
      targetBranchId !== null && viewer.policy.isBranchHead(viewer.user, targetBranchId);

    if (isSameBranch || isTargetBranchHead) {
      return { allowed: true, deniedMessage: null };
    }
    return {
      allowed: false,
      deniedMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ thành viên cùng chi mới xem được)',
    };
  }

  return {
    allowed: false,
    deniedMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ chủ hồ sơ hoặc Trưởng họ mới xem được)',
  };
}

/**
 * Lọc một trường cá nhân theo cấu hình riêng tư.
 * Luôn kiểm tra quyền xem TRƯỚC khi kiểm tra giá trị rỗng để không rò rỉ việc trường đó có dữ liệu hay không.
 */
export function evaluateSensitiveField(
  rawValue: string | null | undefined,
  scope: VisibilityScope,
  targetBranchId: string | null,
  isOwner: boolean,
  hasPrivacyOwner: boolean,
  viewer: ProfileViewerContext,
): SensitiveFieldDto {
  const normalized = rawValue?.trim() ? rawValue.trim() : null;

  if (!hasPrivacyOwner) {
    return {
      state: normalized ? 'VISIBLE' : 'NOT_PROVIDED',
      value: normalized,
      isPrivate: false,
      scope: null,
      hiddenMessage: null,
    };
  }

  const { allowed, deniedMessage } = canViewerSeeScope(scope, targetBranchId, isOwner, viewer);
  if (!allowed) {
    return {
      state: 'HIDDEN_BY_PRIVACY',
      value: null,
      isPrivate: true,
      scope,
      hiddenMessage: deniedMessage,
    };
  }

  return {
    state: normalized ? 'VISIBLE' : 'NOT_PROVIDED',
    value: normalized,
    isPrivate: false,
    scope,
    hiddenMessage: null,
  };
}

export function buildPersonalFields(
  profile: ProfilePrivacySource,
  isOwner: boolean,
  viewer: ProfileViewerContext,
): ProfilePersonalFieldsDto {
  if (profile.status === MemberStatus.REMOVED) {
    return {
      phone: { ...ANONYMOUS_SENSITIVE_FIELD },
      email: { ...ANONYMOUS_SENSITIVE_FIELD },
      address: { ...ANONYMOUS_SENSITIVE_FIELD },
      hometown: { ...ANONYMOUS_SENSITIVE_FIELD },
      birthDate: { ...ANONYMOUS_SENSITIVE_FIELD },
      bio: { ...ANONYMOUS_SENSITIVE_FIELD },
      portraitMediaId: { ...ANONYMOUS_SENSITIVE_FIELD },
    };
  }

  const hasPrivacyOwner = profile.accountId !== null || profile.privacy != null;
  const scopes = mapPrivacySettingsDto(profile.id, profile.privacy);

  // Chỉ hiển thị thông tin liên hệ người dùng chủ động khai trên hồ sơ (MemberProfile.phone / email),
  // tuyệt đối không fallback sang Account.phone / Account.email (thông tin đăng nhập).
  const rawPhone = profile.phone ?? null;
  const rawEmail = profile.email ?? null;
  const rawBirthDate = profile.birthDate ? profile.birthDate.toISOString().slice(0, 10) : null;

  return {
    phone: evaluateSensitiveField(
      rawPhone,
      scopes.phoneScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    email: evaluateSensitiveField(
      rawEmail,
      scopes.emailScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    address: evaluateSensitiveField(
      profile.address ?? null,
      scopes.addressScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    hometown: evaluateSensitiveField(
      profile.hometown ?? null,
      scopes.hometownScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    birthDate: evaluateSensitiveField(
      rawBirthDate,
      scopes.birthDateScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    bio: evaluateSensitiveField(
      profile.bio ?? null,
      scopes.bioScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    portraitMediaId: evaluateSensitiveField(
      profile.portraitMediaId ?? null,
      scopes.avatarScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
  };
}

export function mapRelationItem(
  node: ProfileRelationNodeSource,
  isDivorced = false,
): ProfileRelationItemDto {
  if (node.status === MemberStatus.REMOVED) {
    return {
      id: node.id,
      displayName: ANONYMOUS_PROFILE_NAME,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
      isDivorced: false,
      gender: null,
      generation: node.generation,
      branchId: node.branchId ?? null,
      branchName: node.branch?.name ?? null,
    };
  }

  return {
    id: node.id,
    displayName: node.fullName,
    status: node.status,
    isAnonymous: false,
    isDivorced,
    gender: node.gender ?? null,
    generation: node.generation,
    branchId: node.branchId ?? null,
    branchName: node.branch?.name ?? null,
  };
}

export function mapProfileRelations(
  profileId: string,
  relationships: readonly ProfileRelationshipSource[],
  profileStatus?: MemberStatus,
): ProfileRelationsDto {
  const parentsMap = new Map<string, ProfileRelationItemDto>();
  const spousesMap = new Map<string, ProfileRelationItemDto>();
  const childrenMap = new Map<string, ProfileRelationItemDto>();

  for (const rel of relationships) {
    if (rel.type === RelationType.PARENT_CHILD) {
      if (rel.toId === profileId && rel.from) {
        parentsMap.set(rel.from.id, mapRelationItem(rel.from, false));
      } else if (rel.fromId === profileId && rel.to) {
        childrenMap.set(rel.to.id, mapRelationItem(rel.to, false));
      }
    } else if (rel.type === RelationType.SPOUSE) {
      const selfNode = rel.fromId === profileId ? rel.from : rel.to;
      const other = rel.fromId === profileId ? rel.to : rel.from;
      if (other) {
        const neitherRemoved =
          profileStatus !== MemberStatus.REMOVED &&
          selfNode?.status !== MemberStatus.REMOVED &&
          other.status !== MemberStatus.REMOVED;
        const isDivorced =
          neitherRemoved && rel.endReason === RelationshipEndReason.DIVORCED;
        spousesMap.set(other.id, mapRelationItem(other, isDivorced));
      }
    }
  }

  const spouses = Array.from(spousesMap.values()).sort(
    (a, b) => Number(a.isDivorced) - Number(b.isDivorced),
  );

  return {
    parents: Array.from(parentsMap.values()),
    spouses,
    children: Array.from(childrenMap.values()),
  };
}

export function buildProfileEvents(profile: ProfilePrivacySource): ProfileEventItemDto[] {
  if (profile.status !== MemberStatus.DECEASED || !profile.deathDate) {
    return [];
  }

  const d = profile.deathDate;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return [
    {
      id: `anniversary-${profile.id}`,
      title: `Ngày giỗ ${profile.fullName}`,
      dateLabel: `${dd}/${mm}${profile.deathCalendar === CalendarType.LUNAR ? ' (Âm lịch)' : ' (Dương lịch)'}`,
      calendarType: profile.deathCalendar ?? CalendarType.SOLAR,
      kind: 'ANNIVERSARY',
    },
  ];
}

/**
 * Mapper chuẩn hóa cho mỗi item hồ sơ (dùng chung cho `GET /api/profiles`, `GET /api/profiles/:id`,
 * `GET /api/profiles/:id/detail` và `PATCH /api/profiles/me`).
 * Đảm bảo mọi trường bị che theo `PrivacySetting` đều trả `null` ở cả top-level lẫn `personalFields`.
 */
export function mapProfileListItem(
  profile: ProfilePrivacySource,
  viewer: ProfileViewerContext,
): ProfileListItemDto {
  const createdAt = profile.createdAt ?? new Date(0);
  const updatedAt = profile.updatedAt ?? createdAt;
  const branchName = profile.branch?.name ?? null;
  const version = profile.version ?? 1;

  if (profile.status === MemberStatus.REMOVED) {
    const personalFields = buildPersonalFields(profile, false, viewer);
    return {
      id: profile.id,
      clanId: profile.clanId,
      branchId: profile.branchId,
      branchName,
      fullName: ANONYMOUS_PROFILE_NAME,
      displayName: ANONYMOUS_PROFILE_NAME,
      gender: null,
      phone: null,
      email: null,
      address: null,
      hometown: null,
      portraitMediaId: null,
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
      generation: profile.generation,
      version,
      hasAccount: false,
      contact: {
        phone: personalFields.phone,
        email: personalFields.email,
        address: personalFields.address,
      },
      personalFields,
      createdAt,
      updatedAt,
    };
  }

  const isOwner = isProfileOwner(profile, viewer.user);
  const personalFields = buildPersonalFields(profile, isOwner, viewer);

  return {
    id: profile.id,
    clanId: profile.clanId,
    branchId: profile.branchId,
    branchName,
    fullName: profile.fullName,
    displayName: profile.fullName,
    gender: profile.gender,
    phone: personalFields.phone.value,
    email: personalFields.email.value,
    address: personalFields.address.value,
    hometown: personalFields.hometown.value,
    portraitMediaId: personalFields.portraitMediaId.value,
    bio: personalFields.bio.value,
    birthDate: personalFields.birthDate.isPrivate ? null : (profile.birthDate ?? null),
    deathDate: profile.deathDate ?? null,
    deathCalendar: profile.deathCalendar ?? null,
    status: profile.status,
    isAnonymous: false,
    generation: profile.generation,
    version,
    hasAccount: profile.accountId !== null,
    contact: {
      phone: personalFields.phone,
      email: personalFields.email,
      address: personalFields.address,
    },
    personalFields,
    createdAt,
    updatedAt,
  };
}

/**
 * Mapper cho `GET /api/profiles/:id` và `PATCH /api/profiles/me`.
 */
export function mapProfileById(
  profile: ProfilePrivacySource,
  relationships: readonly ProfileRelationshipSource[],
  viewer: ProfileViewerContext,
): ProfileByIdDto {
  const base = mapProfileListItem(profile, viewer);
  const isOwner = profile.status !== MemberStatus.REMOVED && isProfileOwner(profile, viewer.user);

  return {
    ...base,
    isOwner,
    relations: mapProfileRelations(profile.id, relationships, profile.status),
    events: buildProfileEvents(profile),
  };
}

/**
 * Mapper cho `GET /api/profiles/:id/detail` (ngăn kéo UI-10).
 */
export function mapProfileDetail(
  profile: ProfilePrivacySource,
  relationships: readonly ProfileRelationshipSource[],
  viewer: ProfileViewerContext,
): ProfileDetailDto {
  const mapped = mapProfileById(profile, relationships, viewer);

  return {
    id: mapped.id,
    displayName: mapped.displayName,
    status: mapped.status,
    isAnonymous: mapped.isAnonymous,
    isOwner: mapped.isOwner,
    gender: mapped.gender,
    generation: mapped.generation,
    branchId: mapped.branchId,
    branchName: mapped.branchName,
    birthDate: mapped.birthDate ? mapped.birthDate.toISOString().slice(0, 10) : null,
    deathDate: mapped.deathDate ? mapped.deathDate.toISOString().slice(0, 10) : null,
    deathCalendar: mapped.deathCalendar,
    bio: mapped.bio,
    hometown: mapped.hometown,
    portraitMediaId: mapped.portraitMediaId,
    version: mapped.version,
    hasAccount: mapped.hasAccount,
    contact: mapped.contact,
    personalFields: mapped.personalFields,
    relations: mapped.relations,
    events: mapped.events,
  };
}
