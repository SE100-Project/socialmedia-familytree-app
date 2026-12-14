import { api, isMockMode } from './api';

// UC-06 provisional contract until B1-10 is available.
export const invitationsEnabled =
  isMockMode() || import.meta.env.VITE_ENABLE_INVITATIONS === 'true';
export type InviteTarget = { targetId: string; targetProfileId: string };
export type Invitation = InviteTarget & {
  id: string;
  senderId: string;
  senderName: string;
  profileName: string;
  clanName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
};
export type Choice = { id: string; label: string };
export type Candidates = { accounts: Choice[]; profiles: Choice[] };
export const invitations = {
  candidates: () => api<Candidates>('/invitations/candidates'),
  received: () => api<Invitation[]>('/invitations'),
  send: (target: InviteTarget) =>
    api<Invitation>('/invitations', {
      method: 'POST',
      body: JSON.stringify(target),
    }),
  respond: (id: string, decision: 'accept' | 'reject') =>
    api<Invitation>('/invitations/' + id + '/' + decision, { method: 'POST' }),
};
