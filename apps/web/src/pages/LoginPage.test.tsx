import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../lib/i18n';
import { LoginPage } from './LoginPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('LoginPage — lỗi đăng nhập & đổi ngôn ngữ', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setLanguage('vi');
    localStorage.clear();
  });

  it('401 hiện lỗi dưới ô mật khẩu và đánh dấu cả hai ô có lỗi', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ message: 'Sai số điện thoại/email hoặc mật khẩu' }, 401),
    );

    renderLogin();

    fireEvent.change(document.getElementById('login-identifier') as HTMLInputElement, {
      target: { value: '0901000003' },
    });
    fireEvent.change(document.getElementById('login-password') as HTMLInputElement, {
      target: { value: 'SaiMatKhau' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Số điện thoại/email hoặc mật khẩu không đúng.');
    expect(document.getElementById('login-identifier')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById('login-password')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('429 hiện hộp Tạm dừng đăng nhập, câu máy chủ và link Đặt lại mật khẩu nhưng không khóa ô nhập', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        {
          message:
            'Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau 12 phút.',
        },
        429,
      ),
    );

    renderLogin();

    fireEvent.change(document.getElementById('login-identifier') as HTMLInputElement, {
      target: { value: '0901000003' },
    });
    fireEvent.change(document.getElementById('login-password') as HTMLInputElement, {
      target: { value: 'SaiMatKhau' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByText('Tạm dừng đăng nhập')).toBeTruthy();
    expect(
      screen.getByText(
        'Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau 12 phút.',
      ),
    ).toBeTruthy();

    const resetLink = screen.getByRole('link', { name: 'Đặt lại mật khẩu' });
    expect(resetLink.getAttribute('href')).toBe('/forgot-password');
    expect((document.getElementById('login-identifier') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Đăng nhập' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('tài khoản bị khóa hiện hộp Tài khoản đang bị khóa và hướng dẫn liên hệ', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ message: 'Tài khoản đã bị khóa' }, 401),
    );

    renderLogin();

    fireEvent.change(document.getElementById('login-identifier') as HTMLInputElement, {
      target: { value: '0901000003' },
    });
    fireEvent.change(document.getElementById('login-password') as HTMLInputElement, {
      target: { value: 'Abc@12345' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByText('Tài khoản đang bị khóa')).toBeTruthy();
    expect(
      screen.getByText('Nếu đây là nhầm lẫn, hãy báo Trưởng chi hoặc Kỹ thuật viên.'),
    ).toBeTruthy();
  });

  it('đổi sang English thì tiêu đề và lỗi đang hiện đổi theo ngay lập tức', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        {
          message:
            'Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau 12 phút.',
        },
        429,
      ),
    );

    renderLogin();

    fireEvent.change(document.getElementById('login-identifier') as HTMLInputElement, {
      target: { value: '0901000003' },
    });
    fireEvent.change(document.getElementById('login-password') as HTMLInputElement, {
      target: { value: 'SaiMatKhau' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByText('Tạm dừng đăng nhập')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'English' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Log in' })).toBeTruthy();
    });
    expect(screen.getByText('Log in paused')).toBeTruthy();
    expect(
      screen.getByText(
        'Too many incorrect password attempts. Please try again in 12 minutes.',
      ),
    ).toBeTruthy();
  });
});
