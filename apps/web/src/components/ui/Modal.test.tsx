// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('Modal accessibility and focus trap', () => {
  it('assigns unique aria-labelledby IDs when two modals are open', () => {
    render(
      <>
        <Modal isOpen onClose={() => {}} title="Hộp thoại thứ nhất">
          <p>Nội dung 1</p>
        </Modal>
        <Modal isOpen onClose={() => {}} title="Hộp thoại thứ hai">
          <p>Nội dung 2</p>
        </Modal>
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
      <Modal isOpen onClose={onClose} title="Xác nhận">
        <button type="button">OK</button>
      </Modal>,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('traps Tab and Shift+Tab focus inside the modal', async () => {
    render(
      <>
        <button type="button">Ngoài modal</button>
        <Modal isOpen onClose={() => {}} title="Chỉnh sửa">
          <button type="button">Đầu</button>
          <button type="button">Cuối</button>
        </Modal>
      </>,
    );

    const firstBtn = screen.getByRole('button', { name: 'Đầu' });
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
          <Modal isOpen={open} onClose={() => setOpen(false)} title="Chi tiết">
            <button type="button" onClick={() => setOpen(false)}>
              Đóng
            </button>
          </Modal>
        </>
      );
    }

    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Mở hộp thoại' });
    trigger.focus();
    fireEvent.click(trigger);

    const closeBtn = screen.getByRole('button', { name: 'Đóng' });
    await waitFor(() => {
      expect(document.activeElement).toBe(closeBtn);
    });

    fireEvent.click(closeBtn);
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
          <Modal isOpen={first} onClose={() => setFirst(false)} title="Lớp 1">
            <p>A</p>
          </Modal>
          <Modal isOpen={second} onClose={() => setSecond(false)} title="Lớp 2">
            <p>B</p>
          </Modal>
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
        <Modal isOpen onClose={onCloseBottom} title="Modal dưới">
          <button type="button">Nút dưới</button>
        </Modal>
        <Modal isOpen onClose={onCloseTop} title="Modal trên">
          <button type="button">Nút trên 1</button>
          <button type="button">Nút trên 2</button>
        </Modal>
      </>,
    );

    const topBtn1 = screen.getByRole('button', { name: 'Nút trên 1' });
    const topBtn2 = screen.getByRole('button', { name: 'Nút trên 2' });

    await waitFor(() => {
      expect(document.activeElement).toBe(topBtn1);
    });

    // Shift+Tab wraps inside top modal instead of jumping to bottom modal
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(topBtn2);

    // Escape only closes the topmost modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseTop).toHaveBeenCalledTimes(1);
    expect(onCloseBottom).not.toHaveBeenCalled();
  });
});
