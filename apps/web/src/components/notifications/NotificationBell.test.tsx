import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../ui';
import type { Me } from '../../lib/me';
import { NotificationBell } from './NotificationBell';

const session = vi.hoisted(() => ({ user: null as Me | null }));
const refreshMe = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/me')>()),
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
  vi.restoreAllMocks();
  refreshMe.mockReset();
  session.user = null;
});

const clanHead: Me = {
  id: 'acc-1',
  accountCode: 'ACC00001',
  profileId: 'prof-1',
  clanId: 'clan-1',
  displayName: 'Nguyễn Văn An',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

function renderBell(user: Me = clanHead) {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<NotificationBell />} />
            <Route
              path="/join-requests"
              element={
                <div>
                  <NotificationBell />
                  <div>Trang duyệt gia nhập</div>
                </div>
              }
            />
            <Route path="/notifications" element={<div>Trang thông báo đầy đủ</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('NotificationBell', () => {
  it('ẩn badge khi không có thông báo chưa đọc và dùng aria-haspopup="dialog"', async () => {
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

    const { container } = renderBell();
    const button = await screen.findByRole('button', { name: 'Thông báo' });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(container.querySelector('.notif-badge')).toBeNull();
  });

  it('hiển thị badge 99+ khi số chưa đọc lớn hơn 99', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ count: 125 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    renderBell();
    await waitFor(() => {
      expect(screen.getByText('99+')).toBeTruthy();
    });
  });

  it('mở popover, đóng bằng Escape trả focus, đánh dấu đã đọc và điều hướng đúng', async () => {
    let unread = 2;
    const items = [
      {
        id: 'n-1',
        type: 'JOIN_REQUEST_CREATED',
        content: 'Có yêu cầu gia nhập mới đang chờ duyệt.',
        refType: 'JOIN_REQUEST',
        refId: 'a1b2c3d4',
        read: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'n-2',
        type: 'EVENT_REMINDER',
        content: 'Sự kiện Giỗ tổ sắp diễn ra.',
        refType: 'EVENT',
        refId: 'evt-1',
        read: false,
        createdAt: new Date().toISOString(),
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: unread }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications/read-all') && method === 'POST') {
        const updated = unread;
        unread = 0;
        items.forEach((it) => {
          it.read = true;
        });
        return new Response(JSON.stringify({ updated }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications/n-1/read') && method === 'PATCH') {
        unread = Math.max(0, unread - 1);
        items[0].read = true;
        return new Response(JSON.stringify(items[0]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications')) {
        return new Response(JSON.stringify({ items, nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderBell();
    const trigger = await screen.findByRole('button', { name: 'Thông báo (2 chưa đọc)' });
    expect(screen.getByRole('status').textContent).toBe('Bạn có 2 thông báo chưa đọc');
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog', { name: 'Thông báo gần đây' });
    expect(dialog.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(dialog);
    expect(await screen.findByText(/Có yêu cầu gia nhập mới đang chờ duyệt/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tất cả' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Chưa đọc 2' }).getAttribute('aria-pressed')).toBe(
      'false',
    );

    // Đóng bằng Escape và kiểm tra trả focus về nút chuông
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Thông báo gần đây' })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Mở lại và bấm mục chưa đọc để đánh dấu + điều hướng
    fireEvent.click(trigger);
    const joinItem = await screen.findByText(/Có yêu cầu gia nhập mới đang chờ duyệt/);
    fireEvent.click(joinItem);

    await waitFor(() => {
      expect(screen.getByText('Trang duyệt gia nhập')).toBeTruthy();
      expect(screen.queryByRole('dialog', { name: 'Thông báo gần đây' })).toBeNull();
      expect(
        screen
          .getByRole('button', { name: 'Thông báo (1 chưa đọc)' })
          .getAttribute('aria-expanded'),
      ).toBe('false');
    });
    expect(screen.getByText('1')).toBeTruthy();

    // Mở lại và bấm "Đánh dấu đã đọc hết"
    fireEvent.click(screen.getByRole('button', { name: 'Thông báo (1 chưa đọc)' }));
    const reopenedDialog = await screen.findByRole('dialog', { name: 'Thông báo gần đây' });
    fireEvent.click(
      within(reopenedDialog).getByRole('button', { name: 'Đánh dấu đã đọc hết' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Thông báo' })).toBeTruthy();
      expect(screen.getByText('Không có thông báo chưa đọc').getAttribute('role')).toBe('status');
    });
  });

  it('khi 8 thông báo mới nhất đều đã đọc nhưng còn 1 mục cũ chưa đọc: lọc Chưa đọc gọi API unread=true và vẫn hiện nút Đánh dấu đã đọc hết', async () => {
    let unread = 1;
    let unreadApiCalled = false;
    const recentReadItems = Array.from({ length: 8 }, (_, idx) => ({
      id: `read-${idx + 1}`,
      type: 'EVENT_REMINDER',
      content: `Thông báo đã đọc #${idx + 1}`,
      refType: 'EVENT',
      refId: `evt-${idx + 1}`,
      read: true,
      createdAt: new Date(Date.now() - (idx + 1) * 60_000).toISOString(),
    }));
    const olderUnreadItem = {
      id: 'old-unread-1',
      type: 'JOIN_REQUEST_CREATED',
      content: 'Thông báo cũ chưa đọc ngoài 8 mục gần nhất.',
      refType: 'JOIN_REQUEST',
      refId: 'req-old-1',
      read: false,
      createdAt: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/notifications/unread-count')) {
        return new Response(JSON.stringify({ count: unread }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications/read-all') && method === 'POST') {
        const updated = unread;
        unread = 0;
        olderUnreadItem.read = true;
        return new Response(JSON.stringify({ updated }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/notifications')) {
        if (url.includes('unread=true')) {
          unreadApiCalled = true;
          return new Response(
            JSON.stringify({
              items: olderUnreadItem.read ? [] : [olderUnreadItem],
              nextCursor: null,
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }
        return new Response(JSON.stringify({ items: recentReadItems, nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderBell();
    const trigger = await screen.findByRole('button', { name: 'Thông báo (1 chưa đọc)' });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog', { name: 'Thông báo gần đây' });
    expect(await within(dialog).findByText('Thông báo đã đọc #1')).toBeTruthy();
    expect(within(dialog).queryByRole('heading', { name: 'Mới' })).toBeNull();
    expect(within(dialog).getByRole('heading', { name: 'Trước đó' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Đánh dấu đã đọc hết' })).toBeTruthy();
    expect(unreadApiCalled).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Chưa đọc 1' }));

    expect(
      await within(dialog).findByText('Thông báo cũ chưa đọc ngoài 8 mục gần nhất.'),
    ).toBeTruthy();
    expect(unreadApiCalled).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Đánh dấu đã đọc hết' })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Đánh dấu đã đọc hết' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Thông báo' })).toBeTruthy();
      expect(within(dialog).getByText('Không có thông báo chưa đọc')).toBeTruthy();
    });
  });
});
