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
}

export interface ProfileEventItem {
  id: string;
  title: string;
  dateLabel: string;
  calendarType: CalendarType;
  kind: 'ANNIVERSARY' | 'EVENT';
}

export interface ProfileDetailView {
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
  contact: {
    phone: SensitiveFieldView;
    address: SensitiveFieldView;
  };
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
  viewerBranchId: string | null,
  targetBranchId: string | null,
): SensitiveFieldView {
  const normalized = rawValue?.trim() ? rawValue.trim() : null;

  if (!normalized) {
    return {
      state: 'NOT_PROVIDED',
      value: null,
      scope: isOwner ? scope : null,
      hiddenMessage: null,
    };
  }

  if (isOwner || scope === 'CLAN') {
    return {
      state: 'VISIBLE',
      value: normalized,
      scope,
      hiddenMessage: null,
    };
  }

  if (scope === 'BRANCH') {
    const sameBranch =
      viewerBranchId !== null && targetBranchId !== null && viewerBranchId === targetBranchId;
    if (sameBranch) {
      return {
        state: 'VISIBLE',
        value: normalized,
        scope,
        hiddenMessage: null,
      };
    }
    return {
      state: 'HIDDEN_BY_PRIVACY',
      value: null,
      scope: null,
      hiddenMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ thành viên cùng chi mới xem được)',
    };
  }

  return {
    state: 'HIDDEN_BY_PRIVACY',
    value: null,
    scope: null,
    hiddenMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ chủ hồ sơ mới xem được)',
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
    }
  }

  const relations = {
    parents: Array.from(parentIds).map((id) => toRelationItem(profileById.get(id)!, branchNameById)),
    spouses: Array.from(spouseIds).map((id) => toRelationItem(profileById.get(id)!, branchNameById)),
    children: Array.from(childIds).map((id) => toRelationItem(profileById.get(id)!, branchNameById)),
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

  const phone = evaluateSensitiveField(
    contact?.phone,
    contact?.phoneScope ?? 'BRANCH',
    isOwner,
    viewerBranchId,
    target.branchId,
  );
  const address = evaluateSensitiveField(
    contact?.address,
    contact?.addressScope ?? 'BRANCH',
    isOwner,
    viewerBranchId,
    target.branchId,
  );

  const computedEvents: ProfileEventItem[] = [...events];
  if (target.status === 'DECEASED' && target.deathDate) {
    const calendarType: CalendarType = target.deathCalendar ?? 'SOLAR';
    computedEvents.push({
      id: `anniversary-${target.id}`,
      title: `Ngày giỗ hằng năm (${target.fullName})`,
      dateLabel: formatDayMonth(target.deathDate),
      calendarType,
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
    hasAccount: target.accountId !== null,
    contact: {
      phone,
      address,
    },
    relations,
    events: computedEvents,
  };
}

export const profileDetailApi = {
  async getProfileDetail(profileId: string): Promise<ProfileDetailView> {
    try {
      return await api<ProfileDetailView>(`/profiles/${encodeURIComponent(profileId)}/detail`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        const [target, relationships, profilesRes, branchesRes] = await Promise.all([
          genealogyApi.getProfile(profileId),
          genealogyApi.listRelationships(profileId),
          genealogyApi.listProfiles({ limit: 100 }),
          genealogyApi.listBranches(50),
        ]);
        return buildProfileDetailView({
          target,
          viewerProfileId: null,
          viewerBranchId: null,
          relationships,
          allProfiles: profilesRes.items,
          branches: branchesRes.items,
          contact: null,
        });
      }
      throw error;
    }
  },
};
