import { api } from './api';

export type Gender = 'MALE' | 'FEMALE' | 'OTHER';
export type MemberStatus = 'ALIVE' | 'DECEASED' | 'REMOVED';
export type CalendarType = 'SOLAR' | 'LUNAR';
export type RelationType = 'PARENT_CHILD' | 'SPOUSE';
export type JoinRequestKind = 'BY_CLAN_CODE' | 'BY_ACCOUNT_CODE';
export type JoinRequestStatus =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'NEED_MORE_INFO';

export interface Clan {
  id: string;
  clanCode: string;
  name: string;
  createdAt: string;
}

export interface ClanInitStatus {
  initialized: boolean;
  canInitialize: boolean;
  reason: string | null;
}

export interface BranchHeadSummary {
  accountId: string;
  profileId: string | null;
  fullName: string | null;
}

export interface BranchView {
  id: string;
  clanId: string;
  name: string;
  memberCount: number;
  branchHead: BranchHeadSummary | null;
}

export interface MemberProfile {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  bio: string | null;
  birthDate: string | null;
  deathDate: string | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Relationship {
  id: string;
  type: RelationType;
  fromId: string;
  toId: string;
  startDate: string | null;
  active: boolean;
}

export interface JoinRequestItem {
  id: string;
  clanId: string;
  requesterId: string;
  kind: JoinRequestKind;
  referenceCode: string;
  declaredRelation: string | null;
  status: JoinRequestStatus;
  createdAt: string;
  updatedAt?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export interface CreateClanPayload {
  name: string;
  clanCode?: string;
  ancestor: {
    fullName: string;
    gender: Gender;
    birthDate?: string;
    deathDate?: string;
    deathCalendar?: CalendarType;
    status?: 'ALIVE' | 'DECEASED';
    bio?: string;
  };
  creator: {
    fullName: string;
    gender: Gender;
    birthDate?: string;
    generation?: number;
    bio?: string;
  };
}

export interface CreateProfilePayload {
  branchId?: string;
  fullName: string;
  gender: Gender;
  birthDate?: string;
  deathDate?: string;
  deathCalendar?: CalendarType;
  status?: 'ALIVE' | 'DECEASED';
  generation?: number;
  bio?: string;
}

export interface UpdateProfilePayload {
  expectedUpdatedAt: string;
  branchId?: string | null;
  fullName?: string;
  gender?: Gender;
  birthDate?: string | null;
  deathDate?: string | null;
  deathCalendar?: CalendarType | null;
  status?: 'ALIVE' | 'DECEASED';
  generation?: number | null;
  bio?: string | null;
}

export interface CreateRelationshipPayload {
  type: RelationType;
  fromId: string;
  toId: string;
  startDate?: string;
}

export interface CreateJoinRequestPayload {
  kind: JoinRequestKind;
  referenceCode: string;
  declaredRelation?: string;
}

export const genealogyApi = {
  getClanInitStatus: () => api<ClanInitStatus>('/clans/init-status'),

  getCurrentClan: () => api<Clan>('/clans/current'),

  createClan: (payload: CreateClanPayload) =>
    api<{
      clan: Clan;
      ancestorProfile: MemberProfile;
      creatorProfile: MemberProfile;
      role: 'CLAN_HEAD';
    }>('/clans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listBranches: (params: number | { limit?: number; search?: string } = 50) => {
    const qs = new URLSearchParams();
    if (typeof params === 'number') {
      qs.set('limit', String(params));
    } else {
      qs.set('limit', String(params.limit ?? 50));
      if (params.search?.trim()) qs.set('search', params.search.trim());
    }
    return api<PaginatedResult<BranchView>>(`/branches?${qs.toString()}`);
  },

  createBranch: (name: string, branchHeadProfileId?: string) =>
    api<BranchView>('/branches', {
      method: 'POST',
      body: JSON.stringify({
        name,
        ...(branchHeadProfileId ? { branchHeadProfileId } : {}),
      }),
    }),

  updateBranch: (id: string, payload: { name?: string; branchHeadProfileId?: string | null }) =>
    api<BranchView>(`/branches/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listProfiles: (
    params: {
      limit?: number;
      branchId?: string;
      generation?: number;
      status?: MemberStatus;
      search?: string;
    } = {},
  ) => {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 50));
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.generation) qs.set('generation', String(params.generation));
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    return api<PaginatedResult<MemberProfile>>(`/profiles?${qs.toString()}`);
  },

  findDuplicateProfiles: (params: {
    fullName: string;
    birthDate?: string;
    excludeProfileId?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set('fullName', params.fullName.trim());
    if (params.birthDate) qs.set('birthDate', params.birthDate);
    if (params.excludeProfileId) qs.set('excludeProfileId', params.excludeProfileId);
    return api<MemberProfile[]>(`/profiles/duplicates?${qs.toString()}`);
  },

  getProfile: (id: string) => api<MemberProfile>(`/profiles/${id}`),

  createProfile: (payload: CreateProfilePayload) =>
    api<MemberProfile>('/profiles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProfile: (id: string, payload: UpdateProfilePayload) =>
    api<MemberProfile>(`/profiles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  softDeleteProfile: (id: string, expectedUpdatedAt?: string) => {
    const qs = expectedUpdatedAt
      ? `?expectedUpdatedAt=${encodeURIComponent(expectedUpdatedAt)}`
      : '';
    return api<MemberProfile>(`/profiles/${id}${qs}`, { method: 'DELETE' });
  },

  listRelationships: (profileId?: string) => {
    const qs = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return api<Relationship[]>(`/relationships${qs}`);
  },

  createRelationship: (payload: CreateRelationshipPayload) =>
    api<Relationship>('/relationships', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createJoinRequest: (payload: CreateJoinRequestPayload) =>
    api<JoinRequestItem>('/join-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listJoinRequests: () => api<JoinRequestItem[]>('/join-requests'),

  cancelJoinRequest: (id: string) =>
    api<JoinRequestItem>(`/join-requests/${id}/cancel`, {
      method: 'POST',
    }),
};
