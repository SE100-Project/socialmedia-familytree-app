import {
  Banknote,
  Building2,
  CalendarDays,
  ChartColumn,
  ContactRound,
  FilePenLine,
  FolderTree,
  HandCoins,
  Headset,
  History,
  Image,
  Lock,
  Mail,
  Megaphone,
  MessageCircle,
  Network,
  Receipt,
  Server,
  Shield,
  UserPlus,
  UserRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  buildAuditDiffRows,
  formatActionLabel,
  formatEntityTypeLabel,
  type AuditDiffRow,
  type AuditFilterOption,
  type AuditLogItem,
} from '../../lib/audit-api';
import { getTodayVietnamDateKey } from '../../lib/date';
import type { Translate } from '../../lib/i18n/server-messages';
import { formatDateDMY } from '../../lib/i18n/relative-time';

/** Nhóm hay xem, hiện thành nút bấm nhanh; danh sách đủ nằm trong "Bộ lọc". */
export const CLAN_CHIPS: readonly AuditFilterOption[] = [
  { value: '', label: 'Tất cả' },
  { value: 'MEMBER_PROFILE', label: 'Hồ sơ' },
  { value: 'RELATIONSHIP', label: 'Quan hệ' },
  { value: 'JOIN_REQUEST', label: 'Đơn gia nhập' },
  { value: 'PROFILE_UPDATE_REQUEST', label: 'Đề nghị phả hệ' },
  { value: 'FUND_TRANSACTION', label: 'Sổ quỹ' },
];

export const TECH_CHIPS: readonly AuditFilterOption[] = [
  { value: '', label: 'Tất cả' },
  { value: 'ACCOUNT', label: 'Tài khoản' },
  { value: 'ROLE_ASSIGNMENT', label: 'Vai trò' },
  { value: 'SUPPORT_TICKET', label: 'Phiếu hỗ trợ' },
  { value: 'CLAN', label: 'Dòng họ' },
  { value: 'SYSTEM', label: 'Hệ thống' },
];

const ENTITY_ICONS: Record<string, LucideIcon> = {
  ACCOUNT: UserRound,
  ROLE_ASSIGNMENT: Shield,
  SUPPORT_TICKET: Headset,
  CLAN: Building2,
  SYSTEM: Server,
  BRANCH: FolderTree,
  MEMBER_PROFILE: ContactRound,
  PRIVACY_SETTING: Lock,
  RELATIONSHIP: Network,
  JOIN_REQUEST: UserPlus,
  INVITATION: Mail,
  PROFILE_UPDATE_REQUEST: FilePenLine,
  POST: Megaphone,
  COMMENT: MessageCircle,
  EVENT: CalendarDays,
  FUND: Wallet,
  CAMPAIGN: HandCoins,
  CONTRIBUTION_REQUEST: Banknote,
  FUND_TRANSACTION: Receipt,
  REPORT: ChartColumn,
  MEDIA_ASSET: Image,
};

/** Nhóm và thao tác máy chủ có ghi nhưng `lib/audit-api` chưa đặt tên. */
const EXTRA_ENTITY_LABELS: Record<string, string> = {
  PRIVACY_SETTING: 'Quyền riêng tư',
  COMMENT: 'Bình luận',
  EVENT: 'Sự kiện',
  REPORT: 'Báo cáo',
  MEDIA_ASSET: 'Tệp ảnh và video',
};

const EXTRA_ACTION_LABELS: Record<string, string> = {
  INIT_CLAN: 'Lập dòng họ',
  CREATE_EVENT: 'Tạo sự kiện',
  UPDATE_EVENT: 'Sửa sự kiện',
  CANCEL_EVENT: 'Hủy sự kiện',
  GENERATE_MEMORIAL_EVENT: 'Tạo lịch giỗ',
  UPDATE_MEMORIAL_EVENT: 'Cập nhật lịch giỗ',
  POST_UPDATED: 'Sửa bài viết',
  POST_DELETED: 'Xóa bài viết',
  POST_HIDDEN: 'Ẩn bài viết',
  POST_RESTORED: 'Hiện lại bài viết',
  POST_PINNED: 'Ghim bài viết',
  POST_UNPINNED: 'Bỏ ghim bài viết',
  POST_OFFICIAL_UPDATED: 'Đổi nhãn tin chính thức',
  POST_SHARED: 'Chia sẻ lên bảng tin',
  POST_REACTION_UPDATED: 'Bày tỏ cảm xúc với bài viết',
  COMMENT_CREATED: 'Viết bình luận',
  COMMENT_UPDATED: 'Sửa bình luận',
  COMMENT_DELETED: 'Xóa bình luận',
  COMMENT_HIDDEN: 'Ẩn bình luận',
  COMMENT_RESTORED: 'Hiện lại bình luận',
  COMMENT_REACTION_UPDATED: 'Bày tỏ cảm xúc với bình luận',
  UPDATE_CONTRIBUTION_HONOR_CONSENT: 'Đổi lựa chọn vinh danh đóng góp',
  PLACE_PROFILE_DIRECT: 'Đặt hồ sơ lên cây',
  REQUEST_ADDITIONAL_INFO_PROFILE_UPDATE: 'Yêu cầu bổ sung thông tin',
  MESSAGE_PROFILE_UPDATE_REQUEST: 'Gửi trao đổi trên đề nghị',
  UPDATE_MY_PROFILE: 'Tự sửa hồ sơ của mình',
  UPDATE_PRIVACY_SETTINGS: 'Đổi quyền riêng tư',
  CHANGE_TREE_ROOT: 'Đổi gốc cây gia phả',
  ESCALATE_JOIN_REQUEST: 'Chuyển đơn gia nhập lên Trưởng họ',
  MEDIA_CLEANUP: 'Dọn tệp không còn dùng',
  EXPORT_CONTRIBUTION_REPORT: 'Xuất báo cáo đóng góp',
  EXPORT_FINANCIAL_REPORT: 'Xuất báo cáo quỹ',
};

const EXTRA_FIELD_LABELS: Record<string, string> = {
  generation: 'Đời',
  title: 'Tiêu đề',
  subject: 'Tiêu đề',
  description: 'Nội dung',
  content: 'Nội dung',
  message: 'Nội dung',
  location: 'Địa điểm',
  solarDate: 'Ngày dương lịch',
  phone: 'Điện thoại',
  email: 'Email',
  address: 'Địa chỉ',
  hometown: 'Quê quán',
  amount: 'Số tiền',
  balanceAfter: 'Số dư sau đó',
  beneficiaryName: 'Người nhận',
  occurredDate: 'Ngày chi',
  purpose: 'Mục đích',
  targetAmount: 'Mức cần góp',
  pinned: 'Ghim',
  official: 'Tin chính thức',
  honorConsent: 'Đồng ý vinh danh',
  placed: 'Đã có vị trí trên cây',
  createdNewProfile: 'Tạo hồ sơ mới',
  targetAccountCode: 'Mã tài khoản được mời',
  validTo: 'Hết hiệu lực',
  resolution: 'Cách xử lý',
  note: 'Ghi chú',
};

const EXTRA_VALUE_LABELS: Record<string, string> = {
  INCOME: 'Khoản thu',
  EXPENSE: 'Khoản chi',
  PUBLISHED: 'Đang hiện',
  HIDDEN: 'Đã ẩn',
  DELETED: 'Đã xóa',
  CONFIRMED: 'Đã xác nhận',
  IN_PROGRESS: 'Đang xử lý',
  NEEDS_FURTHER: 'Cần bổ sung',
  RESOLVED: 'Đã xử lý',
  CLOSED: 'Đã đóng',
  OPEN: 'Đang mở',
  SCHEDULED: 'Sắp diễn ra',
};

const UNNAMED_FIELD = 'Thông tin liên quan';
const NESTED_VALUE = 'Đã ghi nhận thay đổi chi tiết';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBJECT_KEYS = ['fullName', 'title', 'name', 'subject', 'branchName', 'targetAccountCode'];

const DAY_MS = 86_400_000;

export function auditIcon(entityType: string): LucideIcon {
  return ENTITY_ICONS[entityType.trim().toUpperCase()] ?? History;
}

export function auditEntityLabel(entityType: string): string {
  return EXTRA_ENTITY_LABELS[entityType.trim().toUpperCase()] ?? formatEntityTypeLabel(entityType);
}

export function auditActionLabel(action: string): string {
  return EXTRA_ACTION_LABELS[action.trim().toUpperCase()] ?? formatActionLabel(action);
}

/** Tên người hoặc tên mục trong bản ghi; mã nội bộ thì bỏ qua. */
export function auditSubject(item: Pick<AuditLogItem, 'before' | 'after'>): string {
  for (const source of [item.after, item.before]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of SUBJECT_KEYS) {
      const value = source[key];
      if (typeof value === 'string' && value.trim() && !UUID.test(value.trim())) {
        return value.trim();
      }
    }
  }
  return '';
}

export function auditActorLabel(t: Translate, item: AuditLogItem, myId?: string): string {
  if (item.actorId && item.actorId === myId) return t('Bạn');
  return item.actor?.accountCode || t('Hệ thống');
}

export function formatAuditTime(t: Translate, iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / DAY_MS);
  if (days === 0) return t('{time} hôm nay', { time });
  if (days === 1) return t('{time} hôm qua', { time });
  return `${formatDateDMY(date)} ${time}`;
}

/** Dòng chi tiết; `beforeMapped`, `afterMapped` báo giá trị là nhãn đã ánh xạ (được dịch), không phải chữ gốc. */
export interface AuditDetailRow extends AuditDiffRow {
  beforeMapped: boolean;
  afterMapped: boolean;
}

/** Các dòng đọc được; mã nội bộ, trường chưa đặt tên và giá trị lồng nhau không hiện ra. */
export function auditDetailRows(item: Pick<AuditLogItem, 'before' | 'after'>): AuditDetailRow[] {
  const readable = (text: string) => EXTRA_VALUE_LABELS[text] ?? text;
  // Chữ hiện ra khác giá trị gốc nghĩa là đã được đổi sang nhãn; còn lại là chữ người dùng nhập.
  const mapped = (source: Record<string, unknown> | null, key: string, text: string) => {
    const raw = source && typeof source === 'object' ? source[key] : undefined;
    return typeof raw !== 'string' || raw !== text;
  };
  return buildAuditDiffRows(item.before, item.after)
    .map((row) => {
      const beforeText = readable(row.beforeText);
      const afterText = readable(row.afterText);
      return {
        ...row,
        label: EXTRA_FIELD_LABELS[row.key] ?? row.label,
        beforeText,
        afterText,
        beforeMapped: mapped(item.before, row.key, beforeText),
        afterMapped: mapped(item.after, row.key, afterText),
      };
    })
    .filter(
      (row) =>
        row.label !== UNNAMED_FIELD &&
        ![row.beforeText, row.afterText].some((text) => UUID.test(text) || text === NESTED_VALUE) &&
        !(row.beforeText === '—' && row.afterText === '—'),
    );
}

/** Ngày đầu của khoảng "7 ngày gần đây", tính cả hôm nay, theo giờ Việt Nam. */
export function recentFromKey(todayKey: string = getTodayVietnamDateKey()): string {
  return new Date(Date.parse(`${todayKey}T00:00:00Z`) - 6 * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Mốc giờ của một ngày theo giờ Việt Nam. Gửi ngày trơn thì máy chủ hiểu theo giờ UTC,
 * việc làm từ 0 đến 7 giờ sáng sẽ rơi sang ngày hôm trước.
 */
export function dayBoundary(dateKey: string, bound: 'start' | 'end'): string {
  const time = bound === 'start' ? '00:00:00.000' : '23:59:59.999';
  return new Date(`${dateKey}T${time}+07:00`).toISOString();
}
