const STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: { label: 'Chờ duyệt', className: 'badge-accent' },
  APPROVED: { label: 'Đã duyệt', className: 'badge-success' },
  REJECTED: { label: 'Bị từ chối', className: 'badge-danger' },
  CANCELLED: { label: 'Đã hủy', className: 'badge-muted' },
  EXPIRED: { label: 'Hết hạn', className: 'badge-muted' },
  ACCEPTED: { label: 'Đã chấp nhận', className: 'badge-success' },
  DECLINED: { label: 'Đã từ chối', className: 'badge-danger' },
};

export type StatusBadgeProps = {
  status: string;
  /** Ghi đè nhãn mặc định (ví dụ lời mời PENDING = "Chờ phản hồi"). */
  label?: string;
};

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const meta = STATUS_META[status] ?? { label: status, className: 'badge-muted' };
  return <span className={`badge ${meta.className}`}>{label ?? meta.label}</span>;
}
