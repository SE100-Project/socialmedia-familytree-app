/**
 * Quy tắc đặt họ và tên thành viên: chỉ cho phép chữ cái tiếng Việt có dấu (NFC & NFD) / Latinh
 * và dấu cách thường. Không cho phép chữ số (0-9), ký tự đặc biệt hoặc ký tự xuống dòng/tab.
 */
export const PERSON_NAME_REGEX = /^[\p{L}\p{M} ]+$/u;
export const PERSON_NAME_INVALID_MESSAGE = 'Họ và tên chỉ được chứa chữ cái và khoảng trắng';

export function isValidPersonName(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && PERSON_NAME_REGEX.test(trimmed);
}
