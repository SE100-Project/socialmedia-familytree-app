import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.removeAttribute('style');
  document.documentElement.style.removeProperty('--scrollbar-comp');
});

/** Giả lập máy có thanh cuộn chiếm chỗ. */
function mockScrollbar(width: number) {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
    window.innerWidth - width,
  );
}

describe('Dialog: tiêu điểm và khóa cuộn', () => {
  it('assigns unique aria-labelledby IDs when two modals are open', () => {
    render(
      <>
        <Dialog isOpen onClose={() => {}} title="Hộp thoại thứ nhất">
          <p>Nội dung 1</p>
        </Dialog>
        <Dialog isOpen onClose={() => {}} title="Hộp thoại thứ hai">
          <p>Nội dung 2</p>
        </Dialog>
      </>,
    );

    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs).toHaveLength(2);

    const firstId = dialogs[0].getAttribute('aria-labelledby');
    const secondId = dialogs[1].getAttribute('aria-labelledby');
    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();
    expect(firstId).not.toBe(secondId);

    expect(document.getElementById(firstId!)?.textContent).toBe('Hộp thoại thứ nhất');
    expect(document.getElementById(secondId!)?.textContent).toBe('Hộp thoại thứ hai');
  });

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    render(
      <Dialog isOpen onClose={onClose} title="Xác nhận">
        <button type="button">OK</button>
      </Dialog>,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('traps Tab and Shift+Tab focus inside the modal', async () => {
    render(
      <>
        <button type="button">Ngoài modal</button>
        <Dialog isOpen onClose={() => {}} title="Chỉnh sửa">
          <button type="button">Giữa</button>
          <button type="button">Cuối</button>
        </Dialog>
      </>,
    );

    const firstBtn = screen.getByRole('button', { name: 'Đóng' });
    const lastBtn = screen.getByRole('button', { name: 'Cuối' });

    await waitFor(() => {
      expect(document.activeElement).toBe(firstBtn);
    });

    // Shift+Tab from first element wraps to last element
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastBtn);

    // Tab from last element wraps back to first element
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(firstBtn);
  });

  it('restores focus to the trigger element when closed', async () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Mở hộp thoại
          </button>
          <Dialog isOpen={open} onClose={() => setOpen(false)} title="Chi tiết">
            <button type="button" onClick={() => setOpen(false)}>
              Xong
            </button>
          </Dialog>
        </>
      );
    }

    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Mở hộp thoại' });
    trigger.focus();
    fireEvent.click(trigger);

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Đóng' }));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Xong' }));
    expect(document.activeElement).toBe(trigger);
  });

  it('uses reference-counted body scroll lock across nested modals', () => {
    function NestedDemo() {
      const [first, setFirst] = useState(true);
      const [second, setSecond] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setSecond(false)}>
            Đóng lớp 2
          </button>
          <button type="button" onClick={() => setFirst(false)}>
            Đóng lớp 1
          </button>
          <Dialog isOpen={first} onClose={() => setFirst(false)} title="Lớp 1">
            <p>A</p>
          </Dialog>
          <Dialog isOpen={second} onClose={() => setSecond(false)} title="Lớp 2">
            <p>B</p>
          </Dialog>
        </>
      );
    }

    render(<NestedDemo />);
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Đóng lớp 2' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Đóng lớp 1' }));
    expect(document.body.style.overflow).toBe('');
  });

  it('handles Escape and Tab only for the topmost nested modal', async () => {
    const onCloseBottom = vi.fn();
    const onCloseTop = vi.fn();

    render(
      <>
        <Dialog isOpen onClose={onCloseBottom} title="Hộp dưới">
          <button type="button">Nút dưới</button>
        </Dialog>
        <Dialog isOpen onClose={onCloseTop} title="Hộp trên">
          <button type="button">Nút trên 1</button>
          <button type="button">Nút trên 2</button>
        </Dialog>
      </>,
    );

    const topDialog = screen.getByRole('dialog', { name: 'Hộp trên' });
    const topClose = within(topDialog).getByRole('button', { name: 'Đóng' });
    const topBtn2 = screen.getByRole('button', { name: 'Nút trên 2' });

    await waitFor(() => {
      expect(document.activeElement).toBe(topClose);
    });

    // Shift+Tab wraps inside top modal instead of jumping to bottom modal
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(topBtn2);

    // Escape only closes the topmost modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseTop).toHaveBeenCalledTimes(1);
    expect(onCloseBottom).not.toHaveBeenCalled();
  });

  it('bù bề rộng thanh cuộn một lần khi hai hộp chồng nhau và trả lại giá trị cũ khi đóng hết', () => {
    mockScrollbar(15);
    document.body.style.paddingRight = '4px';
    const dialogs = (first: boolean, second: boolean) => (
      <>
        <Dialog isOpen={first} onClose={() => {}} title="Lớp 1">
          <p>A</p>
        </Dialog>
        <Dialog isOpen={second} onClose={() => {}} title="Lớp 2">
          <p>B</p>
        </Dialog>
      </>
    );

    const { rerender } = render(dialogs(true, false));
    expect(document.body.style.paddingRight).toBe('19px');
    expect(document.documentElement.style.getPropertyValue('--scrollbar-comp')).toBe('15px');

    rerender(dialogs(true, true));
    expect(document.body.style.paddingRight).toBe('19px');
    expect(document.documentElement.style.getPropertyValue('--scrollbar-comp')).toBe('15px');

    rerender(dialogs(false, true));
    expect(document.body.style.paddingRight).toBe('19px');
    expect(document.documentElement.style.getPropertyValue('--scrollbar-comp')).toBe('15px');

    rerender(dialogs(false, false));
    expect(document.body.style.paddingRight).toBe('4px');
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.getPropertyValue('--scrollbar-comp')).toBe('');
  });

  it('không thêm khoảng bù khi thanh cuộn không chiếm chỗ', () => {
    mockScrollbar(0);
    render(
      <Dialog isOpen onClose={() => {}} title="Xác nhận">
        <p>A</p>
      </Dialog>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('');
    expect(document.documentElement.style.getPropertyValue('--scrollbar-comp')).toBe('');
  });
});
