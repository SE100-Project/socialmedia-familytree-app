import { describe, expect, it } from 'vitest';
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
});
