import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { setLanguage } from '../lib/i18n';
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
  localStorage.clear();
  setLanguage('vi');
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

const branchHead: Me = {
  ...member,
  id: 'acc-3',
  accountCode: 'ACC00003',
  profileId: 'prof-3',
  displayName: 'Nguyễn Quốc Hưng',
  roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'branch-1' }],
};

const clanHead: Me = {
  ...member,
  id: 'acc-1',
  accountCode: 'ACC00001',
  profileId: 'prof-1',
  displayName: 'Nguyễn Văn An',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

function openAccountMenu() {
  const trigger = screen.getByRole('button', { name: 'Mở menu tài khoản' });
  fireEvent.click(trigger);
  return screen.getByRole('menu', { name: 'Tài khoản' });
}

describe('Khung điều hướng Men lam', () => {
  it('thành viên thường: 4 tab chính, không có mục quản lý, Đăng xuất chỉ nằm trong menu tài khoản và trang Thêm', async () => {
    renderAt('/', member);
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent?.trim());
    expect(labels).toEqual(['Bảng tin', 'Cây gia phả', 'Lịch họ', 'Quỹ họ']);

    const sideNav = screen.getByRole('navigation', { name: 'Menu cá nhân và quản lý' });
    expect(within(sideNav).getByRole('link', { name: 'Thành viên' })).toBeTruthy();
    expect(within(sideNav).getByRole('link', { name: 'Chi phái' })).toBeTruthy();
    expect(within(sideNav).queryByRole('link', { name: 'Mời gia nhập' })).toBeNull();
    expect(within(sideNav).queryByRole('link', { name: 'Nhật ký' })).toBeNull();

    expect(screen.queryByRole('button', { name: /Đăng xuất/ })).toBeNull();

    const menu = openAccountMenu();
    expect(within(menu).getByText('Nguyễn Thảo Vy')).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: 'Tài khoản và bảo mật' })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: /Nhật ký/ })).toBeNull();

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Đăng xuất' }));
    expect(logout).toHaveBeenCalledTimes(1);

    cleanup();
    renderAt('/menu', member);
    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeTruthy();
  });

  it('Trưởng họ thấy Bàn việc, Mời gia nhập, Chi và Trưởng chi và Nhật ký', () => {
    renderAt('/', clanHead);
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(within(nav).getByRole('link', { name: 'Bàn việc' })).toBeTruthy();

    const sideNav = screen.getByRole('navigation', { name: 'Menu cá nhân và quản lý' });
    expect(within(sideNav).getByRole('link', { name: 'Chi và Trưởng chi' })).toBeTruthy();
    expect(within(sideNav).getByRole('link', { name: 'Mời gia nhập' })).toBeTruthy();
    expect(within(sideNav).getByRole('link', { name: 'Nhật ký' })).toBeTruthy();
  });

  it('Trưởng chi thấy Bàn việc, Mời gia nhập, Nhật ký nhưng không thấy Chi và Trưởng chi', () => {
    renderAt('/', branchHead);
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(within(nav).getByRole('link', { name: 'Bàn việc' })).toBeTruthy();

    const sideNav = screen.getByRole('navigation', { name: 'Menu cá nhân và quản lý' });
    expect(within(sideNav).getByRole('link', { name: 'Mời gia nhập' })).toBeTruthy();
    expect(within(sideNav).getByRole('link', { name: 'Nhật ký' })).toBeTruthy();
    expect(within(sideNav).queryByRole('link', { name: 'Chi và Trưởng chi' })).toBeNull();
  });

  it('Esc đóng menu tài khoản và trả focus về nút mở menu', () => {
    renderAt('/', member);
    const trigger = screen.getByRole('button', { name: 'Mở menu tài khoản' });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: 'Tài khoản' });

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('đổi sang English làm các tab trên thanh trên đổi chữ thật và không đóng menu', () => {
    renderAt('/', member);
    const menu = openAccountMenu();
    const enRadio = within(menu).getByRole('menuitemradio', { name: 'English' });
    fireEvent.click(enRadio);

    expect(screen.getByRole('menu', { name: 'Account' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent?.trim());
    expect(labels).toEqual(['Feed', 'Family tree', 'Family calendar', 'Fund']);
  });

  it('menu Tạo hiển thị đúng mục theo vai trò', () => {
    renderAt('/', member);
    fireEvent.click(screen.getByRole('button', { name: 'Tạo' }));
    const memberCreate = screen.getByRole('menu', { name: 'Tạo' });
    expect(
      within(memberCreate)
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual(['Viết bài', 'Đề nghị thêm người', 'Đề nghị sửa cây', 'Khai báo đóng góp']);

    cleanup();
    renderAt('/', clanHead);
    fireEvent.click(screen.getByRole('button', { name: 'Tạo' }));
    const headCreate = screen.getByRole('menu', { name: 'Tạo' });
    expect(
      within(headCreate)
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual([
      'Viết bài',
      'Đề nghị thêm người',
      'Tạo sự kiện',
      'Lập phiếu chi',
      'Mở đợt vận động',
      'Tạo chi mới',
    ]);
  });

  it('Menu tất cả lọc được mục không phân biệt dấu tiếng Việt', () => {
    renderAt('/', member);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    const searchInput = within(dialog).getByRole('searchbox', { name: 'Tìm trong menu' });

    fireEvent.change(searchInput, { target: { value: 'de nghi' } });
    expect(within(dialog).getByRole('link', { name: 'Đề nghị của tôi' })).toBeTruthy();
    expect(within(dialog).queryByRole('link', { name: 'Cây gia phả' })).toBeNull();

    fireEvent.change(searchInput, { target: { value: 'khong ton tai' } });
    expect(within(dialog).getByText('Không tìm thấy')).toBeTruthy();
  });
});
