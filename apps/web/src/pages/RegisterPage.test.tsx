// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { setToken } from '../lib/api';
import { MeProvider } from '../lib/me';
import { validateDisplayName } from '../lib/authValidation';
import { RegisterPage, validateBirthDate } from './RegisterPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MeProvider>
          <MemoryRouter initialEntries={['/register']}>
            <RegisterPage />
          </MemoryRouter>
        </MeProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('RegisterPage — đăng ký 2 bước có thông tin cá nhân', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setToken(null);
  });

  it('validateDisplayName / validateBirthDate chặn dữ liệu sai', () => {
    expect(validateDisplayName('  ')).toBeTruthy();
    expect(validateDisplayName('A')).toBeTruthy();
    expect(validateDisplayName('Nguyễn Văn A')).toBeNull();
    expect(validateBirthDate('')).toBeUndefined();
    expect(validateBirthDate('1899-12-31')).toBeTruthy();
    expect(validateBirthDate('2999-01-01')).toBeTruthy();
    expect(validateBirthDate('1990-05-20')).toBeUndefined();
  });

  it('không cho sang bước 2 khi thiếu họ tên / giới tính, sau đó gửi đủ thông tin cá nhân khi đăng ký', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/register')) {
        return jsonResponse({ success: true, accountCode: 'ACC00123', displayName: 'Trần Thị B' }, 201);
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({ accessToken: 'tok' });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ id: 'u1', roles: [], profileId: null, clanId: null });
      }
      void init;
      return jsonResponse({}, 404);
    });

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/ }));
    expect(await screen.findByText('Vui lòng nhập họ và tên của bạn.')).toBeTruthy();
    expect(screen.getByText('Vui lòng chọn giới tính')).toBeTruthy();
    expect(screen.queryByLabelText(/Số điện thoại/)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: '  Trần   Thị B ' } });
    fireEvent.click(screen.getByLabelText('Nữ'));
    fireEvent.change(screen.getByLabelText(/Ngày sinh/), { target: { value: '1999-03-04' } });
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/ }));

    const phone = await screen.findByLabelText(/Số điện thoại/);
    fireEvent.change(phone, { target: { value: '0912345678' } });
    for (const id of ['register-password', 'register-confirm']) {
      const input = document.getElementById(id) as HTMLInputElement;
      expect(input).toBeTruthy();
      fireEvent.change(input, { target: { value: 'Abc@12345' } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản/ }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/auth/register'))).toBe(true);
    });
    const registerCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/auth/register'));
    const body = JSON.parse(String(registerCall?.[1]?.body));
    expect(body).toMatchObject({
      displayName: 'Trần Thị B',
      gender: 'FEMALE',
      birthDate: '1999-03-04',
      phone: '0912345678',
    });
  });
});
