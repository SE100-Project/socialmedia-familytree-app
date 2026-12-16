// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Me } from '../lib/me';

const session = vi.hoisted(() => ({ user: null as Me | null }));
const logout = vi.hoisted(() => vi.fn());

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({
    ...session,
    loading: false,
    loggingOut: false,
    refreshMe: vi.fn(),
    logout,
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  logout.mockReset();
  session.user = null;
});

function renderAt(path: string, user: Me) {
  session.user = user;
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const member: Me = {
  id: 'acc-2',
  accountCode: 'ACC00002',
  phone: '0901000002',
  status: 'ACTIVE',
  profileId: 'prof-2',
  clanId: 'clan-1',
  roles: [],
  displayName: 'Nguyễn Thảo Vy',
};

const clanHead: Me = {
  ...member,
  id: 'acc-1',
  accountCode: 'ACC00001',
  profileId: 'prof-1',
  displayName: 'Nguyễn Văn An',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

function openMenu(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  expect(trigger).toBeTruthy();
  fireEvent.click(trigger!);
  return screen.getByRole('menu');
}

describe('Header gọn + menu tài khoản', () => {
  it('thành viên thường: nav chính 4 mục, không có Duyệt/Nhật ký, Đăng xuất chỉ nằm trong menu', () => {
    const { container } = renderAt('/', member);
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.getAttribute('aria-label'));
    expect(labels).toEqual(['Bảng tin', 'Cây gia phả', 'Thành viên', 'Đề nghị']);
    expect(screen.queryByRole('button', { name: /Đăng xuất/ })).toBeNull();

    const menu = openMenu(container);
    expect(within(menu).getByText('Nguyễn Thảo Vy')).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: /Chi phái/ })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: /Nhật ký hệ thống/ })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: /Quản lý gia nhập/ })).toBeNull();

    fireEvent.click(within(menu).getByRole('menuitem', { name: /Đăng xuất/ }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('Trưởng họ: có Duyệt trên nav, menu có Quản lý gia nhập và Nhật ký hệ thống', () => {
    const { container } = renderAt('/', clanHead);
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(within(nav).getByRole('link', { name: 'Duyệt' })).toBeTruthy();

    const menu = openMenu(container);
    expect(within(menu).getByRole('menuitem', { name: /Quản lý gia nhập/ })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: /Nhật ký hệ thống/ })).toBeTruthy();
  });

  it('Esc đóng menu và trả focus về nút avatar', () => {
    const { container } = renderAt('/', member);
    const menu = openMenu(container);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-haspopup')).toBe('menu');
  });
});
