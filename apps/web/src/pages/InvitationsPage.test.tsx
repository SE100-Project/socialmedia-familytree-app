import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import type { Invitation } from '../lib/invitations';
import type { Me } from '../lib/me';
import { InvitationsPage } from './InvitationsPage';

const mockUser: Me = {
  id: 'acc-inv-1',
  accountCode: 'GP7K2M9X',
  phone: '0912345678',
  email: 'thaovy@example.com',
  status: 'ACTIVE',
  profileId: null,
  clanId: null,
  roles: [],
};

const refreshMeMock = vi.fn(async () => {});

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({
    user: mockUser,
    loading: false,
    loggingOut: false,
    refreshMe: refreshMeMock,
    logout: vi.fn(),
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderInvitations() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/onboarding/invitations']}>
          <Routes>
            <Route path="/onboarding/invitations" element={<InvitationsPage />} />
            <Route path="/" element={<div data-testid="home-screen">Trang chủ</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const sampleInvite: Invitation = {
  id: 'inv-1',
  senderId: 'acc-head-1',
  targetId: mockUser.id,
  targetProfileId: 'prof-10',
  status: 'PENDING',
  createdAt: '2026-12-24T13:15:00.000Z',
  proposedRole: null,
  sender: { accountCode: 'ACC00002' },
  targetProfile: {
    clanId: 'clan-1',
    branchId: 'branch-1',
    fullName: 'Nguyễn Thảo Vy',
    clan: { id: 'clan-1', name: 'Nguyễn Tộc Đặng Giang' },
    branch: { id: 'branch-1', name: 'Chi Trưởng' },
  },
};

describe('InvitationsPage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    refreshMeMock.mockClear();
    sessionStorage.clear();
  });

  it('nhận lời mời: gọi POST accept, xóa yêu cầu chờ trong sessionStorage, refreshMe và về trang chủ', async () => {
    sessionStorage.setItem(`onboarding:pendingJoin:${mockUser.id}`, '{"request":{}}');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/invitations/me')) {
        return jsonResponse({ items: [sampleInvite], nextCursor: null });
      }
      if (url.endsWith('/api/invitations/inv-1/accept') && init?.method === 'POST') {
        return jsonResponse({ message: 'Đã chấp nhận lời mời' });
      }
      return jsonResponse({});
    });

    renderInvitations();

    expect(await screen.findByText('Nguyễn Tộc Đặng Giang mời bạn tham gia')).toBeTruthy();
    expect(screen.getByText('Nguyễn Thảo Vy')).toBeTruthy();
    expect(screen.getByText('Chi Trưởng')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Đúng là tôi, nhận lời' }));

    await waitFor(() => {
      expect(screen.getByTestId('home-screen')).toBeTruthy();
    });
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) => String(u).endsWith('/api/invitations/inv-1/accept') && init?.method === 'POST',
      ),
    ).toBe(true);
    expect(sessionStorage.getItem(`onboarding:pendingJoin:${mockUser.id}`)).toBeNull();
    expect(refreshMeMock).toHaveBeenCalled();
  });

  it('từ chối lời mời: gọi POST decline và tải lại danh sách', async () => {
    let items: Invitation[] = [sampleInvite];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/invitations/me')) {
        return jsonResponse({ items, nextCursor: null });
      }
      if (url.endsWith('/api/invitations/inv-1/decline') && init?.method === 'POST') {
        items = [];
        return jsonResponse({ message: 'Đã từ chối lời mời' });
      }
      return jsonResponse({});
    });

    renderInvitations();

    expect(await screen.findByText('Nguyễn Thảo Vy')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Không phải tôi' }));

    expect(await screen.findByText('Chưa có lời mời nào')).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) =>
          String(u).endsWith('/api/invitations/inv-1/decline') && init?.method === 'POST',
      ),
    ).toBe(true);
  });

  it('danh sách trống hiện thông báo và dải mã tài khoản có nút Sao chép', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ items: [], nextCursor: null }),
    );

    renderInvitations();

    expect(await screen.findByText('Chưa có lời mời nào')).toBeTruthy();
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Lời mời');
    expect(headings[0].closest('header')?.contains(screen.getByRole('button', { name: 'Làm mới' }))).toBe(true);
    expect(screen.getByText('GP7K2M9X')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sao chép' })).toBeTruthy();
  });

  it('hồ sơ không còn tồn tại thì ghi rõ và khóa nút nhận lời', async () => {
    const orphanedInvite: Invitation = {
      ...sampleInvite,
      id: 'inv-orphan',
      targetProfileId: null,
      targetProfile: null,
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ items: [orphanedInvite], nextCursor: null }),
    );

    renderInvitations();

    expect(await screen.findByText('Hồ sơ không còn tồn tại')).toBeTruthy();
    const acceptBtn = screen.getByRole('button', {
      name: 'Đúng là tôi, nhận lời',
    }) as HTMLButtonElement;
    expect(acceptBtn.disabled).toBe(true);
  });

  it('hiện tên người gửi khi có senderName và không hiện mã; thiếu senderName thì hiện mã', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        items: [{ ...sampleInvite, senderName: 'Nguyễn Quốc Hưng' }],
        nextCursor: null,
      }),
    );

    renderInvitations();

    expect(await screen.findByText(/Người gửi: Nguyễn Quốc Hưng/)).toBeTruthy();
    expect(screen.queryByText(/ACC00002/)).toBeNull();
    cleanup();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ items: [sampleInvite], nextCursor: null }),
    );

    renderInvitations();

    expect(await screen.findByText(/Người gửi: ACC00002/)).toBeTruthy();
  });
});
