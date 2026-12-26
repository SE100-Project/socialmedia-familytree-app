// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ProfileCorrectionForm } from '../components/support/ProfileCorrectionForm';
import { ToastProvider } from '../components/ui';
import type { Me } from '../lib/me';
import { SupportTicketsPage } from './SupportTicketsPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});

const pureTech: Me = {
  id: 'acc-tech',
  profileId: null,
  clanId: null,
  displayName: 'Kỹ thuật viên',
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

const onboardingUser: Me = {
  id: 'acc-new',
  profileId: null,
  clanId: null,
  displayName: 'Người mới',
  roles: [],
};

const memberUser: Me = {
  id: 'acc-mem',
  profileId: 'prof-mem',
  clanId: 'clan-1',
  displayName: 'Nguyễn Văn B',
  roles: [],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderSupport(user: Me, initialEntry = '/support', useFullApp = false) {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          {useFullApp ? <App /> : <SupportTicketsPage />}
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('SupportTicketsPage (UC-39)', () => {
  it('KTV thuần vào /support qua App không bị MemberGuard chặn, không thấy nút gửi phiếu và tiếp quản phiếu bỏ dở + sửa hồ sơ Đã mất kèm expectedUpdatedAt', async () => {
    const profileUpdatedAt = '2026-12-01T08:00:00.000Z';
    let correctionPayload: Record<string, unknown> | null = null;
    let attemptCorrection = 0;

    const abandonedTicket = {
      id: 't-1',
      category: 'PROFILE_DATA',
      title: 'Sửa ngày mất cụ tổ',
      description: 'Bia mộ ghi ngày 16/08',
      reason: 'Hồ sơ Đã mất',
      status: 'IN_PROGRESS',
      requesterName: 'Nguyễn Văn B',
      targetProfileId: 'prof-dead-1',
      targetProfileName: 'Cụ Nguyễn Tổ',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      entries: [],
      availableActions: ['accept'],
      correctableProfile: null,
    };

    const ownedTicket = {
      ...abandonedTicket,
      availableActions: ['profile-correction', 'resolve', 'needs-further', 'reject'],
      correctableProfile: {
        id: 'prof-dead-1',
        status: 'DECEASED',
        fullName: 'Cụ Nguyễn Tổ',
        birthDate: '1910-01-01',
        deathDate: '1985-08-15',
        deathCalendar: 'LUNAR',
        updatedAt: profileUpdatedAt,
      },
    };
    let takenOver = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/notifications')) return jsonResponse({ items: [], count: 0, nextCursor: null });
      if (url.includes('/support-tickets/t-1/accept') && method === 'POST') {
        takenOver = true;
        return jsonResponse(ownedTicket);
      }
      if (url.includes('/support-tickets/t-1/profile-correction') && method === 'POST') {
        attemptCorrection += 1;
        correctionPayload = JSON.parse(String(init?.body ?? '{}'));
        if (attemptCorrection === 1) {
          return jsonResponse({ message: 'Hồ sơ vừa được cập nhật' }, 409);
        }
        return jsonResponse(ownedTicket);
      }
      if (url.includes('/support-tickets/t-1')) {
        return jsonResponse(takenOver ? ownedTicket : abandonedTicket);
      }
      if (url.includes('/support-tickets?')) {
        return jsonResponse({ items: [takenOver ? ownedTicket : abandonedTicket], nextCursor: null });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSupport(pureTech, '/support?scope=technical', true);

    expect(await screen.findByText('Sửa ngày mất cụ tổ')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gửi phiếu hỗ trợ' })).toBeNull();
    expect(screen.getByText('Cần tiếp quản')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp quản xử lý' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Tiếp quản xử lý' }));

    // Sau khi tiếp quản -> thấy nút Sửa hồ sơ Đã mất
    const corrBtn = await within(dialog).findByRole('button', { name: 'Sửa hồ sơ Đã mất' });
    fireEvent.click(corrBtn);

    fireEvent.change(within(dialog).getByLabelText('Ngày mất'), {
      target: { value: '1985-08-16' },
    });
    expect(await within(dialog).findByText('Đối chiếu Trước / Sau')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/Căn cứ chỉnh sửa/), {
      target: { value: 'Theo bia mộ dòng họ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu chỉnh sửa hồ sơ' }));

    await waitFor(() => expect(correctionPayload).not.toBeNull());
    expect(correctionPayload).toEqual({
      deathDate: '1985-08-16',
      note: 'Theo bia mộ dòng họ',
      expectedUpdatedAt: profileUpdatedAt,
    });
    expect(await within(dialog).findByRole('button', { name: 'Tải lại phiếu' })).toBeTruthy();
  });

  it('Tài khoản Onboarding không gọi API và thấy thông báo chưa có quyền gửi phiếu', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderSupport(onboardingUser, '/support');
    expect(await screen.findByText('Chưa có quyền gửi phiếu hỗ trợ')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Thành viên bổ sung thông tin cho phiếu NEEDS_FURTHER và không tự xác nhận phiếu', async () => {
    const needsFurtherTicket = {
      id: 't-2',
      category: 'SYSTEM_ERROR',
      title: 'Lỗi không mở được hồ sơ',
      description: 'Mở chi tiết bị báo lỗi',
      reason: 'Cần hỗ trợ',
      status: 'NEEDS_FURTHER',
      requesterName: 'Nguyễn Văn B',
      targetProfileId: null,
      targetProfileName: null,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      entries: [],
      availableActions: ['supplement'],
      correctableProfile: null,
    };
    let supplementedNote: string | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/support-tickets/t-2/supplement') && method === 'POST') {
        supplementedNote = JSON.parse(String(init?.body ?? '{}')).note;
        return jsonResponse(needsFurtherTicket);
      }
      if (url.includes('/support-tickets/t-2')) return jsonResponse(needsFurtherTicket);
      if (url.includes('/support-tickets?')) {
        return jsonResponse({ items: [needsFurtherTicket], nextCursor: null });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSupport(memberUser, '/support');
    fireEvent.click(await screen.findByRole('button', { name: 'Xem & xử lý' }));
    const dialog = await screen.findByRole('dialog');
    const supplementBtn = await within(dialog).findByRole('button', { name: 'Bổ sung thông tin' });
    expect(within(dialog).queryByRole('button', { name: 'Xác nhận nhu cầu' })).toBeNull();

    fireEvent.click(supplementBtn);
    fireEvent.change(within(dialog).getByLabelText(/Nội dung bổ sung/), {
      target: { value: 'Tôi mở trên Chrome lúc 10h sáng' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi bổ sung' }));
    await waitFor(() => expect(supplementedNote).toBe('Tôi mở trên Chrome lúc 10h sáng'));
  });

  it('Hàng đợi kỹ thuật không hiển thị bộ lọc trạng thái Chờ xác nhận hoặc Đã hủy', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse({ items: [], nextCursor: null }),
    );
    renderSupport(pureTech, '/support?scope=technical');
    const select = (await screen.findByLabelText('Trạng thái')) as HTMLSelectElement;
    const values = Array.from(select.options).map((opt) => opt.value);
    expect(values).not.toContain('PENDING');
    expect(values).not.toContain('CANCELLED');
    expect(values).toContain('CONFIRMED');
    expect(values).toContain('IN_PROGRESS');
    expect(values).toContain('NEEDS_FURTHER');
    expect(values).toContain('RESOLVED');
    expect(values).toContain('REJECTED');
  });

  it('ProfileCorrectionForm chốt snapshot expectedUpdatedAt khi prop profile đổi do refetch nền', async () => {
    const initialUpdatedAt = '2026-12-01T08:00:00.000Z';
    const newerUpdatedAt = '2026-12-05T10:30:00.000Z';
    let sentPayload: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/support-tickets/t-snap/profile-correction') && init?.method === 'POST') {
        sentPayload = JSON.parse(String(init.body ?? '{}'));
        return jsonResponse({
          id: 't-snap',
          category: 'PROFILE_DATA',
          title: 'Sửa ngày mất',
          description: 'desc',
          reason: 'reason',
          status: 'IN_PROGRESS',
          requesterName: 'Nguyễn Văn B',
          targetProfileId: 'prof-dead-1',
          targetProfileName: 'Cụ Nguyễn Tổ',
          createdAt: initialUpdatedAt,
          updatedAt: newerUpdatedAt,
          entries: [],
          availableActions: [],
          correctableProfile: null,
        });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const baseProfile = {
      id: 'prof-dead-1',
      status: 'DECEASED' as const,
      fullName: 'Cụ Nguyễn Tổ',
      birthDate: '1910-01-01',
      deathDate: '1985-08-15',
      deathCalendar: 'LUNAR' as const,
      updatedAt: initialUpdatedAt,
    };

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <ProfileCorrectionForm
            ticketId="t-snap"
            profile={baseProfile}
            onSuccess={vi.fn()}
            onConflict={vi.fn()}
            onCancel={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    rerender(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <ProfileCorrectionForm
            ticketId="t-snap"
            profile={{ ...baseProfile, updatedAt: newerUpdatedAt, fullName: 'Cụ Nguyễn Tổ (mới)' }}
            onSuccess={vi.fn()}
            onConflict={vi.fn()}
            onCancel={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(/Hồ sơ vừa có cập nhật mới trong lúc bạn đang chỉnh sửa/),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Ngày mất'), { target: { value: '1985-08-16' } });
    fireEvent.change(screen.getByLabelText(/Căn cứ chỉnh sửa/), {
      target: { value: 'Theo bia mộ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu chỉnh sửa hồ sơ' }));

    await waitFor(() => expect(sentPayload).not.toBeNull());
    expect(sentPayload).toEqual({
      deathDate: '1985-08-16',
      note: 'Theo bia mộ',
      expectedUpdatedAt: initialUpdatedAt,
    });
  });
});
