import { api } from './api';

export type Gender = 'MALE' | 'FEMALE' | 'OTHER';
export type MemberStatus = 'ALIVE' | 'DECEASED' | 'REMOVED';
export type CalendarType = 'SOLAR' | 'LUNAR';
export type RelationType = 'PARENT_CHILD' | 'SPOUSE';
export type JoinRequestKind = 'BY_CLAN_CODE' | 'BY_ACCOUNT_CODE';
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface CreateJoinRequestPayload {
  kind: JoinRequestKind;
  referenceCode: string;
  /** Bắt buộc: quan hệ với người thân (FR-04) hoặc vai vế/vị trí đề nghị (FR-05). */
  declaredRelation: string;
  branchId?: string;
  targetProfileId?: string;
}

export interface JoinRequestRecord {
  id: string;
  requesterId: string;
  kind: JoinRequestKind;
  referenceCode: string;
  declaredRelation: string | null;
  targetProfileId: string | null;
  status: RequestStatus;
  createdAt: string;
}

export interface MyJoinRequestItem extends JoinRequestRecord {
  targetClanId?: string | null;
  targetBranchId?: string | null;
  routing: {
    clanId: string;
    branchId: string | null;
    routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
  } | null;
  decision?: {
    approved: boolean;
    reason: string | null;
    decidedAt?: string;
  } | null;
}

export interface JoinRequestInboxItem extends JoinRequestRecord {
  targetClanId?: string | null;
  targetBranchId?: string | null;
  requester: {
    id: string;
    accountCode: string | null;
    displayName?: string | null;
    phone: string | null;
    email: string | null;
    status: string;
    createdAt: string;
    /** Giới tính / ngày sinh người xin tự khai khi đăng ký (có thể null với tài khoản cũ). */
    gender?: Gender | null;
    birthDate?: string | null;
  };
  targetScope: {
    clanId: string;
    branchId: string | null;
    routedToRole?: 'CLAN_HEAD' | 'BRANCH_HEAD';
  };
  decision?: {
    approved: boolean;
    reason: string | null;
    decidedAt?: string;
  } | null;
}

export interface ApproveJoinRequestPayload {
  profileId?: string;
  newProfileData?: {
    fullName: string;
    gender: Gender;
    birthDate?: string;
    generation?: number;
    branchId?: string;
  };
  reason?: string;
}

export interface JoinRequestActionResult {
  success: boolean;
  message: string;
  profileId?: string;
  clanId?: string;
}

export interface CreateJoinRequestResponse {
  message: string;
  data: JoinRequestRecord;
  routing: {
    clanId: string;
    branchId: string | null;
    routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
  };
}

export interface Clan {
  id: string;
  clanCode: string;
  name: string;
  createdAt: string;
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
  accountId?: string | null;
  hasAccount?: boolean;
  fullName: string;
  gender: Gender | null;
  bio: string | null;
  birthDate: string | null;
  deathDate: string | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  portraitMediaId?: string | null;
  personalFields?: {
    birthDate?: { isPrivate: boolean };
    bio?: { isPrivate: boolean };
    portraitMediaId?: { isPrivate: boolean };
  };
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

export const genealogyApi = {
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

  listBranches: (limit = 50) => api<PaginatedResult<BranchView>>(`/branches?limit=${limit}`),

  createBranch: (name: string) =>
    api<BranchView>('/branches', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  updateBranch: (id: string, payload: { name?: string; branchHeadProfileId?: string | null }) =>
    api<BranchView>(`/branches/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listProfiles: (
    params: {
      limit?: number;
      cursor?: string;
      branchId?: string;
      generation?: number;
      status?: MemberStatus;
      search?: string;
      unlinkedOnly?: boolean;
    } = {},
  ) => {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 50));
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.generation) qs.set('generation', String(params.generation));
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.unlinkedOnly) qs.set('unlinkedOnly', 'true');
    return api<PaginatedResult<MemberProfile>>(`/profiles?${qs.toString()}`);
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
    api<CreateJoinRequestResponse>('/join-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMyJoinRequests: () => api<MyJoinRequestItem[]>('/join-requests/me'),

  cancelJoinRequest: (id: string) =>
    api<{ success: boolean; message: string }>(`/join-requests/${id}/cancel`, {
      method: 'POST',
    }),

  listJoinRequests: (
    params?:
      | RequestStatus
      | {
          status?: RequestStatus;
          clanId?: string;
          branchId?: string;
          limit?: number;
          cursor?: string;
        },
  ) => {
    const qs = new URLSearchParams();
    if (typeof params === 'string') {
      qs.set('status', params);
    } else if (params) {
      if (params.status) qs.set('status', params.status);
      if (params.clanId) qs.set('clanId', params.clanId);
      if (params.branchId) qs.set('branchId', params.branchId);
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.cursor) qs.set('cursor', params.cursor);
    }
    const query = qs.toString();
    return api<PaginatedResult<JoinRequestInboxItem>>(`/join-requests${query ? `?${query}` : ''}`);
  },

  approveJoinRequest: (id: string, payload: ApproveJoinRequestPayload) =>
    api<JoinRequestActionResult>(`/join-requests/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rejectJoinRequest: (id: string, reason: string) =>
    api<JoinRequestActionResult>(`/join-requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};
