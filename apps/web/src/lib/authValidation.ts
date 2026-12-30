import { ApiError } from './api';

const VN_PHONE_REGEX = /^0[35789]\d{8}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Chuẩn hóa SĐT Việt Nam về dạng 0xxxxxxxxx (khớp backend normalizeVnPhone). */
export function normalizePhone(value: string): string {
  const digits = value.replace(/[\s.\-()]/g, '');
  if (/^\+84\d{9}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^84\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  return digits;
}

export function validateIdentifier(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Vui lòng nhập số điện thoại hoặc email.';
  }
  if (trimmed.includes('@')) {
    if (!EMAIL_REGEX.test(trimmed)) {
      return 'Email không đúng định dạng.';
    }
    return null;
  }
  const phone = normalizePhone(trimmed);
  if (!VN_PHONE_REGEX.test(phone)) {
    return 'Số điện thoại không hợp lệ (ví dụ: 0901234567).';
  }
  return null;
}

export function validatePhone(value: string): string | null {
  const phone = normalizePhone(value);
  if (!phone) {
    return 'Vui lòng nhập số điện thoại.';
  }
  if (!VN_PHONE_REGEX.test(phone)) {
    return 'Số điện thoại Việt Nam không hợp lệ (ví dụ: 0901234567).';
  }
  return null;
}

export function validateEmailOptional(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return 'Email không đúng định dạng.';
  }
  return null;
}

export const PERSON_NAME_REGEX = /^[\p{L}\p{M} ]+$/u;
export const PERSON_NAME_INVALID_ERROR = 'Họ và tên chỉ được chứa chữ cái và khoảng trắng.';

export function isValidPersonName(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && PERSON_NAME_REGEX.test(trimmed);
}

export function validateDisplayName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Vui lòng nhập họ và tên của bạn.';
  }
  if (trimmed.length < 2) {
    return 'Họ và tên phải có ít nhất 2 ký tự.';
  }
  if (trimmed.length > 120) {
    return 'Họ và tên không được vượt quá 120 ký tự.';
  }
  if (!PERSON_NAME_REGEX.test(trimmed)) {
    return PERSON_NAME_INVALID_ERROR;
  }
  return null;
}

export function validatePassword(value: string, minLength = 1): string | null {
  if (!value) {
    return 'Vui lòng nhập mật khẩu.';
  }
  if (!value.trim()) {
    return 'Mật khẩu không được chỉ chứa khoảng trắng.';
  }
  if (value.length < minLength) {
    return `Mật khẩu phải có ít nhất ${minLength} ký tự.`;
  }
  if (value.length > 128) {
    return 'Mật khẩu không được vượt quá 128 ký tự.';
  }
  return null;
}

export function formatAuthError(err: unknown, context: 'login' | 'register'): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }

  if (err instanceof ApiError) {
    if (err.status === 401 && context === 'login') {
      return 'Số điện thoại/email hoặc mật khẩu không đúng.';
    }
    if (err.status === 409 && context === 'register') {
      return 'Số điện thoại hoặc email này đã được đăng ký.';
    }
    if (err.status >= 500) {
      return 'Hệ thống đang bận. Vui lòng thử lại sau.';
    }
    if (err.message && !/^Lỗi \d+$/.test(err.message)) {
      return err.message;
    }
    if (err.status === 429) {
      return 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.';
    }
    return context === 'login'
      ? 'Đăng nhập không thành công. Vui lòng thử lại.'
      : 'Đăng ký không thành công. Vui lòng thử lại.';
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }

  return 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}
