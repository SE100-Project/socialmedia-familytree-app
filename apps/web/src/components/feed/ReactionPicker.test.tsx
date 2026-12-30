// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});
