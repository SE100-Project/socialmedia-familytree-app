import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavBadge } from '../components/layout/use-nav-badges';
import { eventsApi } from '../lib/events-api';
import { fundsApi, type ContributionView } from '../lib/funds-api';
import * as genealogy from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
import type { Me } from '../lib/me';
import { supportApi, type SupportTicketView } from '../lib/support-api';
import { updateRequestsApi, type ProfileUpdateRequestView } from '../lib/update-requests-api';
import { WorkPage } from './WorkPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({ ...session, loading: false, loggingOut: false }),
}));
vi.mock('../components/layout/use-invite-count', () => ({ useInviteCount: () => 0 }));

const person = (roles: Me['roles'], profileId: string | null = 'prof-1'): Me => ({
  id: 'acc-1',
  profileId,
  clanId: 'clan-1',
  displayName: 'Nguyễn Văn An',
  roles,
});
const head = person([{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }]);
const branchHead = person([{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-1' }]);
const technician = person([{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }], null);

const page = <T,>(items: T[]) => ({ items, nextCursor: null });

const joinRequest = {
  id: 'jr-1',
  requesterId: 'acc-9',
  kind: 'BY_CLAN_CODE',
  referenceCode: 'NGUYEN',
  relationKind: 'CHILD_OF',
  relativeName: null,
  relativeProfile: {
    id: 'p-3',
    fullName: 'Nguyễn Minh Quân',
    gender: 'MALE',
    generation: 3,
    branchId: 'br-1',
    status: 'ALIVE',
  },
  status: 'PENDING',
  createdAt: '2026-12-29T03:00:00.000Z',
  requester: { id: 'acc-9', accountCode: 'TV0009', displayName: 'Nguyễn Thảo Vy' },
  targetScope: { clanId: 'clan-1', branchId: 'br-1' },
} as unknown as genealogy.JoinRequestInboxItem;

const updateRequest = (id: string, extra: object = {}) =>
  ({
    id,
    clanId: 'clan-1',
    branchId: 'br-1',
    requesterId: 'acc-8',
    profileId: 'p-4',
    type: 'EDIT_PROFILE',
    status: 'PENDING',
    reason: `Lý do ${id}`,
    payload: {},
    messages: [],
    createdAt: '2026-12-20T03:00:00.000Z',
    ...extra,
  }) as unknown as ProfileUpdateRequestView;

const contribution = (id: string, extra: object = {}) =>
  ({
    id,
    amount: 500000,
    contributorName: 'Nguyễn Quốc Hưng',
    campaignName: 'Sửa nhà thờ',
    canReview: true,
    status: 'PENDING',
    createdAt: '2026-12-30T01:00:00.000Z',
    ...extra,
  }) as unknown as ContributionView;

const ticket = {
  id: 'st-1',
  title: 'Sai ngày mất của cụ Thịnh',
  category: 'PROFILE_CORRECTION',
  requesterName: 'Nguyễn Thị Lan',
  status: 'PENDING',
  createdAt: '2026-12-28T03:00:00.000Z',
} as unknown as SupportTicketView;

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="at">{`${pathname}${search}`}</output>;
}

function BadgeProbe() {
  const badge = useNavBadge();
  return (
    <>
      <output data-testid="work-badge">{badge({ to: '/work', label: 'Bàn việc' })?.text}</output>
      <output data-testid="support-badge">
        {badge({ to: '/support', label: 'Hỗ trợ' })?.ariaLabel}
      </output>
    </>
  );
}

function renderAt(path: string, user: Me) {
  session.user = user;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <BadgeProbe />
        <Routes>
          <Route path="/work" element={<WorkPage />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const at = () => screen.getByTestId('at').textContent;
const rows = () =>
  within(screen.getByRole('region', { name: 'Cần bạn xử lý' })).getAllByRole('listitem');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T03:00:00Z'));
  vi.spyOn(genealogy.genealogyApi, 'listJoinRequests').mockResolvedValue(page([joinRequest]));
  vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue(
    page([
      updateRequest('u-1'),
      updateRequest('u-own', { requesterId: 'acc-1' }),
      updateRequest('u-wait', {
        createdAt: '2026-12-01T03:00:00.000Z',
        messages: [
          {
            id: 'm-1',
            accountId: 'acc-1',
            content: '[Yêu cầu bổ sung] Gửi thêm ảnh',
            createdAt: '2026-12-02T03:00:00.000Z',
          },
        ],
      }),
    ]),
  );
  vi.spyOn(fundsApi, 'listContributions').mockResolvedValue(
    page([contribution('c-1'), contribution('c-locked', { canReview: false })]) as never,
  );
  vi.spyOn(supportApi, 'list').mockResolvedValue(page([ticket]) as never);
  vi.spyOn(eventsApi, 'listEvents').mockResolvedValue([]);
  vi.spyOn(genealogy, 'fetchAllBranches').mockResolvedValue([
    {
      id: 'br-1',
      name: 'Chi Trưởng',
      memberCount: 7,
      branchHead: { profileId: 'p-2', fullName: 'Nguyễn Quốc Hưng' },
    },
    { id: 'br-2', name: 'Chi Thứ', memberCount: 3, branchHead: null },
  ] as unknown as genealogy.BranchView[]);
  vi.spyOn(genealogy.genealogyApi, 'listAllProfiles').mockResolvedValue([]);
  vi.spyOn(genealogy.genealogyApi, 'getClanStats').mockResolvedValue({
    aliveCount: 9,
    deceasedCount: 3,
  } as genealogy.ClanStats);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setLanguage('vi');
});

describe('Bàn việc', () => {
  it('gộp bốn nguồn, cũ nhất trước, bỏ đề nghị của chính mình và khoản không được duyệt', async () => {
    renderAt('/work', head);
    await waitFor(() => expect(rows()).toHaveLength(5));
    const text = rows().map((row) => row.textContent ?? '');
    expect(text[0]).toContain('Lý do u-1');
    expect(text[0]).toContain('Chờ 10 ngày');
    expect(text[1]).toContain('Sai ngày mất của cụ Thịnh');
    expect(text[1]).toContain('2 ngày');
    expect(text[2]).toContain('Nguyễn Thảo Vy xin gia nhập');
    expect(text[2]).toContain('Hôm qua');
    expect(text[3]).toContain('Khai báo góp');
    expect(text[3]).toContain('Hôm nay');
    expect(text[4]).toContain('Lý do u-wait');
    expect(text[4]).toContain('Chờ người gửi');
    expect(document.body.textContent).not.toContain('Lý do u-own');

    expect(within(rows()[2]).getByRole('link').getAttribute('href')).toBe(
      '/join-requests?tab=requests&request=jr-1',
    );
    // Việc chờ người gửi không nằm trong số đếm.
    expect(screen.getByRole('button', { name: 'Tất cả 4' })).toBeTruthy();
    expect(screen.getByTestId('work-badge').textContent).toBe('4');
    expect(genealogy.genealogyApi.listJoinRequests).toHaveBeenCalledTimes(1);
    expect(supportApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'managed', status: 'PENDING' }),
    );
  });

  it('lọc theo loại và đổi thứ tự, ghi vào đường dẫn', async () => {
    renderAt('/work', head);
    fireEvent.click(await screen.findByRole('button', { name: 'Phả hệ 1' }));
    expect(at()).toBe('/work?type=genealogy');
    expect(rows()).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Tất cả 4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Việc cũ nhất trước' }));
    expect(at()).toBe('/work?sort=newest');
    expect(rows()[0].textContent).toContain('Khai báo góp');
    expect(rows()[4].textContent).toContain('Lý do u-wait');
  });

  it('một nguồn lỗi thì chỉ nguồn đó báo lỗi và thử lại được', async () => {
    const list = vi.mocked(fundsApi.listContributions);
    list.mockRejectedValueOnce(new Error('mạng'));
    renderAt('/work', head);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Chưa tải được việc đóng góp');
    await waitFor(() => expect(rows()).toHaveLength(4));

    fireEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('không còn việc thì nói rõ', async () => {
    vi.mocked(genealogy.genealogyApi.listJoinRequests).mockResolvedValue(page([]));
    vi.mocked(updateRequestsApi.listRequests).mockResolvedValue(page([]));
    vi.mocked(fundsApi.listContributions).mockResolvedValue(page([]) as never);
    vi.mocked(supportApi.list).mockResolvedValue(page([]) as never);
    renderAt('/work', head);
    expect(await screen.findByText('Không còn việc nào chờ bạn')).toBeTruthy();
    expect(screen.getByTestId('work-badge').textContent).toBe('');
  });

  it('Trưởng họ thấy số người theo chi và chi chưa có Trưởng chi; Trưởng chi thì không', async () => {
    renderAt('/work', head);
    const ring = await screen.findByRole('region', { name: 'Số người theo chi' });
    expect(within(ring).getByText('12')).toBeTruthy();
    expect(within(ring).getByText('Chưa thuộc chi')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Chi Thứ chưa có Trưởng chi' })).toBeTruthy();

    cleanup();
    vi.mocked(genealogy.genealogyApi.getClanStats).mockClear();
    renderAt('/work', branchHead);
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(screen.queryByRole('region', { name: 'Số người theo chi' })).toBeNull();
    expect(genealogy.genealogyApi.getClanStats).not.toHaveBeenCalled();
  });

  it('thành viên thường và kỹ thuật viên không vào được, không gọi hàng đợi', async () => {
    renderAt('/work', person([]));
    await waitFor(() => expect(at()).not.toContain('/work'));
    expect(genealogy.genealogyApi.listJoinRequests).not.toHaveBeenCalled();

    cleanup();
    renderAt('/work', technician);
    await waitFor(() => expect(at()).not.toContain('/work'));
    expect(genealogy.genealogyApi.listJoinRequests).not.toHaveBeenCalled();
    // Số trên mục Hỗ trợ của kỹ thuật viên lấy từ phiếu đã xác nhận.
    await waitFor(() =>
      expect(screen.getByTestId('support-badge').textContent).toBe('Hỗ trợ, 1 việc đang chờ'),
    );
    expect(supportApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'technical', status: 'CONFIRMED' }),
    );
  });

  it('bản tiếng Anh', async () => {
    setLanguage('en');
    renderAt('/work', head);
    expect(await screen.findByRole('heading', { name: 'Work queue' })).toBeTruthy();
    expect(await screen.findByText('Nguyễn Thảo Vy asks to join')).toBeTruthy();
    expect(screen.getByText('Waiting 10 days')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Joining 1' })).toBeTruthy();
  });
});
