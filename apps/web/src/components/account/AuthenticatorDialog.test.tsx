import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../../lib/auth-api';
import { ToastProvider } from '../ui';
import { AuthenticatorDialog } from './AuthenticatorDialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.removeAttribute('style');
});

function mockTotpSetup() {
  return vi.spyOn(authApi, 'setupTotp').mockResolvedValue({
    secret: 'JBSWY3DPEHPK3PXP',
    uri: 'otpauth://totp/GiaPha:member?secret=JBSWY3DPEHPK3PXP',
    message: 'Đã tạo khóa thiết lập.',
  });
}

async function advanceToScanStep() {
  fireEvent.change(screen.getByLabelText(/Mật khẩu hiện tại/), {
    target: { value: 'Secret123!' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo khóa mới' }));
  await waitFor(() => {
    const scan = document.querySelector<HTMLElement>('.ac-scan');
    expect(scan).not.toBeNull();
    expect(scan?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(scan);
  });
}

describe('AuthenticatorDialog: tiêu điểm giữa các bước và hộp hỏi đóng', () => {
  it('đưa tiêu điểm vào khung .ac-scan khi chuyển từ bước xác nhận và khi quay lại từ bước nhập mã', async () => {
    mockTotpSetup();
    render(
      <ToastProvider>
        <AuthenticatorDialog onClose={vi.fn()} />
      </ToastProvider>,
    );

    await advanceToScanStep();

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(document.getElementById('sec-totp-code'));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    await waitFor(() => {
      const scan = document.querySelector<HTMLElement>('.ac-scan');
      expect(scan).not.toBeNull();
      expect(document.activeElement).toBe(scan);
    });
  });

  it('hộp "Khóa mới chưa được xác nhận" đưa tiêu điểm vào nút "Quay lại" và không kéo tiêu điểm về .ac-scan', async () => {
    mockTotpSetup();
    render(
      <ToastProvider>
        <AuthenticatorDialog onClose={vi.fn()} />
      </ToastProvider>,
    );

    await advanceToScanStep();

    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    const confirmCloseDialog = await screen.findByRole('dialog', {
      name: 'Khóa mới chưa được xác nhận',
    });
    expect(document.querySelector('.ac-scan')).toBeNull();

    const backBtn = within(confirmCloseDialog).getByRole('button', { name: 'Quay lại' });
    await waitFor(() => {
      expect(document.activeElement).toBe(backBtn);
    });

    fireEvent.click(backBtn);
    await waitFor(() => {
      const scan = document.querySelector<HTMLElement>('.ac-scan');
      expect(scan).not.toBeNull();
      expect(document.activeElement).toBe(scan);
    });
  });
});
