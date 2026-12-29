import { ProfileRequestType } from '@prisma/client';
import { isEmail } from 'class-validator';

/**
 * Danh sách mã loại thông báo chuẩn (UC-27 / FR-48).
 */
export const NOTIFICATION_TYPES = {
  JOIN_REQUEST_CREATED: 'JOIN_REQUEST_CREATED',
  JOIN_REQUEST_APPROVED: 'JOIN_REQUEST_APPROVED',
  JOIN_REQUEST_REJECTED: 'JOIN_REQUEST_REJECTED',
  JOIN_REQUEST_ESCALATED: 'JOIN_REQUEST_ESCALATED',
  INVITATION_RECEIVED: 'INVITATION_RECEIVED',
  INVITATION_ACCEPTED: 'INVITATION_ACCEPTED',
  INVITATION_DECLINED: 'INVITATION_DECLINED',
  PROFILE_REQUEST_CREATED: 'PROFILE_REQUEST_CREATED',
  PROFILE_REQUEST_ESCALATED: 'PROFILE_REQUEST_ESCALATED',
  PROFILE_REQUEST_APPROVED: 'PROFILE_REQUEST_APPROVED',
  PROFILE_REQUEST_REJECTED: 'PROFILE_REQUEST_REJECTED',
  EVENT_REMINDER: 'EVENT_REMINDER',
  EVENT_CANCELLED: 'EVENT_CANCELLED',
  EVENT_RESCHEDULED: 'EVENT_RESCHEDULED',
  SUPPORT_TICKET_CREATED: 'SUPPORT_TICKET_CREATED',
  SUPPORT_TICKET_CONFIRMED: 'SUPPORT_TICKET_CONFIRMED',
  SUPPORT_TICKET_NEEDS_FURTHER: 'SUPPORT_TICKET_NEEDS_FURTHER',
  SUPPORT_TICKET_SUPPLEMENTED: 'SUPPORT_TICKET_SUPPLEMENTED',
  SUPPORT_TICKET_RESOLVED: 'SUPPORT_TICKET_RESOLVED',
  SUPPORT_TICKET_REJECTED: 'SUPPORT_TICKET_REJECTED',
  CONTRIBUTION_CREATED: 'CONTRIBUTION_CREATED',
  CONTRIBUTION_APPROVED: 'CONTRIBUTION_APPROVED',
  CONTRIBUTION_REJECTED: 'CONTRIBUTION_REJECTED',
  POST_COMMENTED: 'POST_COMMENTED',
  COMMENT_REPLIED: 'COMMENT_REPLIED',
  POST_REACTED: 'POST_REACTED',
  COMMENT_REACTED: 'COMMENT_REACTED',
  POST_MENTIONED: 'POST_MENTIONED',
  POST_TAGGED: 'POST_TAGGED',
  POST_SHARED: 'POST_SHARED',
  CLAN_HEAD_TRANSFERRED: 'CLAN_HEAD_TRANSFERRED',
} as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

/**
 * Danh sách loại thực thể tham chiếu (refType) cho thông báo.
 */
export const NOTIFICATION_REF_TYPES = {
  JOIN_REQUEST: 'JOIN_REQUEST',
  INVITATION: 'INVITATION',
  PROFILE_UPDATE_REQUEST: 'PROFILE_UPDATE_REQUEST',
  EVENT: 'EVENT',
  SUPPORT_TICKET: 'SUPPORT_TICKET',
  CONTRIBUTION_REQUEST: 'CONTRIBUTION_REQUEST',
  POST: 'POST',
  ROLE_ASSIGNMENT: 'ROLE_ASSIGNMENT',
} as const;

export type NotificationRefType =
  (typeof NOTIFICATION_REF_TYPES)[keyof typeof NOTIFICATION_REF_TYPES];

/**
 * Nội dung cố định thay thế khi đọc thông báo của lịch giỗ có hồ sơ nguồn đã REMOVED (BR-13).
 */
export const MASKED_MEMORIAL_NOTIFICATION_CONTENT = 'Thông báo về ngày giỗ (Khuyết danh).';

/**
 * Nội dung cố định thay thế khi đọc thông báo refType = POST mà bài viết không còn PUBLISHED
 * hoặc người đọc không còn quyền xem.
 */
export const MASKED_POST_NOTIFICATION_CONTENT = 'Nội dung này không còn hiển thị.';

/**
 * Thời gian chờ tối thiểu (10 phút) trước khi đưa lại dòng thông báo cảm xúc đã đọc lên đầu.
 */
export const REACTION_RERAISE_COOLDOWN_MS = 10 * 60 * 1000;

export type FeedGroupedNotificationType =
  | typeof NOTIFICATION_TYPES.POST_COMMENTED
  | typeof NOTIFICATION_TYPES.COMMENT_REPLIED
  | typeof NOTIFICATION_TYPES.POST_REACTED
  | typeof NOTIFICATION_TYPES.COMMENT_REACTED
  | typeof NOTIFICATION_TYPES.POST_MENTIONED
  | typeof NOTIFICATION_TYPES.POST_TAGGED
  | typeof NOTIFICATION_TYPES.POST_SHARED;

/**
 * Tạo nội dung thông báo gộp cho bảng tin theo FR-48:
 * tuyệt đối không chứa tên người thao tác hay trích dẫn nội dung bài viết/bình luận.
 */
export function buildFeedNotificationContent(
  type: FeedGroupedNotificationType,
  actorCount: number,
): string {
  const count = Math.max(1, Math.floor(actorCount));
  switch (type) {
    case NOTIFICATION_TYPES.POST_COMMENTED:
      return `Có ${count} người đã bình luận về bài viết của bạn.`;
    case NOTIFICATION_TYPES.COMMENT_REPLIED:
      return `Có ${count} người đã trả lời bình luận của bạn.`;
    case NOTIFICATION_TYPES.POST_REACTED:
      return `Có ${count} người đã bày tỏ cảm xúc về bài viết của bạn.`;
    case NOTIFICATION_TYPES.COMMENT_REACTED:
      return `Có ${count} người đã bày tỏ cảm xúc về bình luận của bạn.`;
    case NOTIFICATION_TYPES.POST_MENTIONED:
      return `Có ${count} người đã nhắc đến bạn trong một bài viết.`;
    case NOTIFICATION_TYPES.POST_TAGGED:
      return count === 1
        ? 'Bạn đã được gắn thẻ trong một bài viết, đang chờ xác nhận.'
        : `Có ${count} người đã gắn thẻ bạn trong bài viết.`;
    case NOTIFICATION_TYPES.POST_SHARED:
      return `Có ${count} người đã chia sẻ bài viết của bạn.`;
  }
}

const PROFILE_REQUEST_TYPE_LABELS: Record<ProfileRequestType, string> = {
  [ProfileRequestType.ADD_CHILD]: 'thêm con',
  [ProfileRequestType.ADD_SPOUSE]: 'thêm vợ/chồng',
  [ProfileRequestType.MARK_DECEASED]: 'ghi nhận qua đời',
  [ProfileRequestType.EDIT_PROFILE]: 'chỉnh sửa hồ sơ',
  [ProfileRequestType.ADD_RELATIVE]: 'thêm người thân',
  [ProfileRequestType.REMOVE_PROFILE]: 'xóa hồ sơ',
};

/**
 * Rút gọn mã UUID của yêu cầu thành 8 ký tự đầu in hoa để hiển thị an toàn trong nội dung thông báo.
 */
export function formatShortRefId(refId: string): string {
  return refId.trim().slice(0, 8).toUpperCase();
}

/**
 * Tạo nội dung thông báo ngắn gọn theo FR-48:
 * chỉ chứa mã yêu cầu rút gọn, loại yêu cầu và trạng thái;
 * tuyệt đối không đưa SĐT, email, địa chỉ hay lý do từ chối vào nội dung.
 */
export function buildNotificationContent(
  type: NotificationType,
  refId: string,
  profileRequestType?: ProfileRequestType,
): string {
  const shortCode = formatShortRefId(refId);
  const profileLabel = profileRequestType
    ? (PROFILE_REQUEST_TYPE_LABELS[profileRequestType] ?? 'cập nhật phả hệ')
    : 'cập nhật phả hệ';

  switch (type) {
    case NOTIFICATION_TYPES.JOIN_REQUEST_CREATED:
      return `Có yêu cầu gia nhập mới (#${shortCode}) đang chờ duyệt.`;
    case NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED:
      return `Yêu cầu gia nhập (#${shortCode}) của bạn đã được phê duyệt.`;
    case NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED:
      return `Yêu cầu gia nhập (#${shortCode}) của bạn đã bị từ chối.`;
    case NOTIFICATION_TYPES.JOIN_REQUEST_ESCALATED:
      return `Yêu cầu gia nhập (#${shortCode}) đã được chuyển cấp lên Trưởng họ chờ duyệt.`;
    case NOTIFICATION_TYPES.INVITATION_RECEIVED:
      return `Bạn có lời mời gia nhập dòng họ (#${shortCode}) đang chờ xác nhận.`;
    case NOTIFICATION_TYPES.INVITATION_ACCEPTED:
      return `Lời mời gia nhập (#${shortCode}) đã được chấp nhận.`;
    case NOTIFICATION_TYPES.INVITATION_DECLINED:
      return `Lời mời gia nhập (#${shortCode}) đã bị từ chối.`;
    case NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED:
      return `Có yêu cầu phả hệ (${profileLabel}) (#${shortCode}) đang chờ duyệt.`;
    case NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED:
      return `Yêu cầu phả hệ (${profileLabel}) (#${shortCode}) đã được chuyển cấp lên Trưởng họ chờ duyệt.`;
    case NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED:
      return `Yêu cầu phả hệ (${profileLabel}) (#${shortCode}) của bạn đã được phê duyệt.`;
    case NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED:
      return `Yêu cầu phả hệ (${profileLabel}) (#${shortCode}) của bạn đã bị từ chối.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_CREATED:
      return `Có phiếu hỗ trợ mới (#${shortCode}) đang chờ xác nhận.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_CONFIRMED:
      return `Phiếu hỗ trợ (#${shortCode}) đã được xác nhận, đang chờ kỹ thuật viên tiếp nhận.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_NEEDS_FURTHER:
      return `Phiếu hỗ trợ (#${shortCode}) của bạn cần xử lý thêm.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_SUPPLEMENTED:
      return `Phiếu hỗ trợ (#${shortCode}) đã có thông tin bổ sung.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_RESOLVED:
      return `Phiếu hỗ trợ (#${shortCode}) của bạn đã được xử lý.`;
    case NOTIFICATION_TYPES.SUPPORT_TICKET_REJECTED:
      return `Phiếu hỗ trợ (#${shortCode}) của bạn đã bị từ chối.`;
    case NOTIFICATION_TYPES.CONTRIBUTION_CREATED:
      return `Có yêu cầu ghi nhận đóng góp mới (#${shortCode}) đang chờ đối chiếu.`;
    case NOTIFICATION_TYPES.CONTRIBUTION_APPROVED:
      return `Yêu cầu ghi nhận đóng góp (#${shortCode}) của bạn đã được xác nhận.`;
    case NOTIFICATION_TYPES.CONTRIBUTION_REJECTED:
      return `Yêu cầu ghi nhận đóng góp (#${shortCode}) của bạn đã bị từ chối.`;
    case NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED:
      return `Quyền Trưởng họ đã được chuyển giao (#${shortCode}).`;
    default:
      return `Bạn có thông báo mới (#${shortCode}).`;
  }
}

/**
 * Tiêu đề email theo loại thông báo.
 */
export function getEmailSubject(type: string): string {
  switch (type) {
    case NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED:
      return '[Gia phả] Yêu cầu gia nhập đã được phê duyệt';
    case NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED:
      return '[Gia phả] Yêu cầu gia nhập đã bị từ chối';
    case NOTIFICATION_TYPES.INVITATION_RECEIVED:
      return '[Gia phả] Bạn có lời mời gia nhập dòng họ';
    case NOTIFICATION_TYPES.EVENT_REMINDER:
      return '[Gia phả] Nhắc nhở sự kiện sắp diễn ra';
    case NOTIFICATION_TYPES.EVENT_CANCELLED:
      return '[Gia phả] Thông báo hủy sự kiện';
    case NOTIFICATION_TYPES.EVENT_RESCHEDULED:
      return '[Gia phả] Thông báo thay đổi ngày sự kiện';
    case NOTIFICATION_TYPES.CONTRIBUTION_APPROVED:
      return '[Gia phả] Đóng góp của bạn đã được xác nhận';
    case NOTIFICATION_TYPES.CONTRIBUTION_REJECTED:
      return '[Gia phả] Yêu cầu ghi nhận đóng góp đã bị từ chối';
    case NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED:
      return '[Gia phả] Thông báo chuyển giao quyền Trưởng họ';
    default:
      return '[Gia phả] Thông báo từ hệ thống gia phả';
  }
}

/**
 * Kiểm tra chuỗi là đúng một địa chỉ email hợp lệ (không chứa dấu phẩy, xuống dòng hay ký tự điều khiển).
 */
export function isSingleValidEmail(value: string | null | undefined): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 254) {
    return false;
  }
  // Chặn mọi ký tự ngăn cách nhiều địa chỉ hoặc header injection
  if (/[\s,;<>()[\]\\"'`\r\n]/.test(trimmed)) {
    return false;
  }
  return isEmail(trimmed);
}
