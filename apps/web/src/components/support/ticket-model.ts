import type { StatusBadgeTone } from '../ui/StatusBadge';
import {
  SUPPORT_STATUS_LABELS,
  type SupportTicketStatus,
  type SupportTicketView,
  type TicketListScope,
} from '../../lib/support-api';

export const TICKET_STATUS_META: Record<
  SupportTicketStatus,
  { label: string; tone: StatusBadgeTone }
> = {
  PENDING: { label: SUPPORT_STATUS_LABELS.PENDING, tone: 'accent' },
  CONFIRMED: { label: SUPPORT_STATUS_LABELS.CONFIRMED, tone: 'info' },
  IN_PROGRESS: { label: SUPPORT_STATUS_LABELS.IN_PROGRESS, tone: 'brand' },
  NEEDS_FURTHER: { label: SUPPORT_STATUS_LABELS.NEEDS_FURTHER, tone: 'accent' },
  RESOLVED: { label: SUPPORT_STATUS_LABELS.RESOLVED, tone: 'success' },
  REJECTED: { label: SUPPORT_STATUS_LABELS.REJECTED, tone: 'muted' },
  CANCELLED: { label: SUPPORT_STATUS_LABELS.CANCELLED, tone: 'muted' },
};

const ALL_STATUSES: readonly SupportTicketStatus[] = [
  'PENDING',
  'CONFIRMED',
  'IN_PROGRESS',
  'NEEDS_FURTHER',
  'RESOLVED',
  'REJECTED',
  'CANCELLED',
];

/** Phiếu chờ xác nhận và phiếu người gửi tự hủy không bao giờ tới hàng đợi kỹ thuật. */
const TECHNICAL_STATUSES = ALL_STATUSES.filter(
  (status) => status !== 'PENDING' && status !== 'CANCELLED',
);

export const statusesOf = (scope: TicketListScope) =>
  scope === 'technical' ? TECHNICAL_STATUSES : ALL_STATUSES;

const DEFAULT_STATUS: Record<TicketListScope, SupportTicketStatus | ''> = {
  technical: 'CONFIRMED',
  managed: 'PENDING',
  mine: '',
};

/** Đọc `status` trên đường dẫn: thiếu hoặc lạ thì về mặc định của phạm vi, `ALL` là không lọc. */
export function readStatus(raw: string | null, scope: TicketListScope): SupportTicketStatus | '' {
  if (raw === 'ALL') return '';
  return statusesOf(scope).find((status) => status === raw) ?? DEFAULT_STATUS[scope];
}

/** Người nhận trước không còn phụ trách nên kỹ thuật viên khác được nhận tiếp. */
export const needsTakeover = (ticket: SupportTicketView) =>
  ticket.status === 'IN_PROGRESS' && ticket.availableActions.includes('accept');

export const isClosedTicket = (ticket: SupportTicketView) =>
  ticket.status === 'RESOLVED' || ticket.status === 'REJECTED' || ticket.status === 'CANCELLED';
