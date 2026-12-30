import { useT } from '../../lib/i18n';

const STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: { label: 'Chờ duyệt', className: 'badge-accent' },
  APPROVED: { label: 'Đã duyệt', className: 'badge-success' },
  REJECTED: { label: 'Bị từ chối', className: 'badge-danger' },
  CANCELLED: { label: 'Đã hủy', className: 'badge-muted' },
  EXPIRED: { label: 'Hết hạn', className: 'badge-muted' },
  ACCEPTED: { label: 'Đã chấp nhận', className: 'badge-success' },
  DECLINED: { label: 'Đã từ chối', className: 'badge-danger' },
};

export type StatusBadgeTone =
  | 'brand'
  | 'accent'
  | 'warning'
  | 'success'
  | 'info'
  | 'official'
  | 'danger'
  | 'muted';

export type StatusBadgeProps = {
  status: string;
  /** Ghi đè nhãn mặc định (ví dụ lời mời PENDING = "Chờ phản hồi"). */
  label?: string;
  /** Ghi đè sắc thái màu ngữ nghĩa nếu cần. */
  tone?: StatusBadgeTone;
};

export function StatusBadge({ status, label, tone }: StatusBadgeProps) {
  const t = useT();
  const meta = STATUS_META[status] ?? { label: status, className: 'badge-muted' };
  const toneClass = tone ? `badge-${tone}` : meta.className;
  return <span className={`badge ${toneClass}`}>{t(label ?? meta.label)}</span>;
}
