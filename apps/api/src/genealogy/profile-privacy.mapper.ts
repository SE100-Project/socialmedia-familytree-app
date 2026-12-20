import { CalendarType, Gender, MemberStatus, RelationType, VisibilityScope } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';

export const ANONYMOUS_PROFILE_NAME = 'Khuyết danh';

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
  address: SensitiveFieldDto;
}

export interface ProfileRelationItemDto {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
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
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  isAnonymous: boolean;
  generation: number | null;
  hasAccount: boolean;
  contact: ProfileContactDto;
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
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  birthDate: string | null;
  deathDate: string | null;
  deathCalendar: CalendarType | null;
  bio: string | null;
  hasAccount: boolean;
  contact: ProfileContactDto;
  relations: ProfileRelationsDto;
  events: ProfileEventItemDto[];
}

export interface ProfilePrivacySource {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  createdAt?: Date;
  updatedAt?: Date;
  branch?: { name: string } | null;
  account?: { id?: string; phone?: string | null } | null;
  privacy?: {
    phoneScope: VisibilityScope;
    addressScope: VisibilityScope;
  } | null;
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
  hiddenMessage: 'Hồ sơ đã ẩn danh — không hiển thị thông tin liên hệ',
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

/**
 * Ma trận quyền xem trường nhạy cảm theo `PrivacySetting` (UC-17, UC-18 / B3-03):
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

  // VisibilityScope.PRIVATE (CHI_TOI)
  return {
    allowed: false,
    deniedMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ chủ hồ sơ hoặc Trưởng họ mới xem được)',
  };
}

/**
 * Lọc một trường nhạy cảm (SĐT / địa chỉ) theo cấu hình riêng tư và quyền người xem.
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

export function buildProfileContact(
  profile: ProfilePrivacySource,
  isOwner: boolean,
  viewer: ProfileViewerContext,
): ProfileContactDto {
  if (profile.status === MemberStatus.REMOVED) {
    return {
      phone: { ...ANONYMOUS_SENSITIVE_FIELD },
      address: { ...ANONYMOUS_SENSITIVE_FIELD },
    };
  }

  const hasPrivacyOwner = profile.accountId !== null || profile.privacy != null;
  const phoneScope = profile.privacy?.phoneScope ?? VisibilityScope.BRANCH;
  const addressScope = profile.privacy?.addressScope ?? VisibilityScope.BRANCH;

  return {
    phone: evaluateSensitiveField(
      profile.account?.phone ?? null,
      phoneScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
    // MemberProfile hiện chưa có cột address trong schema ở phạm vi B3-03; vẫn đánh giá addressScope để che quyền xem nhất quán.
    address: evaluateSensitiveField(
      null,
      addressScope,
      profile.branchId,
      isOwner,
      hasPrivacyOwner,
      viewer,
    ),
  };
}

export function mapRelationItem(node: ProfileRelationNodeSource): ProfileRelationItemDto {
  if (node.status === MemberStatus.REMOVED) {
    return {
      id: node.id,
      displayName: ANONYMOUS_PROFILE_NAME,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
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
    gender: node.gender ?? null,
    generation: node.generation,
    branchId: node.branchId ?? null,
    branchName: node.branch?.name ?? null,
  };
}

export function mapProfileRelations(
  profileId: string,
  relationships: readonly ProfileRelationshipSource[],
): ProfileRelationsDto {
  const parentsMap = new Map<string, ProfileRelationItemDto>();
  const spousesMap = new Map<string, ProfileRelationItemDto>();
  const childrenMap = new Map<string, ProfileRelationItemDto>();

  for (const rel of relationships) {
    if (rel.type === RelationType.PARENT_CHILD) {
      if (rel.toId === profileId && rel.from) {
        parentsMap.set(rel.from.id, mapRelationItem(rel.from));
      } else if (rel.fromId === profileId && rel.to) {
        childrenMap.set(rel.to.id, mapRelationItem(rel.to));
      }
    } else if (rel.type === RelationType.SPOUSE) {
      const other = rel.fromId === profileId ? rel.to : rel.from;
      if (other) {
        spousesMap.set(other.id, mapRelationItem(other));
      }
    }
  }

  return {
    parents: Array.from(parentsMap.values()),
    spouses: Array.from(spousesMap.values()),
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
 * Mapper lọc dữ liệu cho mỗi item trong `GET /api/profiles` (UC-17 / UI-12).
 * Không bao giờ trả nguyên `account.phone` hay thông tin cá nhân của hồ sơ `REMOVED`.
 */
export function mapProfileListItem(
  profile: ProfilePrivacySource,
  viewer: ProfileViewerContext,
): ProfileListItemDto {
  const createdAt = profile.createdAt ?? new Date(0);
  const updatedAt = profile.updatedAt ?? createdAt;
  const branchName = profile.branch?.name ?? null;

  if (profile.status === MemberStatus.REMOVED) {
    return {
      id: profile.id,
      clanId: profile.clanId,
      branchId: profile.branchId,
      branchName,
      fullName: ANONYMOUS_PROFILE_NAME,
      displayName: ANONYMOUS_PROFILE_NAME,
      gender: null,
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
      generation: profile.generation,
      hasAccount: false,
      contact: buildProfileContact(profile, false, viewer),
      createdAt,
      updatedAt,
    };
  }

  const isOwner = isProfileOwner(profile, viewer.user);

  return {
    id: profile.id,
    clanId: profile.clanId,
    branchId: profile.branchId,
    branchName,
    fullName: profile.fullName,
    displayName: profile.fullName,
    gender: profile.gender,
    bio: profile.bio ?? null,
    birthDate: profile.birthDate ?? null,
    deathDate: profile.deathDate ?? null,
    deathCalendar: profile.deathCalendar ?? null,
    status: profile.status,
    isAnonymous: false,
    generation: profile.generation,
    hasAccount: profile.accountId !== null,
    contact: buildProfileContact(profile, isOwner, viewer),
    createdAt,
    updatedAt,
  };
}

/**
 * Mapper cho `GET /api/profiles/:id` (UC-18): lọc riêng tư + khuyết danh + quan hệ trực hệ
 * đồng thời giữ nguyên `fullName`, `createdAt`, `updatedAt` phục vụ optimistic locking & UI hiện có.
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
    relations: mapProfileRelations(profile.id, relationships),
    events: buildProfileEvents(profile),
  };
}

/**
 * Mapper cho `GET /api/profiles/:id/detail` (UI-10 drawer): dùng chung toàn bộ ma trận quyền riêng tư.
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
    hasAccount: mapped.hasAccount,
    contact: mapped.contact,
    relations: mapped.relations,
    events: mapped.events,
  };
}
