// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReactionPicker } from './ReactionPicker';

describe('ReactionPicker', () => {
  afterEach(() => {
    cleanup();
  });

  it('đóng bảng cảm xúc bằng Escape trả tiêu điểm về nút mở', () => {
    render(<ReactionPicker myReaction={null} onSelect={vi.fn()} />);

    const trigger = screen.getByRole('button', { name: 'Cảm xúc' });
    fireEvent.click(trigger);

    const loveBtn = screen.getByRole('button', { name: 'Yêu thích' });
    loveBtn.focus();
    expect(document.activeElement).toBe(loveBtn);

    fireEvent.keyDown(loveBtn, { key: 'Escape' });

    expect(screen.queryByRole('group', { name: 'Chọn cảm xúc' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('chọn một cảm xúc xong thì đóng bảng và trả tiêu điểm về nút mở', () => {
    const onSelect = vi.fn();
    render(<ReactionPicker myReaction={null} onSelect={onSelect} />);

    const trigger = screen.getByRole('button', { name: 'Cảm xúc' });
    fireEvent.click(trigger);

    const loveBtn = screen.getByRole('button', { name: 'Yêu thích' });
    loveBtn.focus();
    fireEvent.click(loveBtn);

    expect(onSelect).toHaveBeenCalledWith('LOVE');
    expect(screen.queryByRole('group', { name: 'Chọn cảm xúc' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('Tab ra ngoài đóng bảng cảm xúc nhưng không giành lại tiêu điểm', () => {
    render(
      <div>
        <ReactionPicker myReaction={null} onSelect={vi.fn()} />
        <button type="button">Bình luận</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Cảm xúc' });
    fireEvent.click(trigger);

    const loveBtn = screen.getByRole('button', { name: 'Yêu thích' });
    loveBtn.focus();

    const outsideBtn = screen.getByRole('button', { name: 'Bình luận' });
    outsideBtn.focus();
    fireEvent.blur(loveBtn, { relatedTarget: outsideBtn });

    expect(screen.queryByRole('group', { name: 'Chọn cảm xúc' })).toBeNull();
    expect(document.activeElement).toBe(outsideBtn);
  });

  it('rê chuột vào nút mở bảng cảm xúc không cần ấn và tự đóng khi rời chuột', () => {
    vi.useFakeTimers();
    try {
      render(<ReactionPicker myReaction={null} onSelect={vi.fn()} />);

      const trigger = screen.getByRole('button', { name: 'Cảm xúc' });
      const wrap = trigger.parentElement!;
      fireEvent.pointerEnter(wrap, { pointerType: 'mouse' });
      expect(screen.queryByRole('group', { name: 'Chọn cảm xúc' })).toBeNull();

      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(screen.getByRole('group', { name: 'Chọn cảm xúc' })).toBeTruthy();

      fireEvent.pointerLeave(wrap, { pointerType: 'mouse' });
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(screen.queryByRole('group', { name: 'Chọn cảm xúc' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('gắn data-reaction tương ứng trên nút khi đã chọn cảm xúc', () => {
    render(<ReactionPicker myReaction="LOVE" onSelect={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Yêu thích' });
    expect(trigger.getAttribute('data-reaction')).toBe('LOVE');
    expect(trigger.className).toContain('is-active');
  });
});
