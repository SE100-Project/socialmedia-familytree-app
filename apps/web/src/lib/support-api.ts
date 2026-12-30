import { api } from './api';
import { isValidPersonName, PERSON_NAME_INVALID_ERROR } from './authValidation';
import { getTodayVietnamDateKey } from './date';
import { isDeathBeforeBirth } from './death-date';
import { ISO_DATE_REGEX, UUID_REGEX } from './funds-api';
import type { CalendarType, PaginatedResult } from './genealogy-api';

export type SupportTicketCategory = 'PROFILE_DATA' | 'ACCOUNT_LINK' | 'SYSTEM_ERROR' | 'OTHER';
export type SupportTicketStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'NEEDS_FURTHER'
  | 'RESOLVED'
  | 'REJECTED'
  | 'CANCELLED';
export type TicketListScope = 'mine' | 'managed' | 'technical';
export type TicketAction =
  | 'confirm'
  | 'reject'
  | 'cancel'
  | 'accept'
  | 'needs-further'
  | 'supplement'
  | 'profile-correction'
  | 'resolve';

export interface TicketEntry {
  id: string;
  action: string;
  actorName: string;
  note: string | null;
  createdAt: string;
}

export interface CorrectableProfile {
  id: string;
  status: 'ALIVE' | 'DECEASED' | 'REMOVED';
  fullName: string;
  birthDate: string | null;
  deathDate: string | null;
  deathCalendar: CalendarType | null;
  updatedAt: string;
}

export interface SupportTicketView {
  id: string;
  category: SupportTicketCategory;
  title: string;
  description: string;
  reason: string;
  status: SupportTicketStatus;
  requesterName: string;
  targetProfileId: string | null;
  targetProfileName: string | null;
  createdAt: string;
  updatedAt: string;
  entries: TicketEntry[];
  availableActions: TicketAction[];
  correctableProfile: CorrectableProfile | null;
}

export interface CreateSupportTicketPayload {
  category: SupportTicketCategory;
  title: string;
  description: string;
  reason: string;
  targetProfileId?: string | null;
}

export interface CorrectProfilePayload {
  note: string;
  expectedUpdatedAt: string;
  fullName?: string;
  birthDate?: string;
  deathDate?: string;
  deathCalendar?: CalendarType;
}

export const SUPPORT_CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  PROFILE_DATA: 'Sai dữ liệu hồ sơ',
  ACCOUNT_LINK: 'Sai liên kết tài khoản',
  SYSTEM_ERROR: 'Lỗi hệ thống',
  OTHER: 'Yêu cầu khác',
};

export const SUPPORT_STATUS_LABELS: Record<SupportTicketStatus, string> = {
  PENDING: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  IN_PROGRESS: 'Đang xử lý',
  NEEDS_FURTHER: 'Cần bổ sung',
  RESOLVED: 'Đã hoàn tất',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
};

export const SUPPORT_ENTRY_ACTION_LABELS: Record<string, string> = {
  CREATED: 'Tạo phiếu hỗ trợ',
  CONFIRMED: 'Xác nhận nhu cầu can thiệp',
  REJECTED: 'Từ chối phiếu',
  CANCELLED: 'Người gửi đã hủy phiếu',
  ACCEPTED: 'Kỹ thuật viên tiếp nhận xử lý',
  NEEDS_FURTHER: 'Yêu cầu bổ sung thông tin',
  SUPPLEMENTED: 'Người gửi bổ sung thông tin',
  PROFILE_CORRECTED: 'Chỉnh sửa hồ sơ Đã mất theo phiếu',
  RESOLVED: 'Hoàn tất xử lý',
};

export const SUPPORT_QUERY_KEYS = {
  all: ['support-tickets'] as const,
  lists: () => ['support-tickets', 'list'] as const,
  list: (scope: TicketListScope, status?: SupportTicketStatus | '') =>
    ['support-tickets', 'list', scope, status || 'all'] as const,
  detail: (id: string) => ['support-tickets', 'detail', id] as const,
};

function isValidCalendarDate(dateKey: string): boolean {
  if (!ISO_DATE_REGEX.test(dateKey)) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface CreateTicketFormValues {
  category: SupportTicketCategory;
  title: string;
  description: string;
  reason: string;
  targetProfileId: string;
}

export interface CreateTicketFormErrors {
  title?: string;
  description?: string;
  reason?: string;
  targetProfileId?: string;
}

export function validateCreateTicketForm(
  values: CreateTicketFormValues,
): { valid: boolean; errors: CreateTicketFormErrors } {
  const errors: CreateTicketFormErrors = {};
  const title = values.title.trim();
  const description = values.description.trim();
  const reason = values.reason.trim();
  const targetProfileId = values.targetProfileId.trim();

  if (!title) {
    errors.title = 'Vui lòng nhập tiêu đề phiếu hỗ trợ.';
  } else if (title.length > 200) {
    errors.title = 'Tiêu đề không được vượt quá 200 ký tự.';
  }

  if (!description) {
    errors.description = 'Vui lòng mô tả lỗi và dữ liệu cần xử lý.';
  } else if (description.length > 3000) {
    errors.description = 'Mô tả không được vượt quá 3000 ký tự.';
  }

  if (!reason) {
    errors.reason = 'Vui lòng nhập lý do cần Kỹ thuật viên hỗ trợ.';
  } else if (reason.length > 1000) {
    errors.reason = 'Lý do không được vượt quá 1000 ký tự.';
  }

  if (values.category === 'PROFILE_DATA') {
    if (!targetProfileId) {
      errors.targetProfileId = 'Vui lòng chọn hồ sơ cần sửa.';
    } else if (!UUID_REGEX.test(targetProfileId)) {
      errors.targetProfileId = 'Mã hồ sơ phải đúng định dạng mã định danh hợp lệ.';
    }
  } else if (targetProfileId && !UUID_REGEX.test(targetProfileId)) {
    errors.targetProfileId = 'Mã hồ sơ phải đúng định dạng mã định danh hợp lệ.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateTicketNote(note: string, emptyMessage = 'Vui lòng nhập nội dung.'): string | null {
  const trimmed = note.trim();
  if (!trimmed) return emptyMessage;
  if (trimmed.length > 2000) return 'Nội dung không được vượt quá 2000 ký tự.';
  return null;
}

export interface ProfileCorrectionFormValues {
  fullName: string;
  birthDate: string;
  deathDate: string;
  deathCalendar: CalendarType | '';
  note: string;
}

export interface ProfileCorrectionFormErrors {
  fullName?: string;
  birthDate?: string;
  deathDate?: string;
  deathCalendar?: string;
  note?: string;
  general?: string;
}

export function validateProfileCorrectionForm(
  values: ProfileCorrectionFormValues,
  original: CorrectableProfile,
  todayKey: string = getTodayVietnamDateKey(),
): {
  valid: boolean;
  errors: ProfileCorrectionFormErrors;
  changedFields: Omit<CorrectProfilePayload, 'note' | 'expectedUpdatedAt'>;
} {
  const errors: ProfileCorrectionFormErrors = {};
  const changedFields: Omit<CorrectProfilePayload, 'note' | 'expectedUpdatedAt'> = {};

  const fullName = values.fullName.trim();
  if (!fullName) {
    errors.fullName = 'Họ tên thành viên không được để trống.';
  } else if (fullName.length > 120) {
    errors.fullName = 'Họ tên không được vượt quá 120 ký tự.';
  } else if (!isValidPersonName(fullName)) {
    errors.fullName = PERSON_NAME_INVALID_ERROR;
  } else if (fullName !== original.fullName) {
    changedFields.fullName = fullName;
  }

  const origBirth = original.birthDate ? original.birthDate.slice(0, 10) : '';
  const birthDate = values.birthDate.trim();
  if (birthDate !== origBirth) {
    if (!birthDate) {
      errors.birthDate = 'Không thể xóa trống ngày sinh qua thao tác sửa này.';
    } else if (!isValidCalendarDate(birthDate)) {
      errors.birthDate = 'Ngày sinh không hợp lệ.';
    } else if (birthDate > todayKey) {
      errors.birthDate = 'Ngày sinh không được ở trong tương lai.';
    } else {
      changedFields.birthDate = birthDate;
    }
  }

  const origDeath = original.deathDate ? original.deathDate.slice(0, 10) : '';
  const deathDate = values.deathDate.trim();
  if (deathDate !== origDeath) {
    if (!deathDate) {
      errors.deathDate = 'Ngày mất không được để trống cho hồ sơ Đã mất.';
    } else if (!isValidCalendarDate(deathDate)) {
      errors.deathDate = 'Ngày mất không hợp lệ.';
    } else if (deathDate > todayKey) {
      errors.deathDate = 'Ngày mất không được ở trong tương lai.';
    } else {
      changedFields.deathDate = deathDate;
    }
  }

  const effectiveBirth = birthDate || origBirth;
  const effectiveDeath = deathDate || origDeath;
  if (
    effectiveBirth &&
    effectiveDeath &&
    isValidCalendarDate(effectiveBirth) &&
    isValidCalendarDate(effectiveDeath) &&
    isDeathBeforeBirth(
      effectiveBirth,
      effectiveDeath,
      values.deathCalendar || original.deathCalendar || null,
    )
  ) {
    errors.deathDate = 'Ngày mất không được trước ngày sinh.';
  }

  const origCal = original.deathCalendar ?? '';
  if (values.deathCalendar !== origCal) {
    if (values.deathCalendar === 'SOLAR' || values.deathCalendar === 'LUNAR') {
      changedFields.deathCalendar = values.deathCalendar;
    } else {
      errors.deathCalendar = 'Vui lòng chọn loại lịch ngày mất (Dương lịch hoặc Âm lịch).';
    }
  }

  const noteErr = validateTicketNote(values.note, 'Vui lòng nhập căn cứ chỉnh sửa hồ sơ.');
  if (noteErr) errors.note = noteErr;

  if (Object.keys(changedFields).length === 0 && Object.keys(errors).length === 0) {
    errors.general = 'Chưa có thông tin nào thay đổi so với hồ sơ hiện tại.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    changedFields,
  };
}

export const supportApi = {
  list(params?: {
    scope?: TicketListScope;
    status?: SupportTicketStatus;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<SupportTicketView>> {
    const search = new URLSearchParams();
    if (params?.scope) search.set('scope', params.scope);
    if (params?.status) search.set('status', params.status);
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<PaginatedResult<SupportTicketView>>(`/support-tickets${qs ? `?${qs}` : ''}`);
  },

  get(id: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}`);
  },

  create(payload: CreateSupportTicketPayload): Promise<SupportTicketView> {
    return api<SupportTicketView>('/support-tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  confirm(id: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  reject(id: string, note: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  cancel(id: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  accept(id: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  needsFurther(id: string, note: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/needs-further`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  supplement(id: string, note: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/supplement`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  resolve(id: string, note: string): Promise<SupportTicketView> {
    return api<SupportTicketView>(`/support-tickets/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  correctProfile(id: string, payload: CorrectProfilePayload): Promise<SupportTicketView> {
    return api<SupportTicketView>(
      `/support-tickets/${encodeURIComponent(id)}/profile-correction`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },
};
