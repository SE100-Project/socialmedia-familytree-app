import { ApiError, api } from './api';
import {
  genealogyApi,
  type BranchView,
  type CalendarType,
  type Gender,
  type MemberProfile,
  type MemberStatus,
  type Relationship,
} from './genealogy-api';

export type VisibilityScope = 'PRIVATE' | 'BRANCH' | 'CLAN';
export type SensitiveFieldState = 'VISIBLE' | 'HIDDEN_BY_PRIVACY' | 'NOT_PROVIDED';

export interface SensitiveFieldView {
  state: SensitiveFieldState;
  value: string | null;
  scope: VisibilityScope | null;
  hiddenMessage: string | null;
}

export interface ProfileRelationItem {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
  generation: number | null;
  branchName: string | null;
  /** Chỉ có ở vợ hoặc chồng. */
  isDivorced?: boolean;
}

export interface ProfileEventItem {
  id: string;
  title: string;
  dateLabel: string;
  calendarType: CalendarType | null;
  kind: 'ANNIVERSARY' | 'EVENT';
}

export interface ProfilePersonalFieldsView {
  phone: SensitiveFieldView;
  email: SensitiveFieldView;
  address: SensitiveFieldView;
  hometown: SensitiveFieldView;
  birthDate: SensitiveFieldView;
  bio: SensitiveFieldView;
  portraitMediaId: SensitiveFieldView;
}

export interface ProfilePrivacySettingsView {
  profileId: string;
  phoneScope: VisibilityScope;
  emailScope: VisibilityScope;
  addressScope: VisibilityScope;
  hometownScope: VisibilityScope;
  birthDateScope: VisibilityScope;
  bioScope: VisibilityScope;
  avatarScope: VisibilityScope;
  updatedAt: string | null;
}

export interface UpdateMyProfilePayload {
  expectedVersion: number;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  hometown?: string | null;
  birthDate?: string | null;
  bio?: string | null;
}

export interface UpdateMyPrivacyPayload {
  phoneScope?: VisibilityScope;
  emailScope?: VisibilityScope;
  addressScope?: VisibilityScope;
  hometownScope?: VisibilityScope;
  birthDateScope?: VisibilityScope;
  bioScope?: VisibilityScope;
  avatarScope?: VisibilityScope;
}

export interface ProfileDetailView {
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
  hometown?: string | null;
  version?: number;
  hasAccount: boolean;
  contact: {
    phone: SensitiveFieldView;
    email?: SensitiveFieldView;
    address: SensitiveFieldView;
  };
  personalFields?: ProfilePersonalFieldsView;
  relations: {
    parents: ProfileRelationItem[];
    spouses: ProfileRelationItem[];
    children: ProfileRelationItem[];
  };
  events: ProfileEventItem[];
}

export interface ProfilePrivacyContactInput {
  phone?: string | null;
  address?: string | null;
  phoneScope?: VisibilityScope;
  addressScope?: VisibilityScope;
}

export interface BuildProfileDetailInput {
  target: MemberProfile;
  viewerProfileId: string | null;
  viewerBranchId: string | null;
  viewerIsClanHead?: boolean;
  relationships: readonly Relationship[];
  allProfiles: readonly MemberProfile[];
  branches: readonly Pick<BranchView, 'id' | 'name'>[];
  contact?: ProfilePrivacyContactInput | null;
  events?: readonly ProfileEventItem[];
}

function toRelationItem(
  profile: MemberProfile,
  branchNameById: ReadonlyMap<string, string>,
): ProfileRelationItem {
  const branchName = profile.branchId ? (branchNameById.get(profile.branchId) ?? null) : null;
  if (profile.status === 'REMOVED') {
    return {
      id: profile.id,
      displayName: 'Khuyết danh',
      status: 'REMOVED',
      isAnonymous: true,
      generation: profile.generation,
      branchName,
    };
  }
  return {
    id: profile.id,
    displayName: profile.fullName,
    status: profile.status,
    isAnonymous: false,
    generation: profile.generation,
    branchName,
  };
}

function evaluateSensitiveField(
  rawValue: string | null | undefined,
  scope: VisibilityScope,
  isOwner: boolean,
  viewerIsClanHead: boolean,
  viewerBranchId: string | null,
  targetBranchId: string | null,
  hasPrivacyOwner: boolean,
): SensitiveFieldView {
  const normalized = rawValue?.trim() ? rawValue.trim() : null;

  // Nếu hồ sơ chưa liên kết tài khoản (hoặc đã mất không có cài đặt riêng tư), không ẩn theo privacy.
  if (!hasPrivacyOwner) {
    return {
      state: normalized ? 'VISIBLE' : 'NOT_PROVIDED',
      value: normalized,
      scope: null,
      hiddenMessage: null,
    };
  }

  // Kiểm tra quyền xem TRƯỚC khi kiểm tra rỗng để tránh rò rỉ trạng thái có/không có dữ liệu.
  // Đồng bộ ma trận quyền với BE (profile-privacy.mapper.ts): chủ hồ sơ hoặc Trưởng họ xem được cả PRIVATE.
  const hasFullAccess = isOwner || viewerIsClanHead;
  let canView = hasFullAccess || scope === 'CLAN';
  let deniedMessage = 'Đã ẩn theo cài đặt riêng tư (Chỉ chủ hồ sơ hoặc Trưởng họ mới xem được)';

  if (!canView && scope === 'BRANCH') {
    canView =
      viewerBranchId !== null && targetBranchId !== null && viewerBranchId === targetBranchId;
    deniedMessage = 'Đã ẩn theo cài đặt riêng tư (Chỉ thành viên cùng chi mới xem được)';
  }

  if (!canView) {
    return {
      state: 'HIDDEN_BY_PRIVACY',
      value: null,
      scope: null,
      hiddenMessage: deniedMessage,
    };
  }

  if (!normalized) {
    return {
      state: 'NOT_PROVIDED',
      value: null,
      scope: hasFullAccess ? scope : null,
      hiddenMessage: null,
    };
  }

  return {
    state: 'VISIBLE',
    value: normalized,
    scope,
    hiddenMessage: null,
  };
}

function formatDayMonth(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
}

export function buildProfileDetailView(input: BuildProfileDetailInput): ProfileDetailView {
  const {
    target,
    viewerProfileId,
    viewerBranchId,
    viewerIsClanHead = false,
    relationships,
    allProfiles,
    branches,
    contact,
    events = [],
  } = input;

  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
  const profileById = new Map(allProfiles.map((p) => [p.id, p]));
  const targetBranchName = target.branchId ? (branchNameById.get(target.branchId) ?? null) : null;
  const isOwner = viewerProfileId !== null && viewerProfileId === target.id;

  const parentIds = new Set<string>();
  const spouseIds = new Set<string>();
  const divorcedSpouseIds = new Set<string>();
  const childIds = new Set<string>();

  for (const rel of relationships) {
    if (!rel.active) continue;
    if (rel.type === 'PARENT_CHILD') {
      if (rel.toId === target.id && profileById.has(rel.fromId)) {
        parentIds.add(rel.fromId);
      } else if (rel.fromId === target.id && profileById.has(rel.toId)) {
        childIds.add(rel.toId);
      }
    } else if (rel.type === 'SPOUSE') {
      if (rel.fromId === target.id && profileById.has(rel.toId)) {
        spouseIds.add(rel.toId);
      } else if (rel.toId === target.id && profileById.has(rel.fromId)) {
        spouseIds.add(rel.fromId);
      }
      if (rel.endReason === 'DIVORCED') {
        divorcedSpouseIds.add(rel.fromId === target.id ? rel.toId : rel.fromId);
      }
    }
  }

  const relations = {
    parents: Array.from(parentIds).map((id) =>
      toRelationItem(profileById.get(id)!, branchNameById),
    ),
    spouses: Array.from(spouseIds)
      .map((id) => {
        const spouse = profileById.get(id)!;
        return {
          ...toRelationItem(spouse, branchNameById),
          isDivorced:
            divorcedSpouseIds.has(id) && target.status !== 'REMOVED' && spouse.status !== 'REMOVED',
        };
      })
      .sort((a, b) => Number(a.isDivorced) - Number(b.isDivorced)),
    children: Array.from(childIds).map((id) =>
      toRelationItem(profileById.get(id)!, branchNameById),
    ),
  };

  if (target.status === 'REMOVED') {
    const anonymousField: SensitiveFieldView = {
      state: 'HIDDEN_BY_PRIVACY',
      value: null,
      scope: null,
      hiddenMessage: 'Hồ sơ đã ẩn danh — không hiển thị thông tin liên hệ',
    };
    return {
      id: target.id,
      displayName: 'Khuyết danh',
      status: 'REMOVED',
      isAnonymous: true,
      isOwner: false,
      gender: null,
      generation: target.generation,
      branchId: target.branchId,
      branchName: targetBranchName,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      bio: null,
      hasAccount: false,
      contact: {
        phone: { ...anonymousField },
        address: { ...anonymousField },
      },
      relations,
      events: [],
    };
  }

  const hasLinkedAccount = target.hasAccount ?? Boolean(target.accountId);
  const hasPrivacyOwner = hasLinkedAccount && target.status !== 'DECEASED';
  const phone = evaluateSensitiveField(
    contact?.phone,
    contact?.phoneScope ?? 'BRANCH',
    isOwner,
    viewerIsClanHead,
    viewerBranchId,
    target.branchId,
    hasPrivacyOwner,
  );
  const address = evaluateSensitiveField(
    contact?.address,
    contact?.addressScope ?? 'BRANCH',
    isOwner,
    viewerIsClanHead,
    viewerBranchId,
    target.branchId,
    hasPrivacyOwner,
  );

  const computedEvents: ProfileEventItem[] = [...events];
  if (target.status === 'DECEASED' && target.deathDate) {
    const isLunarRecorded = target.deathCalendar === 'LUNAR';
    computedEvents.push({
      id: `anniversary-${target.id}`,
      title: isLunarRecorded
        ? `Ngày giỗ (${target.fullName} — theo ngày mất ghi nhận)`
        : `Ngày giỗ hằng năm (${target.fullName})`,
      dateLabel: formatDayMonth(target.deathDate),
      // Chỉ gắn nhãn LUNAR nếu đã có ngày âm quy đổi; tránh gắn nhãn "Âm lịch" lên ngày dương lịch thô.
      calendarType: isLunarRecorded ? null : (target.deathCalendar ?? 'SOLAR'),
      kind: 'ANNIVERSARY',
    });
  }

  return {
    id: target.id,
    displayName: target.fullName,
    status: target.status,
    isAnonymous: false,
    isOwner,
    gender: target.gender,
    generation: target.generation,
    branchId: target.branchId,
    branchName: targetBranchName,
    birthDate: target.birthDate,
    deathDate: target.deathDate,
    deathCalendar: target.deathCalendar,
    bio: target.bio,
    version: (target as { version?: number }).version ?? 1,
    hasAccount: hasLinkedAccount,
    contact: {
      phone,
      address,
    },
    relations,
    events: computedEvents,
  };
}

function isMissingDetailEndpoint404(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 404) return false;
  return (
    /Cannot (GET|POST|PUT|PATCH|DELETE)/i.test(error.message) ||
    /Mock chưa hỗ trợ/i.test(error.message)
  );
}

async function fetchAllProfilesForDetailFallback(): Promise<MemberProfile[]> {
  const all: MemberProfile[] = [];
  let cursor: string | null = null;
  const seenCursors = new Set<string>();

  for (let page = 0; page < 50; page++) {
    const res = await genealogyApi.listProfiles({
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    all.push(...res.items);
    if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
    seenCursors.add(res.nextCursor);
    cursor = res.nextCursor;
  }

  return all;
}

export interface ProfileDetailViewerContext {
  profileId?: string | null;
  branchId?: string | null;
  isClanHead?: boolean;
}

export const profileDetailApi = {
  async getProfileDetail(
    profileId: string,
    viewerContext?: ProfileDetailViewerContext,
  ): Promise<ProfileDetailView> {
    try {
      return await api<ProfileDetailView>(`/profiles/${encodeURIComponent(profileId)}/detail`);
    } catch (error) {
      if (isMissingDetailEndpoint404(error)) {
        const [target, relationships, allProfiles, branchesRes] = await Promise.all([
          genealogyApi.getProfile(profileId),
          genealogyApi.listRelationships(profileId),
          fetchAllProfilesForDetailFallback(),
          genealogyApi.listBranches(50),
        ]);
        const viewerProfileId = viewerContext?.profileId ?? null;
        const viewerBranchId =
          viewerContext?.branchId ??
          (viewerProfileId
            ? (allProfiles.find((p) => p.id === viewerProfileId)?.branchId ?? null)
            : null);

        return buildProfileDetailView({
          target,
          viewerProfileId,
          viewerBranchId,
          viewerIsClanHead: Boolean(viewerContext?.isClanHead),
          relationships,
          allProfiles,
          branches: branchesRes.items,
          contact: null,
        });
      }
      throw error;
    }
  },

  updateMyProfile(payload: UpdateMyProfilePayload) {
    return api<ProfileDetailView>('/profiles/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getMyPrivacySettings() {
    return api<ProfilePrivacySettingsView>('/profiles/me/privacy');
  },

  updateMyPrivacySettings(payload: UpdateMyPrivacyPayload) {
    return api<ProfilePrivacySettingsView>('/profiles/me/privacy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  exportMyPersonalData(profileId?: string) {
    const qs = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return api<PersonalDataExportView>(`/profiles/me/export${qs}`);
  },

  anonymizeMyPersonalData(payload: { confirm: true; reason?: string; profileId?: string }) {
    return api<PersonalDataAnonymizationResult>('/profiles/me/anonymize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

export interface PersonalDataExportView {
  exportedAt: string;
  retentionNotice: string;
  account: {
    id: string;
    accountCode: string;
    displayName: string | null;
    phone: string;
    email: string | null;
    authType: string;
    status: string;
    gender: string | null;
    birthDate: string | null;
    createdAt: string;
  } | null;
  profile: {
    id: string;
    clanId: string;
    clanName: string | null;
    clanCode: string | null;
    branchId: string | null;
    branchName: string | null;
    fullName: string;
    gender: string;
    status: string;
    generation: number | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    hometown: string | null;
    birthDate: string | null;
    bio: string | null;
    createdAt: string;
    updatedAt: string;
  };
  privacy: ProfilePrivacySettingsView;
  roles: Array<{
    type: string;
    clanId: string;
    branchId: string | null;
    validFrom: string;
    validTo: string | null;
  }>;
  summary: {
    postCount: number;
    commentCount: number;
    contributionCount: number;
  };
}

export interface PersonalDataAnonymizationResult {
  profileId: string;
  accountId: string;
  profileStatus: string;
  accountStatus: string;
  revokedRoleCount: number;
  anonymizedAt: string;
  preservedRecords: {
    genealogyNodeAndEdges: true;
    financialTransactions: true;
    auditLogs: true;
  };
  message: string;
}
