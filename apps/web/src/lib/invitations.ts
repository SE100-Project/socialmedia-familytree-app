import { api, isMockMode } from './api';
import type { PaginatedResult, RequestStatus } from './genealogy-api';
export const invitationsEnabled = import.meta.env.VITE_ENABLE_INVITATIONS !== 'false';
export type InviteTarget = {
  targetAccountCode: string;
  targetProfileId: string;
  proposedRole?: string;
};
export type Invitation = {
  id: string;
  senderId: string;
  senderName?: string;
  targetId: string;
  targetProfileId: string | null;
  status: RequestStatus;
  createdAt: string;
  proposedRole: string | null;
  sender: { accountCode: string };
  target?: { accountCode: string };
  targetProfile: {
    clanId?: string;
    branchId?: string | null;
    fullName: string;
    clan: { id?: string; name: string };
    branch: { id?: string; name: string } | null;
  } | null;
};
export const invitations = {
  received: () => api<PaginatedResult<Invitation>>('/invitations/me?status=PENDING&limit=50'),
  sent: (cursor?: string) =>
    api<PaginatedResult<Invitation>>(
      '/invitations?limit=10' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
    ),
  send: (target: InviteTarget) =>
    api<{ message: string; data: Invitation }>('/invitations', {
      method: 'POST',
      body: JSON.stringify({
        ...target,
        targetAccountCode: target.targetAccountCode.trim().toUpperCase(),
      }),
    }),
  respond: (id: string, action: 'accept' | 'decline' | 'cancel') =>
    api<{ message: string }>('/invitations/' + id + '/' + action, { method: 'POST' }),
};
