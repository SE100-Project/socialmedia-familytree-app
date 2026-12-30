import { api } from './api';
import type { PaginatedResult } from './genealogy-api';

export interface AuditActorSummary {
  id: string;
  accountCode: string;
}

export interface AuditLogItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actorId: string | null;
  actor: AuditActorSummary | null;
  reason: string | null;
  at: string;
}

export interface ListAuditLogsParams {
  entityType?: string;
  action?: string;
  branchId?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export interface AuditFilterOption {
  value: string;
  label: string;
}

export const TECH_ENTITY_OPTIONS: AuditFilterOption[] = [
  { value: '', label: 'Tất cả nhóm kỹ thuật' },
  { value: 'ACCOUNT', label: 'Tài khoản' },
  { value: 'ROLE_ASSIGNMENT', label: 'Phân quyền quản lý' },
  { value: 'SUPPORT_TICKET', label: 'Hỗ trợ kỹ thuật' },
  { value: 'CLAN', label: 'Dòng họ' },
  { value: 'SYSTEM', label: 'Hệ thống' },
];

export const CLAN_ENTITY_OPTIONS: AuditFilterOption[] = [
  { value: '', label: 'Tất cả nhóm hoạt động' },
  { value: 'MEMBER_PROFILE', label: 'Hồ sơ thành viên' },
  { value: 'RELATIONSHIP', label: 'Quan hệ gia phả' },
  { value: 'JOIN_REQUEST', label: 'Yêu cầu gia nhập' },
  { value: 'INVITATION', label: 'Lời mời gia nhập' },
  { value: 'PROFILE_UPDATE_REQUEST', label: 'Đề nghị cập nhật phả hệ' },
  { value: 'BRANCH', label: 'Chi phái' },
  { value: 'CLAN', label: 'Dòng họ' },
  { value: 'FUND', label: 'Quỹ dòng họ' },
  { value: 'CAMPAIGN', label: 'Đợt huy động' },
  { value: 'CONTRIBUTION_REQUEST', label: 'Yêu cầu đóng góp' },
  { value: 'FUND_TRANSACTION', label: 'Giao dịch sổ quỹ' },
  { value: 'SUPPORT_TICKET', label: 'Phiếu hỗ trợ kỹ thuật' },
  { value: 'ACCOUNT', label: 'Tài khoản' },
  { value: 'ROLE_ASSIGNMENT', label: 'Phân quyền quản lý' },
];

export const TECH_ACTION_OPTIONS: AuditFilterOption[] = [
  { value: '', label: 'Tất cả thao tác' },
  { value: 'TRANSFER_CLAN_HEAD', label: 'Chuyển giao quyền Trưởng họ' },
  { value: 'REVOKE_ROLE_ON_SUCCESSION', label: 'Thu hồi quyền khi kế nhiệm' },
  { value: 'REVOKE_CLAN_HEAD_ON_SUCCESSION', label: 'Thu hồi quyền Trưởng họ cũ khi kế nhiệm' },
  { value: 'REVOKE_BRANCH_HEAD_ON_SUCCESSION', label: 'Đóng quyền Trưởng chi khi nhận chức Trưởng họ' },
  { value: 'SUPPORT_TICKET_ACCEPTED', label: 'Tiếp nhận phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_NEEDS_FURTHER', label: 'Yêu cầu bổ sung phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_SUPPLEMENTED', label: 'Bổ sung thông tin phiếu hỗ trợ' },
  { value: 'SUPPORT_PROFILE_CORRECTION', label: 'Sửa hồ sơ Đã mất theo phiếu' },
  { value: 'SUPPORT_TICKET_RESOLVED', label: 'Hoàn tất phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_REJECTED', label: 'Từ chối phiếu hỗ trợ' },
  { value: 'LOCK_ACCOUNT', label: 'Khóa tài khoản' },
  { value: 'REVOKE_ROLE_ON_DEATH', label: 'Thu hồi quyền quản lý' },
  { value: 'INIT_CLAN', label: 'Khởi tạo dòng họ' },
  { value: 'CHANGE_ROLE', label: 'Thay đổi vai trò' },
];

export const CLAN_ACTION_OPTIONS: AuditFilterOption[] = [
  { value: '', label: 'Tất cả thao tác' },
  { value: 'APPROVE_JOIN_REQUEST', label: 'Phê duyệt gia nhập' },
  { value: 'REJECT_JOIN_REQUEST', label: 'Từ chối gia nhập' },
  { value: 'CANCEL_JOIN_REQUEST', label: 'Hủy yêu cầu gia nhập' },
  { value: 'CREATE_INVITATION', label: 'Gửi lời mời gia nhập' },
  { value: 'ACCEPT_INVITATION', label: 'Chấp nhận lời mời' },
  { value: 'DECLINE_INVITATION', label: 'Từ chối lời mời' },
  { value: 'CANCEL_INVITATION', label: 'Hủy lời mời gia nhập' },
  { value: 'CREATE_PROFILE', label: 'Thêm hồ sơ thành viên' },
  { value: 'UPDATE_PROFILE', label: 'Cập nhật hồ sơ' },
  { value: 'MARK_DECEASED', label: 'Ghi nhận qua đời' },
  { value: 'SOFT_DELETE_PROFILE', label: 'Ẩn hồ sơ thành viên' },
  { value: 'CREATE_RELATIONSHIP', label: 'Tạo quan hệ gia phả' },
  { value: 'UPDATE_RELATIONSHIP', label: 'Cập nhật quan hệ' },
  { value: 'DEACTIVATE_RELATIONSHIP', label: 'Gỡ quan hệ gia phả' },
  { value: 'RECORD_DIVORCE', label: 'Ghi nhận ly hôn' },
  { value: 'RESTORE_MARRIAGE', label: 'Khôi phục hôn nhân' },
  { value: 'CREATE_BRANCH', label: 'Tạo chi phái mới' },
  { value: 'UPDATE_BRANCH', label: 'Cập nhật chi phái' },
  { value: 'APPROVE_PROFILE_UPDATE_REQUEST', label: 'Duyệt đề nghị cập nhật' },
  { value: 'REJECT_PROFILE_UPDATE_REQUEST', label: 'Từ chối đề nghị cập nhật' },
  { value: 'TRANSFER_CLAN_HEAD', label: 'Chuyển giao quyền Trưởng họ' },
  { value: 'CREATE_SUPPORT_TICKET', label: 'Tạo phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_CONFIRMED', label: 'Xác nhận phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_RESOLVED', label: 'Hoàn tất phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_REJECTED', label: 'Từ chối phiếu hỗ trợ' },
  { value: 'SUPPORT_TICKET_CANCELLED', label: 'Hủy phiếu hỗ trợ' },
  { value: 'SUPPORT_PROFILE_CORRECTION', label: 'Sửa hồ sơ Đã mất theo phiếu' },
  { value: 'LOCK_ACCOUNT', label: 'Khóa tài khoản' },
  { value: 'INIT_CLAN', label: 'Khởi tạo dòng họ' },
];

const ENTITY_LABELS: Record<string, string> = {
  ACCOUNT: 'Tài khoản',
  ROLE_ASSIGNMENT: 'Phân quyền quản lý',
  SUPPORT_TICKET: 'Hỗ trợ kỹ thuật',
  CLAN: 'Dòng họ',
  SYSTEM: 'Hệ thống',
  BRANCH: 'Chi phái',
  MEMBER_PROFILE: 'Hồ sơ thành viên',
  RELATIONSHIP: 'Quan hệ gia phả',
  JOIN_REQUEST: 'Yêu cầu gia nhập',
  INVITATION: 'Lời mời gia nhập',
  PROFILE_UPDATE_REQUEST: 'Đề nghị cập nhật phả hệ',
  POST: 'Bài viết bảng tin',
  FUND: 'Quỹ dòng họ',
  CAMPAIGN: 'Đợt huy động',
  CONTRIBUTION_REQUEST: 'Yêu cầu đóng góp',
  FUND_TRANSACTION: 'Giao dịch sổ quỹ',
};

const ACTION_LABELS: Record<string, string> = {
  INIT_CLAN: 'Khởi tạo dòng họ',
  TRANSFER_CLAN_HEAD: 'Chuyển giao quyền Trưởng họ',
  REVOKE_ROLE_ON_SUCCESSION: 'Thu hồi quyền khi kế nhiệm',
  REVOKE_CLAN_HEAD_ON_SUCCESSION: 'Thu hồi quyền Trưởng họ cũ khi kế nhiệm',
  REVOKE_BRANCH_HEAD_ON_SUCCESSION: 'Đóng quyền Trưởng chi khi nhận chức Trưởng họ',
  CREATE_SUPPORT_TICKET: 'Tạo phiếu hỗ trợ',
  SUPPORT_TICKET_CONFIRMED: 'Xác nhận phiếu hỗ trợ',
  SUPPORT_TICKET_REJECTED: 'Từ chối phiếu hỗ trợ',
  SUPPORT_TICKET_CANCELLED: 'Hủy phiếu hỗ trợ',
  SUPPORT_TICKET_ACCEPTED: 'Tiếp nhận xử lý phiếu hỗ trợ',
  SUPPORT_TICKET_NEEDS_FURTHER: 'Yêu cầu bổ sung phiếu hỗ trợ',
  SUPPORT_TICKET_SUPPLEMENTED: 'Bổ sung thông tin phiếu hỗ trợ',
  SUPPORT_TICKET_RESOLVED: 'Hoàn tất phiếu hỗ trợ',
  SUPPORT_PROFILE_CORRECTION: 'Sửa hồ sơ Đã mất theo phiếu hỗ trợ',
  CREATE_FUND: 'Tạo quỹ mới',
  UPDATE_FUND: 'Cập nhật thông tin quỹ',
  CREATE_CAMPAIGN: 'Tạo đợt huy động',
  UPDATE_CAMPAIGN: 'Cập nhật đợt huy động',
  CLOSE_CAMPAIGN: 'Đóng đợt huy động',
  CREATE_CONTRIBUTION: 'Gửi yêu cầu đóng góp',
  APPROVE_CONTRIBUTION: 'Xác nhận đóng góp',
  REJECT_CONTRIBUTION: 'Từ chối đóng góp',
  CREATE_EXPENSE: 'Ghi nhận khoản chi',
  REVERSE_FUND_TRANSACTION: 'Lập bút toán đảo giao dịch',
  ADJUST_EXPENSE: 'Điều chỉnh khoản chi',
  FUND_ACCESS_DENIED: 'Từ chối truy cập ngoài phạm vi quỹ',
  CREATE_BRANCH: 'Tạo chi phái mới',
  UPDATE_BRANCH: 'Cập nhật chi phái',
  CREATE_PROFILE: 'Thêm hồ sơ thành viên',
  UPDATE_PROFILE: 'Cập nhật hồ sơ thành viên',
  MARK_DECEASED: 'Ghi nhận qua đời',
  SOFT_DELETE_PROFILE: 'Ẩn hồ sơ thành viên',
  CREATE_RELATIONSHIP: 'Tạo quan hệ gia phả',
  UPDATE_RELATIONSHIP: 'Cập nhật quan hệ gia phả',
  DEACTIVATE_RELATIONSHIP: 'Gỡ quan hệ gia phả',
  RECORD_DIVORCE: 'Ghi nhận ly hôn',
  RESTORE_MARRIAGE: 'Khôi phục hôn nhân',
  CREATE_INVITATION: 'Gửi lời mời gia nhập',
  ACCEPT_INVITATION: 'Chấp nhận lời mời gia nhập',
  DECLINE_INVITATION: 'Từ chối lời mời gia nhập',
  CANCEL_INVITATION: 'Hủy lời mời gia nhập',
  APPROVE_JOIN_REQUEST: 'Phê duyệt yêu cầu gia nhập',
  REJECT_JOIN_REQUEST: 'Từ chối yêu cầu gia nhập',
  CANCEL_JOIN_REQUEST: 'Hủy yêu cầu gia nhập',
  CREATE_PROFILE_UPDATE_REQUEST: 'Tạo đề nghị cập nhật phả hệ',
  APPROVE_PROFILE_UPDATE_REQUEST: 'Phê duyệt đề nghị cập nhật',
  REJECT_PROFILE_UPDATE_REQUEST: 'Từ chối đề nghị cập nhật',
  CANCEL_PROFILE_UPDATE_REQUEST: 'Hủy đề nghị cập nhật',
  ESCALATE_PROFILE_UPDATE_REQUEST: 'Chuyển cấp duyệt đề nghị',
  REQUEST_ADDITIONAL_INFO: 'Yêu cầu bổ sung thông tin',
  ADD_MESSAGE: 'Gửi trao đổi trên đề nghị',
  LOCK_ACCOUNT: 'Khóa tài khoản',
  UNLOCK_ACCOUNT: 'Mở khóa tài khoản',
  REVOKE_ROLE_ON_DEATH: 'Thu hồi quyền quản lý',
  CHANGE_ROLE: 'Thay đổi vai trò quản lý',
  ASSIGN_ROLE: 'Bổ nhiệm vai trò quản lý',
  POST_CREATED: 'Đăng bài viết mới',
  CREATE: 'Tạo mới',
  UPDATE: 'Cập nhật',
  DELETE: 'Xóa',
  APPROVE: 'Phê duyệt',
  REJECT: 'Từ chối',
};

const FIELD_LABELS: Record<string, string> = {
  name: 'Tên gọi',
  clanCode: 'Mã gia phả',
  fullName: 'Họ và tên',
  gender: 'Giới tính',
  status: 'Trạng thái',
  generation: 'Đời / Thế hệ',
  birthDate: 'Ngày sinh',
  deathDate: 'Ngày mất',
  deathCalendar: 'Loại lịch ngày mất',
  burialPlace: 'Nơi an táng',
  bio: 'Tiểu sử',
  type: 'Phân loại',
  kind: 'Hình thức',
  referenceCode: 'Mã tham chiếu',
  declaredRelation: 'Quan hệ khai báo',
  reason: 'Lý do',
  active: 'Đang hiệu lực',
  startDate: 'Ngày bắt đầu',
  endReason: 'Lý do kết thúc',
  endDate: 'Ngày kết thúc',
  accountCode: 'Mã tài khoản',
  proposedRole: 'Vai trò đề xuất',
  branchName: 'Tên chi phái',
  roleType: 'Vai trò',
  createdProfile: 'Tạo hồ sơ mới',
};

const HIDDEN_TECHNICAL_KEYS = new Set([
  'id',
  'clanId',
  'branchId',
  'profileId',
  'accountId',
  'requesterId',
  'senderId',
  'targetId',
  'targetClanId',
  'targetBranchId',
  'targetProfileId',
  'subjectId',
  'fromId',
  'toId',
  'actorId',
  'triggerProfileId',
  'expectedUpdatedAt',
  'updatedAt',
  'createdAt',
]);

const VALUE_LABELS: Record<string, string> = {
  ACTIVE: 'Đang hoạt động',
  LOCKED: 'Đã khóa',
  ALIVE: 'Còn sống',
  DECEASED: 'Đã mất',
  REMOVED: 'Khuyết danh',
  PENDING: 'Chờ xử lý',
  APPROVED: 'Đã phê duyệt',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
  LUNAR: 'Âm lịch',
  SOLAR: 'Dương lịch',
  PARENT_CHILD: 'Cha/Mẹ – Con',
  SPOUSE: 'Vợ – Chồng',
  DIVORCED: 'Ly hôn',
  BY_CLAN_CODE: 'Theo mã gia phả',
  BY_ACCOUNT_CODE: 'Theo mã người thân',
  CLAN_HEAD: 'Trưởng họ',
  BRANCH_HEAD: 'Trưởng chi',
  TECH_SUPPORT: 'Kỹ thuật viên',
  '[REDACTED]': 'Đã ẩn để bảo mật',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export function formatEntityTypeLabel(entityType: string): string {
  const key = entityType.trim().toUpperCase();
  return ENTITY_LABELS[key] ?? 'Hoạt động hệ thống';
}

export function formatActionLabel(action: string): string {
  const key = action.trim().toUpperCase();
  return ACTION_LABELS[key] ?? 'Cập nhật dữ liệu';
}

export function formatAuditDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'number') return value.toLocaleString('vi-VN');
  if (typeof value === 'string') {
    const mapped = VALUE_LABELS[value] ?? VALUE_LABELS[value.toUpperCase()];
    if (mapped) return mapped;
    // Cột chỉ có ngày (ngày sinh, ngày kết thúc) được máy chủ trả về là 0 giờ UTC.
    const dayOnly = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?Z$/.exec(value);
    if (dayOnly) return `${dayOnly[3]}/${dayOnly[2]}/${dayOnly[1]}`;
    if (ISO_DATE_RE.test(value)) return formatAuditDateTime(value);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 'Không có';
    return value.map((item) => formatAuditValue(item)).join(', ');
  }
  return 'Đã ghi nhận thay đổi chi tiết';
}

export interface AuditDiffRow {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
  changed: boolean;
}

export function buildAuditDiffRows(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): AuditDiffRow[] {
  const beforeObj = before && typeof before === 'object' ? before : {};
  const afterObj = after && typeof after === 'object' ? after : {};
  const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])).filter(
    (key) => !HIDDEN_TECHNICAL_KEYS.has(key),
  );

  return keys.map((key) => {
    const beforeText = formatAuditValue(beforeObj[key]);
    const afterText = formatAuditValue(afterObj[key]);
    return {
      key,
      label: FIELD_LABELS[key] ?? 'Thông tin liên quan',
      beforeText,
      afterText,
      changed: beforeText !== afterText,
    };
  });
}

export const auditApi = {
  list(params: ListAuditLogsParams = {}) {
    const qs = new URLSearchParams();
    if (params.entityType) qs.set('entityType', params.entityType);
    if (params.action) qs.set('action', params.action);
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return api<PaginatedResult<AuditLogItem>>(`/audit-logs${query ? `?${query}` : ''}`);
  },
  getById(id: string) {
    return api<AuditLogItem>(`/audit-logs/${encodeURIComponent(id)}`);
  },
};
