import { ApiError } from '../../lib/api';
import { translateServerMessage, type Translate } from '../../lib/i18n/server-messages';

export function formatSecurityError(t: Translate, err: unknown): string {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return t('Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.');
  }
  if (err instanceof ApiError && err.status >= 500) {
    return t('Hệ thống đang bận. Vui lòng thử lại sau.');
  }
  if (err instanceof Error && err.message) return translateServerMessage(t, err.message);
  return err instanceof ApiError && err.status === 401
    ? t('Phiên đăng nhập hết hạn hoặc tài khoản đã bị khóa.')
    : t('Đã có lỗi xảy ra. Vui lòng thử lại.');
}
