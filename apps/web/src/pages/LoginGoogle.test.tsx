import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { authApi } from '../lib/auth-api';
import { LoginPage } from './LoginPage';

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    isMockMode: () => true,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LoginPage — Google Sign-In', () => {
  it('hiện bước bổ sung số điện thoại khi tài khoản Google đăng nhập lần đầu', async () => {
    const googleSpy = vi
      .spyOn(authApi, 'googleLogin')
      .mockResolvedValueOnce({
        needPhone: true,
        email: 'newuser@gmail.com',
        googleSub: 'sub-123',
        message: 'Cần bổ sung SĐT',
      })
      .mockResolvedValueOnce({
        accessToken: 'jwt-google-1',
        user: {
          id: 'acc-g1',
          accountCode: 'GP000123',
          phone: '0912345678',
          email: 'newuser@gmail.com',
        },
      });

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' }).getAttribute('href')).toBe(
      '/privacy',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục với Google (mô phỏng)' }));

    await waitFor(() => {
      expect(screen.getByText('Hoàn tất đăng ký với Google')).toBeTruthy();
    });
    expect(screen.getByText(/newuser@gmail\.com/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Số điện thoại Việt Nam/), {
      target: { value: '0912345678' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất đăng nhập' }));

    await waitFor(() => {
      expect(googleSpy).toHaveBeenLastCalledWith({
        idToken: 'mock_google_id_token_demo_googleuser@gmail.com',
        phone: '0912345678',
      });
    });
  });

  it('hiển thị thông báo lỗi rõ ràng khi server trả 503', async () => {
    vi.spyOn(authApi, 'googleLogin').mockRejectedValueOnce(
      new ApiError('Máy chủ chưa bật đăng nhập bằng Google', 503),
    );

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục với Google (mô phỏng)' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Máy chủ chưa bật đăng nhập bằng Google',
      );
    });
  });
});
