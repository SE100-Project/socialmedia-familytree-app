import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { App } from '../App';
import { authApi } from '../lib/auth-api';
import { ApiError, getToken, onAuthChange, replaceToken, setToken } from '../lib/api';

const session = vi.hoisted(() => ({
  user: null as null | { status: string; profileId: null; roles: { type: string }[] },
}));
vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({ ...session, loading: false }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});
async function openPage(path: string, tech = false) {
  if (path === '/account')
    session.user = {
      status: 'ACTIVE',
      profileId: null,
      roles: tech ? [{ type: 'TECH_SUPPORT' }] : [],
    };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  if (path === '/account') {
    await screen.findByRole('button', { name: 'Đổi mật khẩu' }, { timeout: 5000 });
  } else if (path.startsWith('/forgot-password')) {
    await screen.findByRole(
      'button',
      { name: /Gửi liên kết đặt lại|Đổi mật khẩu/ },
      { timeout: 5000 },
    );
  }
}
function fill(id: string, value: string) {
  fireEvent.change(document.getElementById(id)!, { target: { value } });
}
function click(label: string) {
  fireEvent.click(screen.getByText(label));
}
function openPasswordDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
}
function submitPassword() {
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Đổi mật khẩu' }));
}

it('cho tài khoản chưa liên kết đổi mật khẩu và kiểm tra hai lỗi nhập liệu', async () => {
  await openPage('/account');
  expect(screen.getByText('Đang hoạt động')).toBeTruthy();
  const change = vi.spyOn(authApi, 'changePassword');
  openPasswordDialog();
  fill('sec-old-password', 'Example@123');
  fill('sec-new-password', 'Example@123');
  expect(screen.getByText('Đủ dài')).toBeTruthy();
  fill('sec-confirm-password', 'Example@456');
  submitPassword();
  expect(screen.getByText(/phải khác mật khẩu/)).toBeTruthy();
  expect(screen.getByText(/chưa khớp/)).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  expect(document.activeElement?.id).toBe('sec-new-password');
});
it('đóng hộp thoại đổi mật khẩu giữa chừng thì xóa ba ô, máy chủ báo lỗi thì giữ hộp thoại', async () => {
  const change = vi
    .spyOn(authApi, 'changePassword')
    .mockRejectedValue(new ApiError('Mật khẩu hiện tại không chính xác', 400));
  await openPage('/account');
  openPasswordDialog();
  fill('sec-old-password', 'SaiMatKhau');
  fill('sec-new-password', 'Example@456');
  fill('sec-confirm-password', 'Example@456');
  submitPassword();
  await screen.findByText('Mật khẩu hiện tại không chính xác');
  expect(change).toHaveBeenCalledWith({ oldPassword: 'SaiMatKhau', newPassword: 'Example@456' });
  click('Hủy');
  expect(screen.queryByRole('dialog')).toBeNull();
  openPasswordDialog();
  for (const id of ['sec-old-password', 'sec-new-password', 'sec-confirm-password']) {
    expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
  }
});
it('không nói đã bật hay chưa bật Google Authenticator, thiếu email và số thì ghi Chưa có', async () => {
  await openPage('/account');
  const card = screen.getByRole('region', { name: 'Đăng nhập' });
  expect(within(card).getAllByText('Chưa có')).toHaveLength(3);
  expect(within(card).queryByText(/Đã bật|Chưa bật/)).toBeNull();
});
it('Kỹ thuật viên có thể xác nhận tạo khóa, hiện, ẩn và đóng thiết lập', async () => {
  const setup = vi
    .spyOn(authApi, 'setupTotp')
    .mockRejectedValueOnce(new ApiError('Mật khẩu hiện tại không chính xác', 400))
    .mockResolvedValue({ secret: 'DEMO', uri: 'otpauth://totp/demo', message: '' });
  await openPage('/account', true);
  click('Thiết lập');
  expect(screen.getByRole('dialog')).toBeTruthy();
  click('Hủy');
  expect(setup).not.toHaveBeenCalled();
  click('Thiết lập');
  expect(screen.getByText('Tạo khóa mới thì khóa cũ ngừng dùng ngay.')).toBeTruthy();
  click('Tạo khóa mới');
  expect(screen.getByText('Vui lòng nhập mật khẩu hiện tại.')).toBeTruthy();
  expect(setup).not.toHaveBeenCalled();
  fill('sec-totp-password', 'SaiMatKhau');
  click('Tạo khóa mới');
  await screen.findByText('Mật khẩu hiện tại không chính xác');
  expect(screen.getByRole('dialog')).toBeTruthy();
  fill('sec-totp-password', 'Example@123');
  click('Tạo khóa mới');
  await screen.findByText('Hiện khóa');
  expect(setup).toHaveBeenLastCalledWith({ currentPassword: 'Example@123' });
  expect(document.getElementById('sec-totp-password')).toBeNull();
  expect(screen.queryByText('DEMO')).toBeNull();
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.queryByText('Sao chép')).toBeNull();
  click('Hiện khóa');
  expect(screen.getByText('DEMO')).toBeTruthy();
  expect(dialog.getByText('Sao chép')).toBeTruthy();
  click('Ẩn khóa');
  expect(screen.queryByText('DEMO')).toBeNull();
  click('Tiếp tục');
  fill('sec-totp-code', '123');
  click('Xác nhận mã');
  expect(screen.getByText('Mã xác thực phải gồm đúng 6 chữ số.')).toBeTruthy();

  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByText('Khóa mới chưa được xác nhận')).toBeTruthy();
  click('Quay lại');
  expect(document.getElementById('sec-totp-code')).toBeTruthy();
  fireEvent.keyDown(window, { key: 'Escape' });
  click('Đóng');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.innerHTML).not.toContain('DEMO');
});
it('nhập đúng mã từ ứng dụng thì xong, dán mã có khoảng trắng vẫn nhận', async () => {
  vi.spyOn(authApi, 'setupTotp').mockResolvedValue({
    secret: 'DEMO',
    uri: 'otpauth://totp/demo',
    message: '',
  });
  const verify = vi
    .spyOn(authApi, 'verifyTotpSetup')
    .mockResolvedValue({ success: true, message: 'Đã liên kết' });
  await openPage('/account');
  click('Thiết lập');
  fill('sec-totp-password', 'Example@123');
  click('Tạo khóa mới');
  await screen.findByText('Hiện khóa');
  click('Tiếp tục');
  fireEvent.paste(document.getElementById('sec-totp-code')!, {
    clipboardData: { getData: () => '123 456' },
  });
  click('Xác nhận mã');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(verify).toHaveBeenCalledWith('123456');
});
it('xác thực lại sau khi hết hạn và hoàn tất đặt lại mật khẩu', async () => {
  vi.spyOn(authApi, 'forgotPasswordVerifyTotp').mockResolvedValue({
    resetToken: 'demo',
    expiresInMinutes: 15,
    message: '',
  });
  vi.spyOn(authApi, 'resetPassword')
    .mockRejectedValueOnce(new ApiError('Mã đã hết hạn', 400))
    .mockResolvedValue({ success: true, message: 'Thành công' });
  await openPage('/forgot-password');
  fireEvent.click(screen.getByLabelText('Google Authenticator'));
  async function submit() {
    fill('forgot-identifier', '0901000003');
    fill('forgot-totp-code', '123456');
    click('Tiếp tục');
    await screen.findByRole('button', { name: 'Đổi mật khẩu' });
    fill('reset-new-password', 'Example@123');
    fill('reset-confirm-password', 'Example@123');
    fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  }
  await submit();
  await screen.findByText('Mã đã hết hạn');
  click('Nhập lại mã xác thực');
  await submit();
  await screen.findByRole('heading', { name: 'Đã đổi mật khẩu' });
  expect(screen.getByRole('link', { name: 'Đăng nhập' }).getAttribute('href')).toBe('/login');
  expect(screen.queryByText('Quay lại đăng nhập')).toBeNull();
});

it('khôi phục qua email: gửi yêu cầu rồi đặt mật khẩu bằng liên kết, token không còn trên địa chỉ', async () => {
  const request = vi.spyOn(authApi, 'forgotPasswordRequestEmail').mockResolvedValue({
    success: true,
    expiresInMinutes: 15,
    message: 'Nếu tài khoản tồn tại, liên kết đã được gửi.',
  });
  await openPage('/forgot-password');
  expect(document.getElementById('forgot-totp-code')).toBeNull();
  fill('forgot-identifier', '0901000003');
  click('Gửi liên kết đặt lại');
  await screen.findByText('Nếu tài khoản tồn tại, liên kết đã được gửi.');
  expect(request).toHaveBeenCalledWith({ identifier: '0901000003' });
  cleanup();

  const reset = vi
    .spyOn(authApi, 'resetPassword')
    .mockResolvedValue({ success: true, message: 'Thành công' });
  await openPage('/forgot-password#token=abc123');
  fill('reset-new-password', 'Example@123');
  fill('reset-confirm-password', 'Example@123');
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  await screen.findByRole('heading', { name: 'Đã đổi mật khẩu' });
  expect(reset).toHaveBeenCalledWith({ resetToken: 'abc123', newPassword: 'Example@123' });
});

it('mở liên kết #token=... khi đang ở sẵn /forgot-password vẫn chuyển sang bước đặt lại mật khẩu', async () => {
  vi.spyOn(authApi, 'forgotPasswordRequestEmail').mockResolvedValue({
    success: true,
    expiresInMinutes: 15,
    message: 'Nếu tài khoản tồn tại, liên kết đã được gửi.',
  });
  const reset = vi
    .spyOn(authApi, 'resetPassword')
    .mockResolvedValue({ success: true, message: 'Thành công' });
  function OpenSameTabLink() {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => navigate('/forgot-password#token=same-tab-token')}>
        Mở liên kết email
      </button>
    );
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/forgot-password']}>
        <App />
        <OpenSameTabLink />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await screen.findByText('Gửi liên kết đặt lại', undefined, { timeout: 5000 });
  fill('forgot-identifier', '0901000003');
  click('Gửi liên kết đặt lại');
  await screen.findByText('Nếu tài khoản tồn tại, liên kết đã được gửi.');

  click('Mở liên kết email');
  await screen.findByText('Liên kết chỉ dùng được một lần. Các thiết bị khác sẽ bị đăng xuất.');
  fill('reset-new-password', 'Example@123');
  fill('reset-confirm-password', 'Example@123');
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  await screen.findByRole('heading', { name: 'Đã đổi mật khẩu' });
  expect(reset).toHaveBeenCalledWith({
    resetToken: 'same-tab-token',
    newPassword: 'Example@123',
  });
});

it('đổi mật khẩu xong dùng token mới cho phiên hiện tại và không tải lại trang', async () => {
  setToken('token-cu');
  const changes: boolean[] = [];
  const unsubscribe = onAuthChange(({ sameAccount }) => changes.push(sameAccount));
  vi.spyOn(authApi, 'changePassword').mockImplementation(async () => {
    replaceToken('token-moi');
    return {
      success: true,
      message: 'Đã đăng xuất thiết bị khác.',
    };
  });
  await openPage('/account');
  openPasswordDialog();
  fill('sec-old-password', 'Example@123');
  fill('sec-new-password', 'Example@456');
  fill('sec-confirm-password', 'Example@456');
  submitPassword();
  await screen.findAllByText('Đã đăng xuất thiết bị khác.');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(getToken()).toBe('token-moi');
  expect(changes).toEqual([true]);
  unsubscribe();
  setToken(null);
});
