import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ToastProvider } from '../components/ui';
import { setLanguage } from '../lib/i18n';
import type { Me } from '../lib/me';
import { NotificationsPage } from './NotificationsPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));
const refreshMe = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({
    ...session,
    loading: false,
    loggingOut: false,
    refreshMe,
    logout: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  setLanguage('vi');
  vi.useRealTimers();
  vi.restoreAllMocks();
  refreshMe.mockReset();
  session.user = null;
});

const member: Me = {
  id: 'acc-2',
  accountCode: 'ACC00002',
  profileId: 'prof-2',
  clanId: 'clan-1',
  displayName: 'Nguyễn Thảo Vy',
  roles: [],
};

const onboardingUser: Me = {
  id: 'acc-new',
  accountCode: 'ACC00099',
  profileId: null,
  clanId: null,
  displayName: 'Người dùng mới',
  roles: [],
};

const techUser: Me = {
  id: 'acc-tech',
  accountCode: 'ACC00004',
  profileId: null,
  clanId: null,
  displayName: 'Kỹ thuật viên',
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

function renderPage(user: Me = member) {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/notifications']}>
          <NotificationsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('NotificationsPage', () => {
  it('lọc Tất cả / Chưa đọc, phân trang Xem thêm và đồng bộ đọc từng mục / đọc tất cả', async () => {
    let unread = 2;
    const allRows = [
      {
        id: 'n-1',
        type: 'PROFILE_REQUEST_APPROVED',
        content: 'Đề nghị chỉnh sửa hồ sơ đã được duyệt.',
        refType: 'PROFILE_UPDATE_REQUEST',
        refId: '11111111',
        read: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'n-2',
        type: 'EVENT_REMINDER',
        content: 'Sự kiện Giỗ tổ sắp diễn ra.',
        refType: 'EVENT',
        refId: '22222222',
        read: false,
        createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
      {
        id: 'n-3',
        type: 'POST_COMMENTED',
        content: 'Có bình luận mới trên bài viết của bạn.',
        refType: 'POST',
        refId: '33333333',
        read: true,
        createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname.endsWith('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: unread }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/notifications/read-all') && method === 'POST') {
        const updated = unread;
        unread = 0;
        allRows.forEach((r) => {
          r.read = true;
        });
        return new Response(JSON.stringify({ updated }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const matchRead = url.pathname.match(/\/notifications\/([^/]+)\/read$/);
      if (matchRead && method === 'PATCH') {
        const row = allRows.find((r) => r.id === matchRead[1]);
        if (row && !row.read) {
          row.read = true;
          unread = Math.max(0, unread - 1);
        }
        return new Response(JSON.stringify(row), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/notifications')) {
        const unreadOnly = url.searchParams.get('unread') === 'true';
        const cursor = url.searchParams.get('cursor');
        const filtered = unreadOnly ? allRows.filter((r) => !r.read) : allRows;
        if (!unreadOnly && !cursor) {
          return new Response(
            JSON.stringify({ items: filtered.slice(0, 2), nextCursor: 'n-2' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (!unreadOnly && cursor === 'n-2') {
          return new Response(JSON.stringify({ items: filtered.slice(2), nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ items: filtered, nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPage();

    expect(await screen.findByText(/Đề nghị chỉnh sửa hồ sơ đã được duyệt/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Hôm nay' })).toBeTruthy();
    expect(screen.queryByText(/bình luận mới/)).toBeNull();

    // Tải trang kế tiếp
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm thông báo' }));
    expect(await screen.findByText(/bình luận mới/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Trước đó' })).toBeTruthy();

    // Đánh dấu đã đọc 1 mục
    const markReadButtons = screen.getAllByRole('button', { name: 'Đánh dấu đã đọc' });
    fireEvent.click(markReadButtons[0]);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Chưa đọc 1' })).toBeTruthy();
    });

    // Chuyển sang tab Chưa đọc
    fireEvent.click(screen.getByRole('tab', { name: /Chưa đọc/ }));
    expect(await screen.findByText(/Sự kiện Giỗ tổ/)).toBeTruthy();
    expect(screen.queryByText(/bình luận mới/)).toBeNull();

    // Đánh dấu tất cả đã đọc -> hiện nút hành động "Xem tất cả thông báo"
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu tất cả đã đọc' }));
    expect(await screen.findByText('Bạn đã đọc hết mọi thông báo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả thông báo' }));
    expect(await screen.findByText(/bình luận mới/)).toBeTruthy();
  });

  it('hiển thị trạng thái lỗi và nút Thử lại khi API lỗi', async () => {
    let shouldFail = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (shouldFail) {
        return new Response(JSON.stringify({ message: 'Lỗi máy chủ' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderPage();
    expect(await screen.findByText('Không thể tải thông báo')).toBeTruthy();

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Chưa có thông báo nào')).toBeTruthy();
  });

  it('cho phép tài khoản Onboarding và Kỹ thuật viên truy cập route /notifications', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    for (const user of [onboardingUser, techUser]) {
      session.user = user;
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/notifications']}>
            <App />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(
        await screen.findByRole('heading', { name: 'Thông báo' }, { timeout: 5000 }),
      ).toBeTruthy();
      cleanup();
    }
  });

  it('tự động tải trang kế tiếp ở tab Chưa đọc khi đã đọc hết trang đầu mà vẫn còn hasNextPage', async () => {
    let unread = 2;
    const page1Item = {
      id: 'u-1',
      type: 'EVENT_REMINDER',
      content: 'Thông báo chưa đọc trang 1',
      refType: 'EVENT',
      refId: 'e-1',
      read: false,
      createdAt: new Date().toISOString(),
    };
    const page2Item = {
      id: 'u-2',
      type: 'EVENT_REMINDER',
      content: 'Thông báo chưa đọc trang 2',
      refType: 'EVENT',
      refId: 'e-2',
      read: false,
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://test.local');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname.endsWith('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: unread }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/notifications/u-1/read') && method === 'PATCH') {
        page1Item.read = true;
        unread = 1;
        return new Response(JSON.stringify(page1Item), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname.endsWith('/notifications')) {
        const unreadOnly = url.searchParams.get('unread') === 'true';
        const cursor = url.searchParams.get('cursor');
        if (unreadOnly && !cursor) {
          return new Response(JSON.stringify({ items: [page1Item], nextCursor: 'u-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (unreadOnly && cursor === 'u-1') {
          return new Response(JSON.stringify({ items: [page2Item], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ items: [page1Item, page2Item], nextCursor: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPage();
    await screen.findByText('Thông báo chưa đọc trang 1');

    fireEvent.click(screen.getByRole('tab', { name: /Chưa đọc/ }));
    expect(await screen.findByText('Thông báo chưa đọc trang 1')).toBeTruthy();

    // Đọc hết trang 1 -> tự động nạp trang 2, không báo "Bạn đã đọc hết mọi thông báo"
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByText('Thông báo chưa đọc trang 2')).toBeTruthy();
    expect(screen.queryByText('Bạn đã đọc hết mọi thông báo')).toBeNull();
  });

  it('đổi sang English thì tiêu đề, nhóm và thời gian đổi theo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-10T05:00:00Z'));
    setLanguage('en');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'en-1',
              type: 'EVENT_REMINDER',
              content: 'Upcoming anniversary',
              refType: 'EVENT',
              refId: 'e-1',
              read: false,
              createdAt: new Date(Date.now() - 10_000).toISOString(),
            },
            {
              id: 'en-2',
              type: 'POST_COMMENTED',
              content: 'Older comment',
              refType: 'POST',
              refId: 'p-1',
              read: true,
              createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
            },
          ],
          nextCursor: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    renderPage();

    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Earlier' })).toBeTruthy();
    expect(screen.getByText('Just now')).toBeTruthy();
  });
});
