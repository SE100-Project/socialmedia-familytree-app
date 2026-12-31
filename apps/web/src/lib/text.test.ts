import { describe, expect, it } from 'vitest';
import { getInitials } from './text';

describe('getInitials', () => {
  it.each([
    ['Nguyễn Minh An', 'MA'],
    ['Bùi Ánh', 'BÁ'],
    ['Đỗ thị ước', 'TƯ'],
    ['Thịnh', 'T'],
    ['  Nguyễn   Phúc  Khải ', 'PK'],
    ['Bùi Ánh'.normalize('NFD'), 'BÁ'],
  ])('tên người "%s" lấy chữ đầu của hai từ cuối', (name, expected) => {
    expect(getInitials(name)).toBe(expected);
  });

  it.each([
    ['Cụ Nguyễn Phúc Khải', 'PK'],
    ['Bà Hoa Mai', 'HM'],
    ['ông Trần Sơn', 'TS'],
    ['Bà Hoa', 'BH'],
    ['Ông', 'Ô'],
  ])('"%s" chỉ bỏ danh xưng khi còn từ hai từ trở lên', (name, expected) => {
    expect(getInitials(name)).toBe(expected);
  });

  it('không có tên thì dùng chữ thay thế', () => {
    expect(getInitials(null)).toBe('TV');
    expect(getInitials('   ', 'B')).toBe('B');
  });

  it('chuỗi không phải tên người giữ cách lấy chữ đầu và chữ cuối', () => {
    expect(getInitials('Quỹ khuyến học', 'TV', { person: false })).toBe('QH');
    expect(getInitials('an@example.com', 'TV', { person: false })).toBe('AN');
    expect(getInitials('0901000001', 'TV', { person: false })).toBe('09');
  });
});
