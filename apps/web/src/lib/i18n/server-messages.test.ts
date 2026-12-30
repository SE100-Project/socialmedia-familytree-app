import { describe, expect, it } from 'vitest';
import { translate } from './index';
import { translateServerMessage } from './server-messages';

describe('translateServerMessage', () => {
  const tEn = (text: string, params?: Record<string, string | number>) =>
    translate('en', text, params);
  const tVi = (text: string, params?: Record<string, string | number>) =>
    translate('vi', text, params);

  it('khớp mẫu câu chứa số và dịch đúng sang tiếng Anh', () => {
    const msg = 'Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau 12 phút.';
    expect(translateServerMessage(tEn, msg)).toBe(
      'Too many incorrect password attempts. Please try again in 12 minutes.',
    );
    expect(translateServerMessage(tVi, msg)).toBe(msg);
  });

  it('dịch câu có sẵn trong từ điển en.ts', () => {
    expect(translateServerMessage(tEn, 'Mã gia phả không tồn tại')).toBe(
      'Family code does not exist.',
    );
    expect(translateServerMessage(tEn, 'Máy chủ chưa bật đăng nhập bằng Google')).toBe(
      'Google sign-in is not enabled on this server.',
    );
  });

  it('giữ nguyên câu lạ không có trong danh sách mẫu hoặc từ điển', () => {
    const unknown = 'Một thông báo lạ từ máy chủ chưa có bản dịch.';
    expect(translateServerMessage(tEn, unknown)).toBe(unknown);
    expect(translateServerMessage(tVi, unknown)).toBe(unknown);
  });
});
