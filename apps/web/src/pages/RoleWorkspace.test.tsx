// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Me } from '../lib/me';

const session = vi.hoisted(() => ({
  user: null as Me | null,
}));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({
    ...session,
    loading: false,
    loggingOut: false,
    refreshMe: vi.fn(),
    logout: vi.fn(),
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});

function renderAt(path: string, user: Me) {
  session.user = user;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const techUser: Me = {
  id: 'acc-tech-1',
  accountCode: 'ACC00004',
  phone: '0901000004',
  email: 'kythuatvien@giapha.vn',
  status: 'ACTIVE',
  profileId: null,
  clanId: null,
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

const newlyLoggedInUser: Me = {
  id: 'acc-new-1',
  accountCode: 'ACC00099',
  phone: '0901000099',
  email: 'moi@giapha.vn',
  status: 'ACTIVE',
  profileId: null,
  clanId: null,
  roles: [],
};

describe('Role-based redesigned workspaces & clean Vietnamese UI', () => {
  it('điều hướng Kỹ thuật viên từ "/" hoặc "/onboarding" sang Trung tâm Vận hành (/tech) và không lộ mã UC', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/health')) return jsonResponse({ status: 'ok' });
      if (url.includes('/api/audit-logs')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    const { container } = renderAt('/onboarding', techUser);

    await screen.findByText('Trung tâm Vận hành Hệ thống', undefined, { timeout: 5000 });
    expect(screen.getAllByText('Tổng quan').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Nhật ký hệ thống').length).toBeGreaterThanOrEqual(1);
    // Tài khoản & Bảo mật nằm trong menu avatar
    fireEvent.click(container.querySelector('button[aria-haspopup="menu"]')!);
    expect(screen.getByRole('menuitem', { name: /Tài khoản & Bảo mật/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Đăng xuất/ })).toBeTruthy();
    expect(screen.queryByText('Xin gia nhập dòng họ')).toBeNull();
    expect(container.textContent).not.toMatch(/UC-\d+|BR-\d+|NFR-\d+|TECH_SUPPORT|TOTP/);
  });

  it('mở /tech khi cache ["health"] đang có dữ liệu trang chủ vẫn hiển thị đúng và không ghi lịch sử Lỗi giả', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/health')) return jsonResponse({ status: 'ok' });
      if (url.includes('/api/audit-logs')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    session.user = techUser;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // Giả lập cache từ HomePage.tsx:471 dùng chung key ['health'] với shape { status }
    queryClient.setQueryData(['health'], { status: 'ok' });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/tech']}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText('Hoạt động ổn định', undefined, { timeout: 5000 });
    expect(container.textContent).not.toContain('undefined');
    expect(container.textContent).not.toContain('Lỗi');
    expect(container.textContent).toMatch(/Phản hồi \d+ mili-giây/);
  });

  it('hiển thị màn hình chào mừng cho người dùng mới: mã tài khoản, 1 hành động chính, hướng dẫn nhận lời mời, không lộ mã UC', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    const { container } = renderAt('/', newlyLoggedInUser);

    await screen.findByText('Chào mừng bạn đến với Gia Phả Số', undefined, { timeout: 5000 });
    expect(screen.getAllByText('ACC00099').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Sao chép mã tài khoản')).toBeTruthy();
    // Hành động chính: gửi yêu cầu gia nhập; khởi tạo dòng họ là lựa chọn phụ; có hướng dẫn nhận lời mời
    expect(screen.getByRole('heading', { name: 'Gửi yêu cầu gia nhập dòng họ' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Khởi tạo dòng họ mới/ })).toBeTruthy();
    expect(screen.getByText('Nhận lời mời trực tiếp')).toBeTruthy();
    expect(container.textContent).not.toMatch(/UC-\d+|BR-\d+|NFR-\d+|TOTP|Mock Demo|Onboarding/);
  });
});
