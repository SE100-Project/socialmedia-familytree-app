import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    cleanup();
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

  it('không cho sang bước 2 khi thiếu họ tên / giới tính, sau đó gửi đủ thông tin cá nhân qua bước xác minh OTP', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/register/request-otp')) {
        return jsonResponse({
          challengeToken: 'tok-challenge',
          channel: 'PHONE',
          maskedTarget: '091****678',
          expiresInSeconds: 300,
          resendAfterSeconds: 60,
          devOtp: '123456',
        });
      }
      if (url.endsWith('/auth/register/verify-otp')) {
        return jsonResponse(
          { id: 'u1', accountCode: 'ACC00123', displayName: 'Trần Thị B', phone: '0912345678' },
          201,
        );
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

    fireEvent.click(screen.getByRole('button', { name: /^Tiếp tục$/ }));
    expect(await screen.findByText('Vui lòng nhập họ và tên của bạn.')).toBeTruthy();
    expect(screen.getByText('Vui lòng chọn giới tính')).toBeTruthy();
    expect(screen.queryByLabelText(/Số điện thoại/)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: '  Trần   Thị B ' } });
    fireEvent.change(screen.getByLabelText(/Giới tính/), { target: { value: 'FEMALE' } });
    fireEvent.change(screen.getByLabelText(/Ngày sinh/), { target: { value: '1999-03-04' } });
    fireEvent.click(screen.getByRole('button', { name: /^Tiếp tục$/ }));

    const phone = await screen.findByLabelText(/Số điện thoại/);
    fireEvent.change(phone, { target: { value: '0912345678' } });
    for (const id of ['register-password', 'register-confirm']) {
      const input = document.getElementById(id) as HTMLInputElement;
      expect(input).toBeTruthy();
      fireEvent.change(input, { target: { value: 'Abc@12345' } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Gửi mã xác minh/ }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith('/auth/register/request-otp')),
      ).toBe(true);
    });
    const reqOtpCall = fetchMock.mock.calls.find(([u]) =>
      String(u).endsWith('/auth/register/request-otp'),
    );
    const reqBody = JSON.parse(String(reqOtpCall?.[1]?.body));
    expect(reqBody).toMatchObject({
      displayName: 'Trần Thị B',
      gender: 'FEMALE',
      birthDate: '1999-03-04',
      phone: '0912345678',
    });

    const firstOtpInput = await screen.findByLabelText('Chữ số thứ 1 trong 6 số');
    fireEvent.change(firstOtpInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /^Xác minh$/ }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith('/auth/register/verify-otp')),
      ).toBe(true);
    });
    const verifyCall = fetchMock.mock.calls.find(([u]) =>
      String(u).endsWith('/auth/register/verify-otp'),
    );
    expect(JSON.parse(String(verifyCall?.[1]?.body))).toEqual({
      challengeToken: 'tok-challenge',
      code: '123456',
    });
  });

  it('khi máy chủ trả 400 yêu cầu email để gửi mã xác minh thì gắn lỗi ngay dưới ô Email, focus vào ô và đánh dấu bắt buộc', async () => {
    const serverMsg =
      'Hệ thống chưa gửi được mã qua tin nhắn. Vui lòng nhập email để nhận mã xác minh.';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/register/request-otp')) {
        return jsonResponse({ message: serverMsg }, 400);
      }
      return jsonResponse({}, 404);
    });

    renderPage();

    fireEvent.change(screen.getByLabelText(/Họ và tên/), { target: { value: 'Nguyễn Văn C' } });
    fireEvent.change(screen.getByLabelText(/Giới tính/), { target: { value: 'MALE' } });
    fireEvent.click(screen.getByRole('button', { name: /^Tiếp tục$/ }));

    fireEvent.change(await screen.findByLabelText(/Số điện thoại/), {
      target: { value: '0912345679' },
    });
    fireEvent.change(document.getElementById('register-password') as HTMLInputElement, {
      target: { value: 'Abc@12345' },
    });
    fireEvent.change(document.getElementById('register-confirm') as HTMLInputElement, {
      target: { value: 'Abc@12345' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Gửi mã xác minh/ }));

    expect(await screen.findAllByText(serverMsg)).toHaveLength(1);
    const emailInput = document.getElementById('register-email') as HTMLInputElement;
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(emailInput));

    // Lần gửi lại khi vẫn để trống email sẽ chặn ngay ở client, không gọi thêm request lỗi
    const callsBefore = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith('/auth/register/request-otp'),
    ).length;
    fireEvent.click(screen.getByRole('button', { name: /Gửi mã xác minh/ }));
    expect(await screen.findByText('Vui lòng nhập email để nhận mã xác minh.')).toBeTruthy();
    const callsAfter = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith('/auth/register/request-otp'),
    ).length;
    expect(callsAfter).toBe(callsBefore);
  });
});
