// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { genealogyApi, type MemberProfile } from '../../lib/genealogy-api';
import { type Me } from '../../lib/me';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../lib/update-requests-api';
import { ProfilesPage } from './ProfilesPage';
import { UpdateRequestsPage } from './UpdateRequestsPage';

const session = vi.hoisted(() => ({
  user: null as Me | null,
}));

vi.mock('../../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({
    user: session.user,
    loading: false,
    loggingOut: false,
    refreshMe: vi.fn(),
    logout: vi.fn(),
  }),
}));

const CLAN_ID = '11111111-1111-1111-1111-111111111111';
const BRANCH_ID = '22222222-2222-2222-2222-222222222222';
const PROFILE_A: MemberProfile = {
  id: '33333333-3333-3333-3333-333333333333',
  clanId: CLAN_ID,
  branchId: BRANCH_ID,
  accountId: null,
  fullName: 'Nguyễn Văn An',
  gender: 'MALE',
  birthDate: '1980-05-10T00:00:00.000Z',
  deathDate: null,
  deathCalendar: null,
  status: 'ALIVE',
  generation: 3,
  bio: 'Tiểu sử cũ',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

function makeUser(overrides: Partial<Me> = {}): Me {
  return {
    id: 'acc-reviewer',
    accountCode: 'ACC00001',
    displayName: 'Trưởng họ',
    phone: '0901000001',
    email: null,
    status: 'ACTIVE',
    profileId: 'prof-reviewer',
    clanId: CLAN_ID,
    roles: [{ type: 'CLAN_HEAD', clanId: CLAN_ID, branchId: null }],
    ...overrides,
  };
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});

describe('F1-11: Luồng gửi và duyệt cập nhật phả hệ, ghi nhận qua đời', () => {
  it('ProfilesPage gửi đề nghị sửa hồ sơ và ghi nhận qua đời qua luồng duyệt thay vì ghi trực tiếp', async () => {
    session.user = makeUser({ id: 'acc-member', roles: [] });
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [
        {
          id: BRANCH_ID,
          clanId: CLAN_ID,
          name: 'Chi Trưởng',
          memberCount: 1,
          branchHead: null,
        },
      ],
      nextCursor: null,
    });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    const directUpdateSpy = vi.spyOn(genealogyApi, 'updateProfile');
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest').mockResolvedValue({
      data: {} as ProfileUpdateRequestView,
      message: 'Đã gửi',
    });
    const deathReqSpy = vi.spyOn(updateRequestsApi, 'createDeathRecordRequest').mockResolvedValue({
      data: {} as ProfileUpdateRequestView,
      message: 'Đã gửi ghi nhận qua đời',
    });

    renderWithProviders(<ProfilesPage />);
    await screen.findByText('Nguyễn Văn An');

    // 1. Đề nghị sửa hồ sơ
    fireEvent.click(screen.getByRole('button', { name: /Đề nghị sửa hồ sơ Nguyễn Văn An/i }));
    fireEvent.change(document.getElementById('profile-full-name')!, {
      target: { value: 'Nguyễn Văn An (Mới)' },
    });
    fireEvent.change(document.getElementById('profile-proposal-reason')!, {
      target: { value: 'Đối chiếu theo gia phả giấy Chi Trưởng' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị duyệt' }));

    await waitFor(() => expect(createReqSpy).toHaveBeenCalledTimes(1));
    expect(directUpdateSpy).not.toHaveBeenCalled();
    expect(createReqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'EDIT_PROFILE',
        subjectId: PROFILE_A.id,
        reason: 'Đối chiếu theo gia phả giấy Chi Trưởng',
        proposed: expect.objectContaining({
          fullName: 'Nguyễn Văn An (Mới)',
          expectedUpdatedAt: PROFILE_A.updatedAt,
        }),
      }),
    );

    // 2. Ghi nhận qua đời qua luồng duyệt
    fireEvent.click(screen.getByRole('button', { name: /Ghi nhận qua đời/i }));
    fireEvent.change(document.getElementById('profile-mark-death-date')!, {
      target: { value: '2026-02-15' },
    });
    fireEvent.change(document.getElementById('profile-mark-death-reason')!, {
      target: { value: 'Gia đình báo tin buồn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị duyệt' }));

    await waitFor(() => expect(deathReqSpy).toHaveBeenCalledTimes(1));
    expect(deathReqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: PROFILE_A.id,
        deathDate: '2026-02-15',
        expectedUpdatedAt: PROFILE_A.updatedAt,
        reason: 'Gia đình báo tin buồn',
      }),
    );
  });

  it('UpdateRequestsPage chặn người tạo tự duyệt đề nghị của chính mình', async () => {
    session.user = makeUser({ id: 'acc-self' });
    const selfReq: ProfileUpdateRequestView = {
      id: 'req-self-1',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-self',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn Bình', expectedUpdatedAt: PROFILE_A.updatedAt },
      reason: 'Sửa tên theo giấy khai sinh',
      status: 'PENDING',
      createdAt: '2026-03-01T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [selfReq],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(selfReq);

    renderWithProviders(<UpdateRequestsPage />);
    const itemBtn = await screen.findByText('Sửa thông tin hồ sơ');
    fireEvent.click(itemBtn);

    await screen.findByText(/không thể tự phê duyệt hoặc từ chối/i);
    expect(screen.queryByRole('button', { name: /Phê duyệt & Áp dụng/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Từ chối đề nghị/i })).toBeNull();
  });

  it('đề nghị cấp toàn họ của Trưởng họ ghi rõ Trưởng chi duyệt và báo khi chưa có người duyệt', async () => {
    session.user = makeUser();
    const request: ProfileUpdateRequestView = {
      id: 'req-clan-level',
      clanId: CLAN_ID,
      branchId: null,
      requesterId: 'acc-reviewer',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn Ân' },
      reason: 'Theo gia phả giấy',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
      routing: {
        clanId: CLAN_ID,
        branchId: null,
        routedToRole: 'BRANCH_HEAD',
        escalated: true,
        escalationReason: null,
        noReviewer: true,
      },
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [request],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(request);
    renderWithProviders(<UpdateRequestsPage />);

    fireEvent.click(await screen.findByRole('tab', { name: /Đề nghị của tôi/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Theo gia phả giấy/ }));
    expect(await screen.findByText('Toàn họ (một Trưởng chi duyệt)')).toBeTruthy();
    expect(screen.getByText(/Hãy bổ nhiệm một Trưởng chi/)).toBeTruthy();
  });

  it('Trưởng chi duyệt thay đề nghị thuộc chi khác không thấy nút Chuyển cấp lên Trưởng họ', async () => {
    const otherBranchId = '550e8400-e29b-41d4-a716-446655440999';
    session.user = makeUser({
      id: 'acc-branch-head',
      roles: [{ type: 'BRANCH_HEAD', clanId: CLAN_ID, branchId: BRANCH_ID }],
    });
    const proxyReq: ProfileUpdateRequestView = {
      id: 'req-proxy-other-branch',
      clanId: CLAN_ID,
      branchId: otherBranchId,
      requesterId: 'acc-clan-head',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn Bình' },
      reason: 'Trưởng họ đề nghị sửa hồ sơ chi khác chưa có Trưởng chi',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
      routing: {
        clanId: CLAN_ID,
        branchId: otherBranchId,
        routedToRole: 'BRANCH_HEAD',
        escalated: true,
        escalationReason: null,
      },
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [
        { id: BRANCH_ID, clanId: CLAN_ID, name: 'Chi Trưởng', memberCount: 5, branchHead: null },
        { id: otherBranchId, clanId: CLAN_ID, name: 'Chi Út', memberCount: 2, branchHead: null },
      ],
      nextCursor: null,
    });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [proxyReq],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(proxyReq);

    renderWithProviders(<UpdateRequestsPage />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Trưởng họ đề nghị sửa hồ sơ chi khác chưa có Trưởng chi/,
      }),
    );

    expect(await screen.findByRole('button', { name: 'Phê duyệt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Từ chối' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chuyển cấp lên Trưởng họ' })).toBeNull();
  });

  it('UpdateRequestsPage hiển thị bảng Trước/Sau, bắt buộc lý do từ chối, báo xung đột 409 rõ và cho Trưởng chi chuyển cấp', async () => {
    session.user = makeUser({
      id: 'acc-branch-head',
      roles: [{ type: 'BRANCH_HEAD', clanId: CLAN_ID, branchId: BRANCH_ID }],
    });
    const pendingReq: ProfileUpdateRequestView = {
      id: 'req-2',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-other-member',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An', bio: 'Tiểu sử cũ' },
      proposed: {
        fullName: 'Nguyễn Minh An',
        bio: 'Tiểu sử mới',
        expectedUpdatedAt: PROFILE_A.updatedAt,
      },
      reason: 'Bổ sung tên đệm theo gia phả',
      status: 'PENDING',
      createdAt: '2026-03-02T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [pendingReq],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(pendingReq);
    vi.spyOn(updateRequestsApi, 'approveRequest').mockRejectedValueOnce(
      new ApiError('Hồ sơ đã bị thay đổi bởi người khác trước khi duyệt', 409),
    );
    const escalateSpy = vi.spyOn(updateRequestsApi, 'escalateRequest').mockResolvedValue({
      data: { ...pendingReq, branchId: null },
      message: 'Đã chuyển cấp',
    });

    renderWithProviders(<UpdateRequestsPage />);
    fireEvent.click(await screen.findByText('Sửa thông tin hồ sơ'));

    // Kiểm tra bảng đối chiếu Trước / Sau
    await screen.findByText('Đối chiếu Trước / Sau');
    expect(screen.getByText('Nguyễn Minh An')).toBeTruthy();
    expect(screen.getByText('Tiểu sử cũ')).toBeTruthy();
    expect(screen.getByText('Tiểu sử mới')).toBeTruthy();

    // Từ chối khi chưa nhập lý do phải báo lỗi
    fireEvent.click(screen.getByRole('button', { name: /^Từ chối$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận từ chối/i }));
    expect(screen.getByText(/Vui lòng nhập lý do từ chối/i)).toBeTruthy();

    // Duyệt gặp xung đột 409 hiển thị rõ + có nút Tải lại đề nghị
    fireEvent.click(screen.getByRole('button', { name: /^Phê duyệt$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Phê duyệt & Áp dụng/i }));
    const conflictAlerts = await screen.findAllByText(/Dữ liệu đã có thay đổi mới/i);
    expect(conflictAlerts.length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Tải lại đề nghị/i })).toBeTruthy();

    // Trưởng chi có thể chuyển cấp lên Trưởng họ
    fireEvent.click(screen.getByRole('button', { name: /Chuyển cấp lên Trưởng họ/i }));
    fireEvent.change(document.getElementById('escalate-reason')!, {
      target: { value: 'Liên quan đến nhiều chi, nhờ Trưởng họ xem xét' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận chuyển cấp/i }));
    await waitFor(() =>
      expect(escalateSpy).toHaveBeenCalledWith(
        'req-2',
        'Liên quan đến nhiều chi, nhờ Trưởng họ xem xét',
      ),
    );
  });
});
