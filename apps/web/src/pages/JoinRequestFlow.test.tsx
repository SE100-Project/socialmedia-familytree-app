import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { ApiError } from '../lib/api';
import * as genealogy from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
import { invitations, type Invitation } from '../lib/invitations';
import type { Me } from '../lib/me';
import { treeApi } from '../lib/tree-api';
import { JoinRequestsPage } from './JoinRequestsPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({ ...session, loading: false, loggingOut: false }),
}));

const person = (roles: Me['roles']): Me => ({
  id: 'acc-1',
  profileId: 'prof-1',
  clanId: 'clan-1',
  displayName: 'Nguyễn Văn An',
  roles,
});
const head = person([{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }]);
const branchHead = person([{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-1' }]);
const page = <T,>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor });

function makeRequest(overrides: object = {}): genealogy.JoinRequestInboxItem {
  return {
    id: 'jr-1',
    requesterId: 'acc-9',
    kind: 'BY_CLAN_CODE',
    referenceCode: 'NGUYEN',
    relationKind: 'OTHER',
    relativeName: null,
    declaredRelation: null,
    targetProfileId: null,
    status: 'PENDING',
    createdAt: '2026-12-29T03:00:00.000Z',
    requester: {
      id: 'acc-9',
      accountCode: 'TV0009',
      displayName: 'Nguyễn Thảo Vy',
      phone: '0909000009',
      email: null,
      status: 'ACTIVE',
      createdAt: '2026-12-19T03:00:00.000Z',
      gender: 'FEMALE',
      birthDate: '2001-09-15',
    },
    targetScope: { clanId: 'clan-1', branchId: 'br-1' },
    decision: null,
    ...overrides,
  } as genealogy.JoinRequestInboxItem;
}

function makeProfile(id: string, overrides: object = {}): genealogy.MemberProfile {
  return {
    id,
    clanId: 'clan-1',
    branchId: 'br-1',
    accountId: null,
    hasAccount: false,
    fullName: 'Nguyễn Thảo Vy',
    gender: 'FEMALE',
    birthDate: '2001-09-15',
    status: 'ALIVE',
    generation: 4,
    ...overrides,
  } as genealogy.MemberProfile;
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="at">{`${pathname}${search}`}</output>;
}

function renderAt(path: string, user: Me = head) {
  session.user = user;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <LocationProbe />
          <Routes>
            <Route path="/join-requests" element={<JoinRequestsPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const at = () => screen.getByTestId('at').textContent;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** Danh sách hồ sơ chưa có chỗ đã tải xong nên không còn hỏi vị trí. */
const placementKnown = (text = 'Hồ sơ này đã có vị trí trên cây.') => screen.findByText(text);
const DETAIL = '/join-requests?tab=requests&request=jr-1';

beforeEach(() => {
  vi.spyOn(genealogy.genealogyApi, 'listJoinRequests').mockResolvedValue(page([makeRequest()]));
  vi.spyOn(genealogy.genealogyApi, 'listAllProfiles').mockResolvedValue([makeProfile('p-twin')]);
  vi.spyOn(treeApi, 'listAllUnplacedProfiles').mockResolvedValue([]);
  vi.spyOn(genealogy, 'fetchAllBranches').mockResolvedValue([
    { id: 'br-1', name: 'Chi Trưởng' },
  ] as genealogy.BranchView[]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

describe('mở một đơn', () => {
  it('đường dẫn trực tiếp tìm đơn qua nhiều trang', async () => {
    vi.mocked(genealogy.genealogyApi.listJoinRequests)
      .mockResolvedValueOnce(page([makeRequest({ id: 'jr-0' })], 'jr-0'))
      .mockResolvedValue(page([makeRequest()]));
    renderAt(DETAIL);
    expect(
      await screen.findByRole('heading', { name: 'Đơn gia nhập của Nguyễn Thảo Vy' }),
    ).toBeTruthy();
    expect(genealogy.genealogyApi.listJoinRequests).toHaveBeenLastCalledWith({
      limit: 50,
      cursor: 'jr-0',
    });
  });

  it('mở từ danh sách thì dùng ngay dữ liệu đã tải', async () => {
    renderAt('/join-requests');
    fireEvent.click(await screen.findByRole('link', { name: /Nguyễn Thảo Vy/ }));
    expect(at()).toBe(DETAIL);
    expect(screen.getByRole('heading', { name: 'Đơn gia nhập của Nguyễn Thảo Vy' })).toBeTruthy();
    expect(genealogy.genealogyApi.listJoinRequests).toHaveBeenCalledTimes(1);
  });

  it('không có đơn thì nói rõ và có đường quay lại; lỗi mạng thì thử lại được', async () => {
    vi.mocked(genealogy.genealogyApi.listJoinRequests).mockResolvedValue(page([]));
    renderAt(DETAIL);
    expect(await screen.findByRole('heading', { name: 'Không tìm thấy đơn này' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Đơn gia nhập' }).getAttribute('href')).toBe(
      '/join-requests?tab=requests',
    );

    cleanup();
    vi.mocked(genealogy.genealogyApi.listJoinRequests)
      .mockRejectedValueOnce(new Error('Mất kết nối'))
      .mockResolvedValue(page([makeRequest()]));
    renderAt(DETAIL);
    expect(
      await screen.findByRole('heading', { name: 'Chưa tải được đơn gia nhập' }),
    ).toBeTruthy();
    fireEvent.click(button('Thử lại'));
    expect(
      await screen.findByRole('heading', { name: 'Đơn gia nhập của Nguyễn Thảo Vy' }),
    ).toBeTruthy();
  });

  it('đơn đã từ chối chỉ xem, hiện lý do', async () => {
    vi.mocked(genealogy.genealogyApi.listJoinRequests).mockResolvedValue(
      page([
        makeRequest({
          status: 'REJECTED',
          decision: { decidedAt: '2026-12-29T09:00:00.000Z', reason: 'Trùng đơn' },
        }),
      ]),
    );
    renderAt(DETAIL);
    const result = await screen.findByRole('region', { name: 'Kết quả' });
    expect(within(result).getByText('Trùng đơn')).toBeTruthy();
    expect(within(result).getByText('29/12/2026')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Bạn quyết định' })).toBeNull();
  });

  it('thành viên thường không xem được', () => {
    renderAt('/join-requests', person([]));
    expect(screen.getByRole('alert').textContent).toContain('Chỉ Trưởng họ hoặc Trưởng chi');
    expect(genealogy.genealogyApi.listJoinRequests).not.toHaveBeenCalled();
  });
});

describe('quyết định', () => {
  it('chọn sẵn hồ sơ trùng, so từng dòng và duyệt gắn vào hồ sơ đó', async () => {
    vi.mocked(genealogy.genealogyApi.listAllProfiles).mockResolvedValue([
      makeProfile('p-twin', { gender: null }),
    ]);
    const approve = vi
      .spyOn(genealogy.genealogyApi, 'approveJoinRequest')
      .mockResolvedValue({ message: 'Đã duyệt' } as never);
    renderAt(DETAIL);
    const compare = await screen.findByRole('region', { name: 'So với hồ sơ có sẵn trên cây' });
    expect(within(compare).getByText('Khớp 2 trên 2')).toBeTruthy();
    const states = within(compare)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell').at(-1)?.textContent);
    expect(states).toEqual(['Khớp', 'Chưa có', 'Khớp']);

    await placementKnown();
    vi.mocked(genealogy.genealogyApi.listJoinRequests).mockResolvedValue(page([]));
    fireEvent.click(button('Duyệt và gắn hồ sơ'));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('jr-1', { profileId: 'p-twin' }));
    await waitFor(() => expect(at()).toBe('/join-requests?tab=requests'));
  });

  it('từ chối bằng lý do chọn nhanh, thiếu lý do thì chưa gửi', async () => {
    const reject = vi
      .spyOn(genealogy.genealogyApi, 'rejectJoinRequest')
      .mockResolvedValue({ message: 'Đã từ chối yêu cầu gia nhập' } as never);
    renderAt(DETAIL);
    fireEvent.click(await screen.findByRole('button', { name: 'Từ chối đơn' }));
    const dialog = screen.getByRole('dialog', { name: 'Từ chối đơn gia nhập' });
    const submit = () => fireEvent.submit(dialog.querySelector('form')!);
    submit();
    expect(within(dialog).getByText('Chọn một lý do hoặc nói rõ hơn.')).toBeTruthy();
    expect(reject).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Thông tin không khớp' }));
    fireEvent.change(within(dialog).getByLabelText('Nói rõ hơn'), {
      target: { value: 'Sai năm sinh' },
    });
    submit();
    await waitFor(() =>
      expect(reject).toHaveBeenCalledWith('jr-1', 'Thông tin không khớp. Sai năm sinh'),
    );
    expect(await screen.findByText('Đã từ chối yêu cầu gia nhập')).toBeTruthy();
    await waitFor(() => expect(at()).toBe('/join-requests?tab=requests'));
  });

  it('người khác vừa xử lý (409): báo lỗi và tải lại đơn', async () => {
    const conflict = 'Yêu cầu không còn ở trạng thái chờ duyệt hoặc phạm vi duyệt đã thay đổi';
    vi.spyOn(genealogy.genealogyApi, 'approveJoinRequest').mockRejectedValue(
      new ApiError(conflict, 409),
    );
    renderAt(DETAIL);
    await placementKnown();
    const submit = button('Duyệt và gắn hồ sơ');
    vi.mocked(genealogy.genealogyApi.listJoinRequests).mockResolvedValue(
      page([makeRequest({ status: 'APPROVED' })]),
    );
    fireEvent.click(submit);
    expect((await screen.findAllByText(conflict)).length).toBeGreaterThan(0);
    expect(await screen.findByRole('region', { name: 'Kết quả' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Duyệt và gắn hồ sơ' })).toBeNull();
  });

  it('bản tiếng Anh, kể cả câu máy chủ trả về', async () => {
    setLanguage('en');
    vi.spyOn(genealogy.genealogyApi, 'approveJoinRequest').mockRejectedValue(
      new ApiError('Hồ sơ phả hệ này đã được liên kết với một tài khoản khác (BR-05)', 400),
    );
    renderAt(DETAIL);
    expect(
      await screen.findByRole('heading', { name: 'Join request from Nguyễn Thảo Vy' }),
    ).toBeTruthy();
    expect(await screen.findByText('3 of 3 match')).toBeTruthy();
    await placementKnown('This profile already has a place on the tree.');
    fireEvent.click(button('Approve and link'));
    expect(
      await screen.findByText('This profile is already linked to another account'),
    ).toBeTruthy();
  });
});

describe('Mời gia nhập', () => {
  const invitation = (id: string, overrides: object = {}): Invitation =>
    ({
      id,
      senderId: 'acc-1',
      targetId: 'acc-5',
      targetProfileId: 'p-5',
      status: 'PENDING',
      createdAt: '2026-12-28T03:00:00.000Z',
      proposedRole: null,
      sender: { accountCode: 'TV0001' },
      target: { accountCode: 'TV0005' },
      targetProfile: {
        clanId: 'clan-1',
        branchId: 'br-1',
        fullName: 'Nguyễn Minh Quân',
        clan: { name: 'Họ Nguyễn' },
        branch: { id: 'br-1', name: 'Chi Trưởng' },
      },
      ...overrides,
    }) as Invitation;

  it('gửi đúng hồ sơ và mã viết hoa, xong thì làm trống ô', async () => {
    vi.spyOn(invitations, 'sent').mockResolvedValue(page([]) as never);
    const send = vi
      .spyOn(invitations, 'send')
      .mockResolvedValue({ message: 'ok', data: invitation('i-9') });
    renderAt('/join-requests?tab=invite');
    const picker = await screen.findByRole('combobox', { name: /Hồ sơ trên cây/ });
    await waitFor(() => {
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'Thảo' } });
      expect(screen.getAllByRole('option').length).toBe(1);
    });
    expect(button('Gửi lời mời').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('option'));
    const code = screen.getByLabelText(/Mã tài khoản của người được mời/) as HTMLInputElement;
    fireEvent.change(code, { target: { value: ' tv 0005' } });
    expect(code.value).toBe('TV0005');
    fireEvent.click(button('Gửi lời mời'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toEqual({
      targetAccountCode: 'TV0005',
      targetProfileId: 'p-twin',
    });
    expect(await screen.findByText('Đã gửi lời mời tới Nguyễn Minh Quân.')).toBeTruthy();
    expect(code.value).toBe('');
  });

  it('thu hồi phải xác nhận; Trưởng chi chỉ thu hồi được lời mời của chi mình', async () => {
    const sent = vi.spyOn(invitations, 'sent').mockResolvedValue(
      page([
        invitation('i-1'),
        invitation('i-2', {
          targetProfile: {
            clanId: 'clan-1',
            branchId: 'br-2',
            fullName: 'Nguyễn Hoàng Long',
            clan: { name: 'Họ Nguyễn' },
            branch: { id: 'br-2', name: 'Chi Thứ' },
          },
        }),
        invitation('i-3', { status: 'APPROVED' }),
      ]) as never,
    );
    const respond = vi
      .spyOn(invitations, 'respond')
      .mockResolvedValue({ message: 'Đã hủy lời mời gia nhập thành công' });
    renderAt('/join-requests?tab=invite', branchHead);
    const list = await screen.findByRole('region', { name: 'Lời mời đã gửi' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button', { name: 'Thu hồi lời mời Nguyễn Minh Quân' }));
    expect(respond).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog', { name: 'Thu hồi lời mời' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thu hồi' }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith('i-1', 'cancel'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.mock.calls.length).toBeGreaterThan(1);
  });
});
