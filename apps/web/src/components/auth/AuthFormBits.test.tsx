import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtpCodeInput } from './AuthFormBits';

describe('OtpCodeInput', () => {
  afterEach(() => {
    cleanup();
  });

  it('không gắn lớp is-filled cho ô đã nhập và chỉ gắn is-error khi có lỗi', () => {
    const { rerender } = render(<OtpCodeInput value="123" onChange={vi.fn()} />);

    const boxes = screen.getAllByRole('textbox');
    expect(boxes).toHaveLength(6);
    for (const box of boxes) {
      expect(box.classList.contains('code-box')).toBe(true);
      expect(box.classList.contains('is-filled')).toBe(false);
      expect(box.classList.contains('is-error')).toBe(false);
    }

    rerender(<OtpCodeInput value="123456" hasError onChange={vi.fn()} />);
    for (const box of screen.getAllByRole('textbox')) {
      expect(box.classList.contains('is-filled')).toBe(false);
      expect(box.classList.contains('is-error')).toBe(true);
    }
  });
});
