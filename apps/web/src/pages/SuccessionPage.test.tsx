import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import type { Me } from '../lib/me';
import { SuccessionPage } from './SuccessionPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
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

const PREV_ID = '550e8400-e29b-41d4-a716-446655440001';
const SUCC_ID = '550e8400-e29b-41d4-a716-446655440099';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderSuccession(user: Me) {
  session.user = user;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/tech/succession']}>
          <SuccessionPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('SuccessionPage (UC-09)', () => {
  it('KTV thuần KHÔNG gọi GET /profiles, nhập UUID + chọn đủ > 50% Trưởng chi và xác nhận bước 2 thành công', async () => {
    const calledUrls: string[] = [];
    let transferBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn Đặng Giang',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: null,
          },
          activeBranchHeads: [
            { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a1' },
            { roleAssignmentId: 'rb-2', branchId: 'br-2', branchName: 'Chi Thứ', accountId: 'a2' },
            { roleAssignmentId: 'rb-3', branchId: 'br-3', branchName: 'Chi Út', accountId: 'a3' },
          ],
          activeBranchHeadCount: 3,
          requiredAgreements: 2,
          requiresFallback: false,
        });
      }
      if (url.includes('/transfer-clan-head') && init?.method === 'POST') {
        transferBody = JSON.parse(String(init.body ?? '{}'));
        return jsonResponse({
          clanId: 'clan-1',
          mode: 'BRANCH_HEAD_CONSENSUS',
          newClanHeadRoleId: 'r-new',
          newClanHeadAccountId: 'acc-new',
          newClanHeadProfileId: SUCC_ID,
          previousClanHeadAccountId: 'acc-old',
          previousClanHeadProfileId: PREV_ID,
          denominator: 3,
          agreedBranchIds: ['br-1', 'br-2'],
          closedSuccessorBranchHeadRoleIds: ['rb-1'],
          oldClanHeadMarkedDeceased: false,
          notifiedCount: 4,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);

    expect(await screen.findByText(/Nguyễn Văn Cụ/)).toBeTruthy();
    expect(calledUrls.some((u) => u.includes('/profiles'))).toBe(false);

    fireEvent.change(screen.getByLabelText(/Mã hồ sơ người kế nhiệm/), {
      target: { value: SUCC_ID },
    });

    const submitBtn = screen.getByRole('button', { name: 'Tiếp tục' });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chi Trưởng Đồng ý' }));
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chi Thứ Đồng ý' }));
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(submitBtn);
    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Chuyển vai trò' }));

    await waitFor(() => expect(transferBody).not.toBeNull());
    expect(transferBody).toEqual({
      successorProfileId: SUCC_ID,
      agreedBranchIds: ['br-1', 'br-2'],
    });
    expect(await screen.findByText('Đã chuyển vai trò Trưởng họ')).toBeTruthy();
  });

  it('cảnh báo rõ khi Trưởng họ tiền nhiệm chưa DECEASED ở luồng thường và khóa gửi', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Đương Nhiệm',
            status: 'ALIVE',
            roleValidTo: null,
          },
          activeBranchHeads: [
            { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a1' },
          ],
          activeBranchHeadCount: 1,
          requiredAgreements: 1,
          requiresFallback: false,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);
    expect(
      await screen.findByText(/Trưởng họ vẫn còn sống và đang giữ vai trò/),
    ).toBeTruthy();
    // Chưa được chuyển thì không mở biểu mẫu.
    expect(screen.queryByRole('button', { name: 'Tiếp tục' })).toBeNull();
    expect(screen.queryByLabelText(/Mã hồ sơ người kế nhiệm/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Kiểm tra lại' })).toBeTruthy();
  });

  it('nhánh ngoại lệ không còn Trưởng chi: bắt buộc biên bản + ngày mất khi Trưởng họ cũ ALIVE và hiển thị nút Tải lại bối cảnh khi gặp 409', async () => {
    let sentBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cũ',
            status: 'ALIVE',
            roleValidTo: '2026-12-01T00:00:00.000Z',
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      if (url.includes('/transfer-clan-head') && init?.method === 'POST') {
        sentBody = JSON.parse(String(init.body ?? '{}'));
        return jsonResponse({ message: 'Bối cảnh kế nhiệm đã thay đổi' }, 409);
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);
    expect(await screen.findByText(/Dòng họ không còn Trưởng chi nào/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Mã hồ sơ người kế nhiệm/), {
      target: { value: SUCC_ID },
    });
    fireEvent.change(screen.getByLabelText(/Ngày mất/), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(screen.getByLabelText(/Lịch của ngày mất/), {
      target: { value: 'SOLAR' },
    });
    fireEvent.change(screen.getByLabelText(/Biên bản họp họ/), {
      target: { value: 'Biên bản họp họ ngày 20/12/2026' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chuyển vai trò' }));

    await waitFor(() => expect(sentBody).not.toBeNull());
    expect(sentBody).toEqual({
      successorProfileId: SUCC_ID,
      fallbackNoBranchHeads: true,
      evidenceNote: 'Biên bản họp họ ngày 20/12/2026',
      deathDate: '2026-12-10',
      deathCalendar: 'SOLAR',
    });
    expect(await screen.findByText('Bối cảnh kế nhiệm đã thay đổi')).toBeTruthy();
  });

  it('nhánh ngoại lệ với Trưởng họ cũ REMOVED KHÔNG khóa cứng nút gửi và hiện cảnh báo không chặn', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Khuyết danh',
            status: 'REMOVED',
            roleValidTo: null,
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);
    expect(
      await screen.findByText(/Máy chủ sẽ kiểm tra ngày mất/),
    ).toBeTruthy();
    const submitBtn = screen.getByRole('button', { name: 'Tiếp tục' });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('khử trùng activeBranchHeads theo branchId để không hiện 2 checkbox trùng chi', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: null,
          },
          activeBranchHeads: [
            { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a1' },
            { roleAssignmentId: 'rb-2', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a2' },
            { roleAssignmentId: 'rb-3', branchId: 'br-2', branchName: 'Chi Thứ', accountId: 'a3' },
          ],
          activeBranchHeadCount: 2,
          requiredAgreements: 2,
          requiresFallback: false,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);
    expect(await screen.findByText('Chi Trưởng')).toBeTruthy();
    expect(screen.getAllByRole('checkbox', { name: 'Chi Trưởng Đồng ý' })).toHaveLength(1);
    expect(screen.getAllByRole('checkbox', { name: 'Chi Thứ Đồng ý' })).toHaveLength(1);
    expect(screen.getByRole('progressbar', { name: 'Số chi đồng ý' })).toBeTruthy();
  });

  it('Trưởng họ đương nhiệm (roleValidTo null, ALIVE) hiển thị đúng nhãn và không mở sẵn form ghi nhận qua đời', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Đương Chức',
            status: 'ALIVE',
            roleValidTo: null,
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(pureTech);

    expect(await screen.findByText('Nguyễn Văn Đương Chức')).toBeTruthy();
    expect(screen.getByText('Trưởng họ đương nhiệm, còn sống')).toBeTruthy();
    expect(screen.queryByLabelText(/Ngày mất/)).toBeNull();
    const submitBtn = screen.getByRole('button', {
      name: 'Tiếp tục',
    }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    fireEvent.click(
      screen.getByLabelText(/Trưởng họ đã qua đời nhưng chưa được ghi nhận/),
    );
    expect(await screen.findByLabelText(/Ngày mất/)).toBeTruthy();
    expect(submitBtn.disabled).toBe(false);
  });

  it('lọc bỏ chi không còn Trưởng chi khỏi payload, báo Tải lại bối cảnh khi lỗi 400 và invalidate cache cây', async () => {
    let contextStep = 0;
    let sentBody: Record<string, unknown> | null = null;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        contextStep += 1;
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: '2026-12-01T00:00:00.000Z',
          },
          activeBranchHeads:
            contextStep === 1
              ? [
                  { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a1' },
                  { roleAssignmentId: 'rb-2', branchId: 'br-2', branchName: 'Chi Thứ', accountId: 'a2' },
                  { roleAssignmentId: 'rb-3', branchId: 'br-3', branchName: 'Chi Út', accountId: 'a3' },
                ]
              : [
                  { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi Trưởng', accountId: 'a1' },
                  { roleAssignmentId: 'rb-2', branchId: 'br-2', branchName: 'Chi Thứ', accountId: 'a2' },
                ],
          activeBranchHeadCount: contextStep === 1 ? 3 : 2,
          requiredAgreements: 2,
          requiresFallback: false,
        });
      }
      if (url.includes('/transfer-clan-head') && init?.method === 'POST') {
        sentBody = JSON.parse(String(init.body ?? '{}'));
        if (contextStep < 3) {
          return jsonResponse({ message: 'Danh sách Trưởng chi đã thay đổi' }, 400);
        }
        return jsonResponse({
          clanId: 'clan-1',
          mode: 'BRANCH_HEAD_CONSENSUS',
          newClanHeadRoleId: 'r-new',
          newClanHeadAccountId: 'acc-new',
          newClanHeadProfileId: SUCC_ID,
          previousClanHeadAccountId: 'acc-old',
          previousClanHeadProfileId: PREV_ID,
          denominator: 2,
          agreedBranchIds: ['br-1', 'br-2'],
          closedSuccessorBranchHeadRoleIds: [],
          oldClanHeadMarkedDeceased: false,
          notifiedCount: 3,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    session.user = pureTech;
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/tech/succession']}>
            <SuccessionPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Chi Út')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Mã hồ sơ người kế nhiệm/), {
      target: { value: SUCC_ID },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chi Trưởng Đồng ý' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chi Thứ Đồng ý' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chi Út Đồng ý' }));

    // Bối cảnh nền tải lại: Chi Út không còn Trưởng chi
    await queryClient.refetchQueries({ queryKey: ['succession', 'context', 'clan-1'] });
    await waitFor(() => expect(screen.queryByText('Chi Út')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    const dialog1 = await screen.findByRole('dialog');
    fireEvent.click(within(dialog1).getByRole('button', { name: 'Chuyển vai trò' }));

    await waitFor(() => expect(sentBody).not.toBeNull());
    expect(sentBody).toEqual({
      successorProfileId: SUCC_ID,
      agreedBranchIds: ['br-1', 'br-2'],
    });
    expect(await screen.findByText('Danh sách Trưởng chi đã thay đổi')).toBeTruthy();

    // Lỗi 400 hiển thị nút Tải lại bối cảnh trong khối lỗi
    const alertBox = screen.getByRole('alert');
    expect(within(alertBox).getByRole('button', { name: 'Tải lại thông tin' })).toBeTruthy();

    contextStep = 3;
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    const dialog2 = await screen.findByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Chuyển vai trò' }));

    expect(await screen.findByText('Đã chuyển vai trò Trưởng họ')).toBeTruthy();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['family-tree'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['profiles'] });
  });

  it('chuyển từ nhập mã tay về danh sách hồ sơ sẽ xóa mã không nằm trong danh sách', async () => {
    const dualTech: Me = {
      id: 'acc-dual',
      profileId: 'prof-dual',
      clanId: 'clan-1',
      displayName: 'KTV Kiêm Thành Viên',
      roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: '2026-12-01T00:00:00.000Z',
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      if (url.includes('/profiles')) {
        return jsonResponse({
          items: [
            {
              id: SUCC_ID,
              clanId: 'clan-1',
              branchId: 'br-1',
              fullName: 'Nguyễn Kế Nhiệm',
              gender: 'MALE',
              status: 'ALIVE',
              generation: 2,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              bio: null,
              updatedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(dualTech);
    await screen.findByText(/Nguyễn Văn Cụ/);

    fireEvent.click(screen.getByRole('button', { name: 'Nhập mã hồ sơ' }));
    const manualInput = screen.getByLabelText(/Mã hồ sơ người kế nhiệm/) as HTMLInputElement;
    fireEvent.change(manualInput, {
      target: { value: '550e8400-e29b-41d4-a716-446655440888' },
    });
    expect(manualInput.value).toBe('550e8400-e29b-41d4-a716-446655440888');

    fireEvent.click(screen.getByRole('button', { name: 'Chọn từ danh sách hồ sơ' }));
    fireEvent.change(screen.getByLabelText(/Biên bản họp họ/), {
      target: { value: 'Biên bản họp họ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    expect(
      await screen.findByText('Vui lòng chọn hoặc nhập mã hồ sơ người kế nhiệm.'),
    ).toBeTruthy();
  });

  it('refreshMe nền trong MeProvider thật không bật loading khi đã có người dùng', async () => {
    const actualMe = await vi.importActual<typeof import('../lib/me')>('../lib/me');
    const apiMod = await import('../lib/api');
    apiMod.setToken('jwt-tech-alive');

    let resolveSecondMe!: (res: Response) => void;
    let meCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/auth/me')) {
        meCalls += 1;
        if (meCalls === 1) return jsonResponse(pureTech);
        return new Promise<Response>((resolve) => {
          resolveSecondMe = resolve;
        });
      }
      return jsonResponse({}, 404);
    });

    function Probe() {
      const { user, loading, refreshMe } = actualMe.useMe();
      return (
        <div>
          <span data-testid="state">{loading ? 'loading' : user ? 'ready' : 'guest'}</span>
          <button type="button" onClick={() => void refreshMe()}>
            Refresh
          </button>
        </div>
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <actualMe.MeProvider>
          <Probe />
        </actualMe.MeProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    // Trong lúc /auth/me lần 2 đang chờ phản hồi, loading vẫn false nên TechGuard không unmount trang
    expect(screen.getByTestId('state').textContent).toBe('ready');

    resolveSecondMe(jsonResponse(pureTech));
    await waitFor(() => expect(meCalls).toBe(2));
    expect(screen.getByTestId('state').textContent).toBe('ready');
    apiMod.setToken(null);
  });

  it('refetch nền bị lỗi vẫn giữ nguyên form kế nhiệm đang nhập và hiện cảnh báo kèm nút Thử lại', async () => {
    let contextCalls = 0;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        contextCalls += 1;
        if (contextCalls === 2) {
          return jsonResponse({ message: 'Mất kết nối tạm thời' }, 500);
        }
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: '2026-12-01T00:00:00.000Z',
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    session.user = pureTech;
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/tech/succession']}>
            <SuccessionPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const noteInput = (await screen.findByLabelText(/Biên bản họp họ/)) as HTMLTextAreaElement;
    fireEvent.change(noteInput, { target: { value: 'Biên bản họp họ đang soạn dở' } });

    await queryClient.refetchQueries({ queryKey: ['succession', 'context', 'clan-1'] });
    expect(
      await screen.findByText(/Chưa làm mới được thông tin/),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText(/Biên bản họp họ/) as HTMLTextAreaElement).value,
    ).toBe('Biên bản họp họ đang soạn dở');
  });

  it('hiện ngay câu "Trưởng họ mới: ..." sau khi chuyển dù context chưa tải lại', async () => {
    const dualTech: Me = {
      id: 'acc-dual',
      profileId: 'prof-dual',
      clanId: 'clan-1',
      displayName: 'KTV Kiêm Thành Viên',
      roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
    };

    let contextCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/succession-context')) {
        contextCalls += 1;
        if (contextCalls > 1) {
          return new Promise<Response>(() => {});
        }
        return jsonResponse({
          clanId: 'clan-1',
          clanName: 'Họ Nguyễn',
          previousClanHead: {
            roleAssignmentId: 'r-1',
            accountId: 'acc-old',
            profileId: PREV_ID,
            fullName: 'Nguyễn Văn Cụ',
            status: 'DECEASED',
            roleValidTo: '2026-12-01T00:00:00.000Z',
          },
          activeBranchHeads: [],
          activeBranchHeadCount: 0,
          requiredAgreements: 0,
          requiresFallback: true,
        });
      }
      if (url.includes('/profiles')) {
        return jsonResponse({
          items: [
            {
              id: SUCC_ID,
              clanId: 'clan-1',
              branchId: 'br-1',
              fullName: 'Nguyễn Kế Nhiệm',
              gender: 'MALE',
              status: 'ALIVE',
              generation: 2,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              bio: null,
              updatedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/transfer-clan-head') && init?.method === 'POST') {
        return jsonResponse({
          clanId: 'clan-1',
          mode: 'FALLBACK_NO_BRANCH_HEADS',
          newClanHeadRoleId: 'r-new',
          newClanHeadAccountId: 'acc-new',
          newClanHeadProfileId: SUCC_ID,
          previousClanHeadAccountId: 'acc-old',
          previousClanHeadProfileId: PREV_ID,
          denominator: 0,
          agreedBranchIds: [],
          closedSuccessorBranchHeadRoleIds: [],
          oldClanHeadMarkedDeceased: false,
          notifiedCount: 2,
        });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    renderSuccession(dualTech);
    expect(await screen.findByText(/Nguyễn Văn Cụ/)).toBeTruthy();

    fireEvent.focus(screen.getByRole('combobox', { name: /Hồ sơ người kế nhiệm/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Nguyễn Kế Nhiệm/ }));
    fireEvent.change(screen.getByLabelText(/Biên bản họp họ/), {
      target: { value: 'Biên bản họp họ ngày 20/12/2026' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chuyển vai trò' }));

    expect(await screen.findByText('Đã chuyển vai trò Trưởng họ')).toBeTruthy();
    expect(screen.getByText('Trưởng họ mới: Nguyễn Kế Nhiệm')).toBeTruthy();
  });
});
