/**
 * Quy tắc đặt họ và tên thành viên: chỉ cho phép chữ cái tiếng Việt có dấu / Latinh và khoảng trắng.
 * Không cho phép chữ số (0-9) hoặc ký tự đặc biệt.
 */
export const PERSON_NAME_REGEX = /^[\p{L}\s]+$/u;
export const PERSON_NAME_INVALID_MESSAGE = 'Họ và tên chỉ được chứa chữ cái và khoảng trắng';

export function isValidPersonName(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && PERSON_NAME_REGEX.test(trimmed);
}
