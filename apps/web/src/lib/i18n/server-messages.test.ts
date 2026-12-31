import { describe, expect, it } from 'vitest';
import { sanitizeUiMessage } from '../api';
import { translate, type Language } from './index';
import { translateServerMessage } from './server-messages';

function makeT(lang: Language) {
  return (text: string, params?: Record<string, string | number>) => translate(lang, text, params);
}

describe('translateServerMessage', () => {
  it('dịch các thông điệp lỗi HTTP tiếng Anh mặc định sang tiếng Việt và tiếng Anh tự nhiên', () => {
    const tVi = makeT('vi');
    const tEn = makeT('en');

    for (const msg of [
      'Internal server error',
      'INTERNAL SERVER ERROR',
      'Bad Gateway',
      'Service Unavailable',
      'Gateway Timeout',
    ]) {
      expect(translateServerMessage(tVi, msg)).toBe('Máy chủ đang gặp lỗi. Thử lại sau ít phút.');
      expect(translateServerMessage(tEn, msg)).toBe(
        'The server has a problem. Try again in a few minutes.',
      );
    }

    for (const msg of ['Too Many Requests', 'ThrottlerException: Too Many Requests']) {
      expect(translateServerMessage(tVi, msg)).toBe('Bạn thao tác quá nhanh. Thử lại sau ít phút.');
      expect(translateServerMessage(tEn, msg)).toBe(
        "You're going too fast. Try again in a few minutes.",
      );
    }

    for (const msg of ['Forbidden', 'Forbidden resource', 'forbidden']) {
      expect(translateServerMessage(tVi, msg)).toBe('Bạn không có quyền làm việc này.');
      expect(translateServerMessage(tEn, msg)).toBe("You don't have permission to do this.");
    }
  });

  it('câu lỗi sai kiểu dữ liệu hiện một câu chung ở cả hai thứ tiếng', () => {
    for (const msg of [
      'branchId phải là UUID hợp lệ',
      'cursor không hợp lệ',
      sanitizeUiMessage('cursor phải là UUID hợp lệ'),
      'limit tối đa là 50',
      'idempotencyKey không được vượt quá 128 ký tự',
      'Nội dung bài viết phải là chuỗi ký tự',
      'Loại quan hệ phải là PARENT_CHILD hoặc SPOUSE',
    ]) {
      expect(translateServerMessage(makeT('vi'), msg)).toBe(
        'Dữ liệu gửi lên chưa đúng. Tải lại trang rồi thử lại.',
      );
      expect(translateServerMessage(makeT('en'), msg)).toBe(
        'Something was wrong with the data sent. Reload the page and try again.',
      );
    }
  });

  it('câu lỗi người dùng sửa được thì giữ nguyên nghĩa, bỏ mã và cách nói nội bộ', () => {
    const vi = makeT('vi');
    const en = makeT('en');
    expect(translateServerMessage(vi, 'Mật khẩu không được vượt quá 128 ký tự')).toBe(
      'Mật khẩu không được vượt quá 128 ký tự',
    );
    expect(translateServerMessage(vi, 'Không thể chỉnh sửa hồ sơ đã xóa mềm')).toBe(
      'Không thể chỉnh sửa hồ sơ đã xóa',
    );
    expect(translateServerMessage(en, 'Không thể chỉnh sửa hồ sơ đã xóa mềm')).toBe(
      "An anonymous profile can't be edited",
    );
    expect(translateServerMessage(en, 'Tối đa 20 lượt nhắc tên mỗi bình luận')).toBe(
      'You can mention at most 20 people',
    );
    expect(translateServerMessage(en, 'Ngày chi không được lớn hơn ngày hiện tại')).toBe(
      "The date can't be in the future",
    );
  });
});
