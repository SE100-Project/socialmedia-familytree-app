import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../ui';
import { AccountCodeStrip } from './AccountCodeStrip';

describe('AccountCodeStrip', () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('xóa hẹn giờ cũ khi bấm sao chép lại trước khi hết 2 giây', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <ToastProvider>
        <AccountCodeStrip accountCode="ACC00001" />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Sao chép/ }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('ACC00001');
    expect(screen.getByRole('button', { name: /Đã sao chép/ })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole('button', { name: /Đã sao chép/ })).toBeTruthy();

    // Bấm lại -> hẹn giờ 2 giây phải chạy lại từ đầu
    fireEvent.click(screen.getByRole('button', { name: /Đã sao chép/ }));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('button', { name: /Đã sao chép/ })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('button', { name: /Sao chép/ })).toBeTruthy();
  });

  it('xóa hẹn giờ khi gỡ thành phần khỏi trang', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = render(
      <ToastProvider>
        <AccountCodeStrip accountCode="ACC00001" />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Sao chép/ }));
    await act(async () => {
      await Promise.resolve();
    });

    const timersBeforeUnmount = vi.getTimerCount();
    rerender(<ToastProvider>{null}</ToastProvider>);
    expect(vi.getTimerCount()).toBe(timersBeforeUnmount - 1);
  });
});
