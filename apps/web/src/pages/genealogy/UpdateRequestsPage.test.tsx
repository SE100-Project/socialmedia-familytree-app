import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { genealogyApi, type MemberProfile } from '../../lib/genealogy-api';
import { type Me } from '../../lib/me';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../lib/update-requests-api';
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

function renderAt(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/update-requests" element={<UpdateRequestsPage />} />
            <Route path="/update-requests/new" element={<div>Trang gửi đề nghị mới</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});

describe('UpdateRequestsPage — Danh sách, chi tiết và phê duyệt đề nghị phả hệ', () => {
  it('chặn người tạo tự duyệt đề nghị của chính mình ở Duyệt phả hệ', async () => {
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
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [selfReq],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(selfReq);

    renderAt('/update-requests?tab=inbox');
    fireEvent.click(await screen.findByRole('link', { name: /Sửa hồ sơ: Nguyễn Văn An/i }));

    await screen.findByText('Đề nghị do bạn gửi phải để người khác duyệt.');
    expect(screen.queryByRole('button', { name: /Duyệt và cập nhật cây/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Từ chối$/i })).toBeNull();
  });

  it('mở chi tiết từ danh sách rồi quay lại danh sách', async () => {
    session.user = makeUser({ id: 'acc-member', roles: [] });
    const req: ProfileUpdateRequestView = {
      id: 'req-nav-1',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn An Mới', expectedUpdatedAt: PROFILE_A.updatedAt },
      reason: 'Theo gia phả giấy',
      status: 'PENDING',
      createdAt: '2026-03-01T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [{ id: BRANCH_ID, clanId: CLAN_ID, name: 'Chi Trưởng', memberCount: 5, branchHead: null }],
      nextCursor: null,
    });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({
      items: [req],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(req);

    renderAt('/update-requests?tab=mine');
    fireEvent.click(await screen.findByRole('link', { name: /Sửa hồ sơ: Nguyễn Văn An/i }));
    await screen.findByText('Thay đổi đề nghị');

    fireEvent.click(screen.getByRole('link', { name: /Đề nghị của tôi/i }));
    expect(await screen.findByRole('heading', { name: 'Đề nghị của tôi' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: /Sửa hồ sơ: Nguyễn Văn An/i })).toBeTruthy();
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

    renderAt('/update-requests?tab=mine');
    fireEvent.click(await screen.findByRole('link', { name: /Sửa hồ sơ: Nguyễn Văn An/i }));

    expect(await screen.findByText('Trưởng chi duyệt')).toBeTruthy();
    expect(
      screen.getByText('Chưa có ai duyệt được đề nghị này. Trưởng họ cần chỉ định một Trưởng chi.'),
    ).toBeTruthy();
  });

  it('Trưởng chi duyệt thay đề nghị thuộc chi khác không thấy nút Chuyển lên Trưởng họ', async () => {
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

    renderAt('/update-requests?tab=inbox');
    fireEvent.click(await screen.findByRole('link', { name: /Sửa hồ sơ: Nguyễn Văn An/i }));

    expect(await screen.findByRole('button', { name: /Duyệt và cập nhật cây/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Từ chối$/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Chuyển lên Trưởng họ/i })).toBeNull();
  });

  it('hiển thị bảng thay đổi, bắt buộc lý do từ chối, gửi Hỏi thêm, báo 409 và cho Trưởng chi chuyển lên Trưởng họ', async () => {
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
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [{ id: BRANCH_ID, clanId: CLAN_ID, name: 'Chi Trưởng', memberCount: 5, branchHead: null }],
      nextCursor: null,
    });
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
    const askMoreSpy = vi.spyOn(updateRequestsApi, 'addMessage').mockResolvedValue({
      id: 'msg-1',
      requestId: 'req-2',
      accountId: 'acc-branch-head',
      content: '[Yêu cầu bổ sung] Nhờ gửi thêm ảnh gia phả giấy',
      createdAt: '2026-03-02T11:00:00.000Z',
    });
    const escalateSpy = vi.spyOn(updateRequestsApi, 'escalateRequest').mockResolvedValue({
      data: { ...pendingReq, branchId: null },
      message: 'Đã chuyển cấp',
    });
    const rejectSpy = vi.spyOn(updateRequestsApi, 'rejectRequest').mockResolvedValue({
      data: { ...pendingReq, status: 'REJECTED' },
      message: 'Đã từ chối',
    });

    renderAt('/update-requests?tab=inbox&id=req-2');

    // Kiểm tra bảng thay đổi
    await screen.findByText('Thay đổi đề nghị');
    expect(screen.getByText('Nguyễn Minh An')).toBeTruthy();
    expect(screen.getByText('Tiểu sử cũ')).toBeTruthy();
    expect(screen.getByText('Tiểu sử mới')).toBeTruthy();

    // Từ chối khi chưa nhập ghi chú phải báo lỗi tại ô
    fireEvent.click(screen.getByRole('button', { name: /^Từ chối$/i }));
    expect(screen.getByText('Vui lòng nhập lý do từ chối.')).toBeTruthy();

    // Hỏi thêm gửi requestAdditionalInfo: true
    fireEvent.change(document.getElementById('rq-review-note')!, {
      target: { value: 'Nhờ gửi thêm ảnh gia phả giấy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hỏi thêm' }));
    await waitFor(() =>
      expect(askMoreSpy).toHaveBeenCalledWith('req-2', 'Nhờ gửi thêm ảnh gia phả giấy', true),
    );

    // Duyệt gặp xung đột 409 hiển thị rõ + có nút Tải lại đề nghị
    fireEvent.click(screen.getByRole('button', { name: /Duyệt và cập nhật cây/i }));
    await screen.findByText(/Dữ liệu đã có thay đổi mới/i);
    expect(screen.getByRole('button', { name: /Tải lại đề nghị/i })).toBeTruthy();

    // Trưởng chi có thể chuyển lên Trưởng họ
    fireEvent.change(document.getElementById('rq-review-note')!, {
      target: { value: 'Liên quan đến nhiều chi, nhờ Trưởng họ xem xét' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Chuyển lên Trưởng họ/i }));
    await waitFor(() =>
      expect(escalateSpy).toHaveBeenCalledWith(
        'req-2',
        'Liên quan đến nhiều chi, nhờ Trưởng họ xem xét',
      ),
    );

    // Từ chối có hộp thoại xác nhận và gửi đúng lý do
    fireEvent.change(document.getElementById('rq-review-note')!, {
      target: { value: 'Thông tin chưa khớp gia phả chi' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Từ chối$/i }));
    await screen.findByRole('dialog', { name: 'Từ chối đề nghị này?' });
    const rejectConfirmButtons = screen.getAllByRole('button', { name: /^Từ chối$/i });
    fireEvent.click(rejectConfirmButtons[rejectConfirmButtons.length - 1]);
    await waitFor(() =>
      expect(rejectSpy).toHaveBeenCalledWith('req-2', 'Thông tin chưa khớp gia phả chi'),
    );
  });

  it('người gửi có thể rút đề nghị qua hộp thoại xác nhận', async () => {
    session.user = makeUser({ id: 'acc-member', roles: [] });
    const req: ProfileUpdateRequestView = {
      id: 'req-withdraw',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn An 2' },
      reason: 'Nhầm tên đệm',
      status: 'PENDING',
      createdAt: '2026-03-01T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(req);
    const cancelSpy = vi.spyOn(updateRequestsApi, 'cancelRequest').mockResolvedValue({
      data: { ...req, status: 'CANCELLED' },
      message: 'Đã hủy',
    });

    renderAt('/update-requests?tab=mine&id=req-withdraw');
    fireEvent.click(await screen.findByRole('button', { name: 'Rút đề nghị' }));
    await screen.findByRole('dialog', { name: 'Rút đề nghị này?' });

    const confirmButtons = screen.getAllByRole('button', { name: 'Rút đề nghị' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith('req-withdraw'));
  });

  it('tham số ?new=1 mở hộp thoại chọn loại đề nghị', async () => {
    session.user = makeUser({ id: 'acc-member', roles: [] });
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({ items: [], nextCursor: null });

    renderAt('/update-requests?tab=mine&new=1');
    expect(
      await screen.findByRole('dialog', { name: 'Bạn muốn cập nhật điều gì?' }),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Thêm con/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tiếp tục' }).hasAttribute('disabled')).toBe(true);
  });

  it('thẻ Người gửi hiện tên khi có requesterName, dự phòng Thành viên trong họ khi thiếu, và giữ Bạn với đề nghị của mình', async () => {
    const baseReq: ProfileUpdateRequestView = {
      id: 'req-sender-1',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-other',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn An 2' },
      reason: 'Đối chiếu gia phả',
      status: 'PENDING',
      createdAt: '2026-03-01T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    const getRequestSpy = vi.spyOn(updateRequestsApi, 'getRequest');

    // Đề nghị của người khác có requesterName
    session.user = makeUser({ id: 'acc-reviewer' });
    getRequestSpy.mockResolvedValueOnce({ ...baseReq, requesterName: 'Nguyễn Quốc Hưng' });
    renderAt('/update-requests?tab=inbox&id=req-sender-1');
    const namedCard = await screen.findByRole('region', { name: 'Người gửi' });
    expect(within(namedCard).getByText('Nguyễn Quốc Hưng')).toBeTruthy();
    expect(within(namedCard).queryByText('Thành viên trong họ')).toBeNull();
    cleanup();

    // Đề nghị của người khác không có requesterName
    session.user = makeUser({ id: 'acc-reviewer' });
    getRequestSpy.mockResolvedValueOnce({ ...baseReq, id: 'req-sender-2' });
    renderAt('/update-requests?tab=inbox&id=req-sender-2');
    const fallbackCard = await screen.findByRole('region', { name: 'Người gửi' });
    expect(within(fallbackCard).getByText('Thành viên trong họ')).toBeTruthy();
    cleanup();

    // Đề nghị của chính mình vẫn hiện Bạn dù có requesterName
    session.user = makeUser({ id: 'acc-self', displayName: 'Nguyễn Minh Quân' });
    getRequestSpy.mockResolvedValueOnce({
      ...baseReq,
      id: 'req-sender-3',
      requesterId: 'acc-self',
      requesterName: 'Nguyễn Minh Quân',
    });
    renderAt('/update-requests?tab=mine&id=req-sender-3');
    const selfCard = await screen.findByRole('region', { name: 'Người gửi' });
    expect(within(selfCard).getByText('Bạn')).toBeTruthy();
    expect(within(selfCard).queryByText('Nguyễn Minh Quân')).toBeNull();
  });

  it('bảng so sánh gắn rõ vai trò bảng và nhãn data-label cho hai ô giá trị', async () => {
    session.user = makeUser({ id: 'acc-member', roles: [] });
    const req: ProfileUpdateRequestView = {
      id: 'req-diff-a11y',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Minh An' },
      reason: 'Theo gia phả giấy',
      status: 'PENDING',
      createdAt: '2026-03-01T10:00:00.000Z',
      decision: null,
      messages: [],
    };
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [PROFILE_A],
      nextCursor: null,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue(req);

    renderAt('/update-requests?tab=mine&id=req-diff-a11y');
    const table = await screen.findByRole('table', { name: 'Thay đổi đề nghị' });
    expect(table.getAttribute('role')).toBe('table');
    expect(within(table).getAllByRole('rowgroup')).toHaveLength(2);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    expect(within(table).getByRole('rowheader', { name: 'Họ và tên' }).getAttribute('role')).toBe(
      'rowheader',
    );

    const cells = within(table).getAllByRole('cell');
    expect(cells).toHaveLength(2);
    expect(cells[0].getAttribute('data-label')).toBe('Trên cây hiện tại');
    expect(cells[1].getAttribute('data-label')).toBe('Đề nghị sửa thành');
  });
});
