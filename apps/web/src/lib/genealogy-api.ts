import { api } from './api';

export type Gender = 'MALE' | 'FEMALE' | 'OTHER';
export type MemberStatus = 'ALIVE' | 'DECEASED' | 'REMOVED';
export type CalendarType = 'SOLAR' | 'LUNAR';
export type RelationType = 'PARENT_CHILD' | 'SPOUSE';
export type JoinRequestKind = 'BY_CLAN_CODE' | 'BY_ACCOUNT_CODE';
export type JoinRelationKind = 'CHILD_OF' | 'PARENT_OF' | 'SPOUSE_OF' | 'OTHER';
export type PlacementRelation = 'CHILD_OF' | 'PARENT_OF' | 'SPOUSE_OF';
export type PlacementMode = 'CONNECT' | 'UNDETERMINED';
export type CreatorRelationToAncestor = 'CHILD' | 'DESCENDANT' | 'UNKNOWN';
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface CreateJoinRequestPayload {
  kind: JoinRequestKind;
  referenceCode: string;
  /** Loại quan hệ có cấu trúc với người thân (mặc định OTHER ở server nếu bỏ trống). */
  relationKind?: JoinRelationKind;
  /** Tên người thân (bắt buộc khi BY_CLAN_CODE với CHILD_OF / PARENT_OF / SPOUSE_OF). */
  relativeName?: string;
  /** Bắt buộc khi relationKind là OTHER hoặc bỏ trống; tùy chọn với quan hệ có cấu trúc. */
  declaredRelation?: string;
  branchId?: string;
  targetProfileId?: string;
}

export interface JoinRequestRecord {
  id: string;
  requesterId: string;
  kind: JoinRequestKind;
  referenceCode: string;
  relationKind?: JoinRelationKind | null;
  relativeName?: string | null;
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

export interface JoinRequestRelativeSummary {
  id: string;
  fullName: string;
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  status: MemberStatus;
}

export interface JoinRequestInboxItem extends JoinRequestRecord {
  targetClanId?: string | null;
  targetBranchId?: string | null;
  relativeProfileId?: string | null;
  relativeProfile?: JoinRequestRelativeSummary | null;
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

export type JoinPlacementPayload =
  | {
      mode: 'CONNECT';
      relation: PlacementRelation;
      relativeProfileId: string;
    }
  | {
      mode: 'UNDETERMINED';
    };

export interface ApproveJoinRequestPayload {
  profileId?: string;
  newProfileData?: {
    fullName: string;
    gender: Gender;
    birthDate?: string;
    generation?: number;
    branchId?: string;
  };
  placement?: JoinPlacementPayload;
  reason?: string;
}

export interface JoinRequestActionResult {
  success: boolean;
  message: string;
  profileId?: string;
  clanId?: string;
  placed?: boolean;
  placement?:
    | {
        mode: 'CONNECT';
        relation: PlacementRelation;
        relativeProfileId: string;
        relationshipId: string;
      }
    | { mode: 'UNDETERMINED' }
    | null;
}

export interface EscalateJoinRequestResult {
  success: boolean;
  message: string;
  data?: JoinRequestRecord;
  routing?: {
    clanId: string;
    branchId: string | null;
    routedToRole: 'CLAN_HEAD';
  };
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
  rootProfileId?: string | null;
  createdAt: string;
}

export interface ClanStats {
  clanId: string;
  totalProfiles: number;
  aliveCount: number;
  deceasedCount: number;
  removedCount: number;
  branchCount: number;
  relationshipCount: number;
  maxGeneration: number;
}

/**
 * Tính đời dự kiến của hồ sơ khi nối với người thân:
 * - CHILD_OF: đời người thân + 1
 * - SPOUSE_OF: bằng đời người thân
 * - PARENT_OF: đời người thân - 1 (nhỏ hơn 1 thì trả null / chưa xác định)
 */
export function computeExpectedGeneration(
  relation: PlacementRelation,
  relativeGeneration: number | null | undefined,
): number | null {
  if (relativeGeneration == null || !Number.isFinite(relativeGeneration)) {
    return null;
  }
  switch (relation) {
    case 'CHILD_OF':
      return relativeGeneration + 1;
    case 'SPOUSE_OF':
      return relativeGeneration;
    case 'PARENT_OF':
      return relativeGeneration - 1 >= 1 ? relativeGeneration - 1 : null;
  }
}

export const PLACEMENT_RELATION_LABELS: Record<PlacementRelation, string> = {
  CHILD_OF: 'Là con của',
  PARENT_OF: 'Là cha/mẹ của',
  SPOUSE_OF: 'Là vợ/chồng của',
};

export const JOIN_RELATION_LABELS: Record<JoinRelationKind, string> = {
  CHILD_OF: 'Là con của',
  PARENT_OF: 'Là cha/mẹ của',
  SPOUSE_OF: 'Là vợ/chồng của',
  OTHER: 'Khác (tự mô tả)',
};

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
  endReason?: 'DIVORCED' | null;
  endDate?: string | null;
  active: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export interface IntermediateProfileInput {
  fullName: string;
  gender: Gender;
  status: 'ALIVE' | 'DECEASED';
  birthDate?: string;
}

export interface ClanInitStatus {
  initialized: boolean;
  canInitialize: boolean;
  requiresSetupCode: boolean;
  reason: string | null;
}

export interface CreateClanPayload {
  name: string;
  clanCode?: string;
  setupCode?: string;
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
    relationToAncestor?: CreatorRelationToAncestor;
    intermediates?: IntermediateProfileInput[];
  };
}

export interface PlaceProfilePayload {
  profileId: string;
  relation: PlacementRelation;
  relativeProfileId: string;
  reason: string;
}

export type PlaceProfileResult =
  | {
      mode: 'DIRECT';
      relationship?: Relationship;
      placed: boolean;
    }
  | {
      mode: 'REQUEST';
      requestId: string;
    };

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

  getClanStats: () => api<ClanStats>('/clans/current/stats'),

  getClanInitStatus: () => api<ClanInitStatus>('/clans/init-status'),

  createClan: (payload: CreateClanPayload) =>
    api<{
      clan: Clan;
      ancestorProfile: MemberProfile;
      creatorProfile: MemberProfile;
      intermediateProfiles?: MemberProfile[];
      role: 'CLAN_HEAD';
    }>('/clans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listBranches: (limit = 50, cursor?: string) =>
    api<PaginatedResult<BranchView>>(
      cursor
        ? `/branches?limit=${limit}&cursor=${encodeURIComponent(cursor)}`
        : `/branches?limit=${limit}`,
    ),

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
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 50));
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.generation) qs.set('generation', String(params.generation));
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.unlinkedOnly) qs.set('unlinkedOnly', 'true');
    return api<PaginatedResult<MemberProfile>>(
      `/profiles?${qs.toString()}`,
      signal ? { signal } : undefined,
    );
  },

  /** Tải toàn bộ trang hồ sơ (không dừng ở 100 người) phục vụ bộ chọn người thân / liên kết. */
  async listAllProfiles(
    params: {
      branchId?: string;
      generation?: number;
      status?: MemberStatus;
      search?: string;
      unlinkedOnly?: boolean;
    } = {},
  ): Promise<MemberProfile[]> {
    const all: MemberProfile[] = [];
    const seenIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 0; page < 200; page++) {
      const res = await genealogyApi.listProfiles({
        ...params,
        limit: 100,
        cursor,
      });
      for (const item of res.items ?? []) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          all.push(item);
        }
      }
      if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }
    return all;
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

  placeProfile: (payload: PlaceProfilePayload) =>
    api<PlaceProfileResult>('/relationships/place', {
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

  escalateJoinRequest: (id: string, reason: string) =>
    api<EscalateJoinRequestResult>(`/join-requests/${id}/escalate`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};

/**
 * Tải toàn bộ danh sách chi qua phân trang cursor (chống lặp cursor vô hạn).
 * Dùng chung cho các dropdown / bảng cần đủ chi thay vì `listBranches(50)`.
 */
export async function fetchAllBranches(pageSize = 100, maxPages = 200): Promise<BranchView[]> {
  const all: BranchView[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const res = await genealogyApi.listBranches(pageSize, cursor);
    for (const item of res.items ?? []) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        all.push(item);
      }
    }
    if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
    seenCursors.add(res.nextCursor);
    cursor = res.nextCursor;
  }
  return all;
}
