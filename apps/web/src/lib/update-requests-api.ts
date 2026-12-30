import { api } from './api';
import type { CalendarType, PaginatedResult } from './genealogy-api';

export type ProfileRequestType =
  | 'ADD_CHILD'
  | 'ADD_SPOUSE'
  | 'ADD_RELATIVE'
  | 'EDIT_PROFILE'
  | 'REMOVE_PROFILE'
  | 'MARK_DECEASED';

export type UpdateRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type UpdateRequestScope = 'mine' | 'inbox' | 'all';

export interface RequestMessageItem {
  id: string;
  requestId: string;
  accountId: string;
  content: string;
  createdAt: string;
  author?: { id: string; accountCode: string };
}

export interface ApprovalDecisionView {
  id: string;
  approverId: string;
  approved: boolean;
  reason: string | null;
  decidedAt: string;
}

export interface ProfileUpdateRequestRouting {
  clanId: string;
  branchId: string | null;
  routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD';
  escalated: boolean;
  escalationReason: string | null;
  /** Yêu cầu của Trưởng họ nhưng dòng họ chưa có Trưởng chi nào khác duyệt thay được. */
  noReviewer?: boolean;
}

export interface ProfileUpdateRequestView {
  id: string;
  clanId: string;
  branchId: string | null;
  requesterId: string;
  requesterName?: string;
  type: ProfileRequestType;
  subjectId: string | null;
  before: Record<string, unknown> | null;
  proposed: Record<string, unknown>;
  reason: string | null;
  status: UpdateRequestStatus;
  createdAt: string;
  decision?: ApprovalDecisionView | null;
  messages?: RequestMessageItem[];
  routing?: ProfileUpdateRequestRouting;
}

export const updateRequestsApi = {
  listRequests(params?: {
    scope?: UpdateRequestScope;
    status?: UpdateRequestStatus;
    type?: ProfileRequestType;
    cursor?: string;
    limit?: number;
  }) {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.status) qs.set('status', params.status);
    if (params?.type) qs.set('type', params.type);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return api<PaginatedResult<ProfileUpdateRequestView>>(
      `/profile-update-requests${query ? `?${query}` : ''}`,
    );
  },

  getRequest(id: string) {
    return api<ProfileUpdateRequestView>(
      `/profile-update-requests/${encodeURIComponent(id)}`,
    );
  },

  createRequest(body: {
    type: ProfileRequestType;
    subjectId?: string;
    proposed: Record<string, unknown>;
    reason: string;
  }) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>('/profile-update-requests', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  createDeathRecordRequest(body: {
    profileId: string;
    deathDate: string;
    deathCalendar?: CalendarType;
    burialPlace?: string | null;
    expectedUpdatedAt?: string;
    reason: string;
  }) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>(
      '/profile-update-requests/death-records',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  approveRequest(id: string, reason?: string) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>(
      `/profile-update-requests/${encodeURIComponent(id)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(reason?.trim() ? { reason: reason.trim() } : {}),
      },
    );
  },

  rejectRequest(id: string, reason: string) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>(
      `/profile-update-requests/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      },
    );
  },

  cancelRequest(id: string) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>(
      `/profile-update-requests/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' },
    );
  },

  escalateRequest(id: string, reason: string) {
    return api<{ data: ProfileUpdateRequestView; message?: string }>(
      `/profile-update-requests/${encodeURIComponent(id)}/escalate`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      },
    );
  },

  addMessage(id: string, content: string, requestAdditionalInfo = false) {
    return api<RequestMessageItem>(
      `/profile-update-requests/${encodeURIComponent(id)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ content: content.trim(), requestAdditionalInfo }),
      },
    );
  },
};
