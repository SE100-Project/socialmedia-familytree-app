import { HandCoins, Headset, UserPlus, type LucideIcon } from 'lucide-react';
import { formatMoney } from '../funds/fund-format';
import {
  getRequestTitle,
  getRequestTypeMeta,
  justRepliedToMoreInfo,
  needsMoreInfo,
} from '../genealogy/requests/request-model';
import { formatStructuredRelation, requesterName } from '../join/join-model';
import { getTodayVietnamDateKey } from '../../lib/date';
import type { ContributionView } from '../../lib/funds-api';
import type { JoinRequestInboxItem, MemberProfile, PaginatedResult } from '../../lib/genealogy-api';
import type { Language } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/server-messages';
import { daysBetween } from '../../lib/lunar';
import { SUPPORT_CATEGORY_LABELS, type SupportTicketView } from '../../lib/support-api';
import type { ProfileUpdateRequestView } from '../../lib/update-requests-api';

export type WorkGroup = 'join' | 'genealogy' | 'contribution' | 'support';

export const WORK_GROUPS: readonly WorkGroup[] = ['join', 'genealogy', 'contribution', 'support'];

export const WORK_GROUP_LABELS: Record<WorkGroup, string> = {
  join: 'Gia nhập',
  genealogy: 'Phả hệ',
  contribution: 'Đóng góp',
  support: 'Hỗ trợ',
};

export type WorkTone = 'brand' | 'success' | 'warning' | 'danger' | 'official';

export interface WorkItem {
  id: string;
  group: WorkGroup;
  icon: LucideIcon;
  tone: WorkTone;
  title: string;
  subtitle: string;
  createdAt: string;
  to: string;
  actionLabel: string;
  /** Đang chờ người gửi bổ sung: xếp cuối và không tính vào số đếm. */
  waitingForSender: boolean;
  justReplied: boolean;
}

/** Dữ liệu thô của một nguồn việc; `hasMore` khi còn trang chưa tải. */
export interface WorkList<T> {
  items: T[];
  hasMore: boolean;
}

export interface WorkSources {
  join?: WorkList<JoinRequestInboxItem>;
  genealogy?: WorkList<ProfileUpdateRequestView>;
  contribution?: WorkList<ContributionView>;
  support?: WorkList<SupportTicketView>;
}

const MAX_PAGES = 4;

/** Đi theo `nextCursor` tối đa 4 trang, dừng khi con trỏ lặp lại. */
export async function collectPages<T extends { id: string }>(
  fetchPage: (cursor?: string) => Promise<PaginatedResult<T>>,
  maxPages = MAX_PAGES,
): Promise<WorkList<T>> {
  const byId = new Map<string, T>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchPage(cursor);
    for (const item of result.items) byId.set(item.id, item);
    const next = result.nextCursor ?? undefined;
    if (!next || seen.has(next)) return { items: [...byId.values()], hasMore: false };
    seen.add(next);
    cursor = next;
  }
  return { items: [...byId.values()], hasMore: true };
}

export interface WorkContext {
  t: Translate;
  language: Language;
  profileById: Map<string, MemberProfile>;
  branchNameById: Map<string, string>;
}

function joinToWork(request: JoinRequestInboxItem, { t, branchNameById }: WorkContext): WorkItem {
  const branchId = request.targetScope.branchId;
  return {
    id: request.id,
    group: 'join',
    icon: UserPlus,
    tone: 'brand',
    title: t('{name} xin gia nhập', { name: requesterName(request) }),
    subtitle: [
      formatStructuredRelation(t, request),
      branchId ? branchNameById.get(branchId) : undefined,
    ]
      .filter(Boolean)
      .join(', '),
    createdAt: request.createdAt,
    to: `/join-requests?tab=requests&request=${encodeURIComponent(request.id)}`,
    actionLabel: 'Đối chiếu',
    waitingForSender: false,
    justReplied: false,
  };
}

function genealogyToWork(request: ProfileUpdateRequestView, context: WorkContext): WorkItem {
  const { t, profileById, branchNameById } = context;
  const escalation = request.routing?.escalated ? request.routing.escalationReason?.trim() : null;
  const branch = request.branchId
    ? (branchNameById.get(request.branchId) ?? t('Chi khác'))
    : t('Toàn họ');
  return {
    id: request.id,
    group: 'genealogy',
    icon: getRequestTypeMeta(request).icon,
    tone:
      request.type === 'MARK_DECEASED' || request.type === 'REMOVE_PROFILE' ? 'danger' : 'success',
    title: getRequestTitle(request, profileById, t),
    subtitle: escalation
      ? t('Trưởng chi chuyển lên: {reason}', { reason: escalation })
      : request.reason?.trim() || branch,
    createdAt: request.createdAt,
    to: `/update-requests?tab=inbox&status=PENDING&id=${encodeURIComponent(request.id)}`,
    actionLabel: 'Xem thay đổi',
    waitingForSender: needsMoreInfo(request),
    justReplied: justRepliedToMoreInfo(request),
  };
}

function contributionToWork(item: ContributionView, { t, language }: WorkContext): WorkItem {
  return {
    id: item.id,
    group: 'contribution',
    icon: HandCoins,
    tone: 'warning',
    title: t('Khai báo góp {amount}', { amount: formatMoney(item.amount, language) }),
    subtitle: [item.contributorName, item.campaignName].filter(Boolean).join(', '),
    createdAt: item.createdAt,
    to: `/funds?tab=contributions&scope=managed&contributionId=${encodeURIComponent(item.id)}`,
    actionLabel: 'Đối chiếu',
    waitingForSender: false,
    justReplied: false,
  };
}

function supportToWork(
  ticket: SupportTicketView,
  { t }: WorkContext,
  scope: 'managed' | 'technical',
): WorkItem {
  return {
    id: ticket.id,
    group: 'support',
    icon: Headset,
    tone: 'official',
    title: ticket.title,
    subtitle: [ticket.requesterName, t(SUPPORT_CATEGORY_LABELS[ticket.category])]
      .filter(Boolean)
      .join(', '),
    createdAt: ticket.createdAt,
    to: `/support?scope=${scope}&ticketId=${encodeURIComponent(ticket.id)}`,
    actionLabel: 'Xem phiếu',
    waitingForSender: false,
    justReplied: false,
  };
}

export function buildWorkItems(
  sources: WorkSources,
  context: WorkContext,
  supportScope: 'managed' | 'technical' = 'managed',
): WorkItem[] {
  return [
    ...(sources.join?.items ?? []).map((item) => joinToWork(item, context)),
    ...(sources.genealogy?.items ?? []).map((item) => genealogyToWork(item, context)),
    ...(sources.contribution?.items ?? []).map((item) => contributionToWork(item, context)),
    ...(sources.support?.items ?? []).map((item) => supportToWork(item, context, supportScope)),
  ];
}

export type WorkSort = 'oldest' | 'newest';

/** Việc chờ người gửi bổ sung luôn nằm cuối, bất kể thứ tự đang chọn. */
export function sortWorkItems(items: readonly WorkItem[], sort: WorkSort = 'oldest'): WorkItem[] {
  const direction = sort === 'oldest' ? 1 : -1;
  return [...items].sort(
    (a, b) =>
      Number(a.waitingForSender) - Number(b.waitingForSender) ||
      direction * (Date.parse(a.createdAt) - Date.parse(b.createdAt)) ||
      a.id.localeCompare(b.id),
  );
}

export interface WorkCount {
  count: number;
  hasMore: boolean;
}

export function countWork(sources: WorkSources, group?: WorkGroup): WorkCount {
  let count = 0;
  let hasMore = false;
  for (const key of group ? [group] : WORK_GROUPS) {
    const list = sources[key];
    if (!list) continue;
    count +=
      key === 'genealogy'
        ? (sources.genealogy?.items ?? []).filter((request) => !needsMoreInfo(request)).length
        : list.items.length;
    hasMore ||= list.hasMore;
  }
  return { count, hasMore };
}

export function formatWorkCount({ count, hasMore }: WorkCount): string {
  if (count > 99) return '99+';
  return hasMore ? `${count}+` : String(count);
}

export interface WorkAge {
  label: string;
  tone: 'warning' | 'danger';
}

/** Tuổi việc theo ngày Việt Nam. */
export function ageLabel(t: Translate, createdAt: string, today: string): WorkAge {
  const days = Math.max(0, daysBetween(getTodayVietnamDateKey(new Date(createdAt)), today));
  if (days === 0) return { label: t('Hôm nay'), tone: 'warning' };
  if (days === 1) return { label: t('Hôm qua'), tone: 'warning' };
  if (days === 2) return { label: t('{days} ngày', { days }), tone: 'warning' };
  return { label: t('Chờ {days} ngày', { days }), tone: 'danger' };
}
