import { describe, expect, it, vi } from 'vitest';
import { ANONYMOUS_MEMBER_NAME, displayMemberName } from './member-name';

describe('displayMemberName', () => {
  it('giữ nguyên tên thường và không gọi hàm dịch', () => {
    const t = vi.fn((text: string) => `translated:${text}`);
    expect(displayMemberName(t, 'Nguyễn Minh Quân')).toBe('Nguyễn Minh Quân');
    expect(t).not.toHaveBeenCalled();
  });

  it('đưa "Khuyết danh" qua hàm dịch t', () => {
    const t = vi.fn((text: string) => (text === ANONYMOUS_MEMBER_NAME ? 'Unnamed' : text));
    expect(displayMemberName(t, ANONYMOUS_MEMBER_NAME)).toBe('Unnamed');
    expect(t).toHaveBeenCalledWith(ANONYMOUS_MEMBER_NAME);
  });
});
