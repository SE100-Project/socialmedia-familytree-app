import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { ApiError } from '../../lib/api';
import {
  genealogyApi,
  type BranchView,
  type MemberProfile,
} from '../../lib/genealogy-api';
import type { Me } from '../../lib/me';
import { BranchesPage } from './BranchesPage';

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
const BRANCH_1: BranchView = {
  id: 'br-1',
  clanId: CLAN_ID,
  name: 'Chi Trưởng',
  memberCount: 12,
  branchHead: {
    accountId: 'acc-head-1',
    profileId: 'prof-head-1',
    fullName: 'Nguyễn Quốc Hưng',
  },
};
const BRANCH_2: BranchView = {
  id: 'br-2',
  clanId: CLAN_ID,
  name: 'Chi Ba',
  memberCount: 5,
  branchHead: null,
};

const ALIVE_PROFILES: MemberProfile[] = [
  {
    id: 'prof-head-1',
    clanId: CLAN_ID,
    branchId: 'br-1',
    accountId: 'acc-head-1',
    hasAccount: true,
    fullName: 'Nguyễn Quốc Hưng',
    gender: 'MALE',
    bio: null,
    birthDate: '1970-02-10T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'prof-eligible',
    clanId: CLAN_ID,
    branchId: 'br-2',
    accountId: 'acc-phu',
    hasAccount: true,
    fullName: 'Nguyễn Văn Phú',
    gender: 'MALE',
    bio: null,
    birthDate: '1988-04-12T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 4,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'prof-no-account',
    clanId: CLAN_ID,
    branchId: 'br-2',
    accountId: null,
    hasAccount: false,
    fullName: 'Nguyễn Gia Bảo',
    gender: 'MALE',
    bio: null,
    birthDate: '2012-08-01T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

function makeUser(isHead: boolean): Me {
  return {
    id: isHead ? 'acc-clan-head' : 'acc-member',
    accountCode: isHead ? 'ACC00001' : 'ACC00009',
    displayName: isHead ? 'Nguyễn Minh Quân' : 'Nguyễn Minh Đức',
    profileId: isHead ? 'prof-clan-head' : 'prof-member',
    clanId: CLAN_ID,
    roles: isHead ? [{ type: 'CLAN_HEAD', clanId: CLAN_ID, branchId: null }] : [],
  };
}

function setupBaseMocks(branches: BranchView[] = [BRANCH_1, BRANCH_2]) {
  vi.spyOn(genealogyApi, 'getCurrentClan').mockResolvedValue({
    id: CLAN_ID,
    clanCode: 'CLAN-NGUYEN',
    name: 'Dòng họ Nguyễn',
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
    items: branches,
    nextCursor: null,
  });
  vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
    items: ALIVE_PROFILES,
    nextCursor: null,
  });
}

function renderBranches(initialEntry = '/branches') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <BranchesPage />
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

describe('BranchesPage — Chi và Trưởng chi', () => {
  it('tạo chi mới và báo lỗi trùng tên ngay trong hộp thoại', async () => {
    session.user = makeUser(true);
    setupBaseMocks();
    const createSpy = vi
      .spyOn(genealogyApi, 'createBranch')
      .mockRejectedValueOnce(new ApiError('Chi "Chi Ba" đã tồn tại trong dòng họ', 409))
      .mockResolvedValueOnce({
        id: 'br-4',
        clanId: CLAN_ID,
        name: 'Chi Tư',
        memberCount: 0,
        branchHead: null,
      });

    renderBranches();
    await screen.findByText('Chi Trưởng');

    fireEvent.click(screen.getByRole('button', { name: /Tạo chi mới/i }));
    const input = await screen.findByLabelText(/Tên chi/i);

    // Trùng tên -> hiện lỗi trong hộp thoại
    fireEvent.change(input, { target: { value: 'Chi Ba' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo chi' }));
    expect(await screen.findByText('Chi "Chi Ba" đã tồn tại trong dòng họ')).toBeTruthy();

    // Đổi tên hợp lệ -> tạo thành công
    fireEvent.change(input, { target: { value: 'Chi Tư' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo chi' }));
    await waitFor(() => expect(createSpy).toHaveBeenLastCalledWith('Chi Tư'));
  });

  it('chỉ định Trưởng chi gửi đúng branchHeadProfileId và khóa người chưa có tài khoản', async () => {
    session.user = makeUser(true);
    setupBaseMocks();
    const updateSpy = vi.spyOn(genealogyApi, 'updateBranch').mockResolvedValue({
      ...BRANCH_2,
      branchHead: {
        accountId: 'acc-phu',
        profileId: 'prof-eligible',
        fullName: 'Nguyễn Văn Phú',
      },
    });

    renderBranches();
    await screen.findByText('Chi Ba');

    fireEvent.click(screen.getByRole('button', { name: /Chỉ định Trưởng chi/i }));
    await screen.findByRole('dialog', { name: 'Chọn Trưởng chi cho Chi Ba' });

    const eligibleOption = await screen.findByRole('radio', { name: /Nguyễn Văn Phú/i });
    const noAccountOption = screen.getByRole('radio', { name: /Nguyễn Gia Bảo/i });
    expect(noAccountOption.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Chưa có tài khoản')).toBeTruthy();

    fireEvent.click(eligibleOption);
    const submitBtn = screen.getByRole('button', { name: 'Chỉ định Văn Phú' });
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('br-2', { branchHeadProfileId: 'prof-eligible' }),
    );
  });

  it('giữ ô nhận Tab cho ứng viên chọn được đầu tiên khi ứng viên đang chọn bị lọc mất', async () => {
    session.user = makeUser(true);
    setupBaseMocks();
    const secondEligible: MemberProfile = {
      id: 'prof-eligible-2',
      clanId: CLAN_ID,
      branchId: 'br-2',
      accountId: 'acc-loc',
      hasAccount: true,
      fullName: 'Nguyễn Văn Lộc',
      gender: 'MALE',
      bio: null,
      birthDate: '1991-09-20T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 4,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [...ALIVE_PROFILES, secondEligible],
      nextCursor: null,
    });

    renderBranches();
    await screen.findByText('Chi Ba');

    fireEvent.click(screen.getByRole('button', { name: /Chỉ định Trưởng chi/i }));
    await screen.findByRole('dialog', { name: 'Chọn Trưởng chi cho Chi Ba' });

    const phuOption = await screen.findByRole('radio', { name: /Nguyễn Văn Phú/i });
    const locOption = screen.getByRole('radio', { name: /Nguyễn Văn Lộc/i });

    fireEvent.click(phuOption);
    expect(phuOption.tabIndex).toBe(0);
    expect(locOption.tabIndex).toBe(-1);

    const searchInput = screen.getByLabelText('Tìm theo tên hoặc đời');
    fireEvent.change(searchInput, { target: { value: 'Lộc' } });

    expect(screen.queryByRole('radio', { name: /Nguyễn Văn Phú/i })).toBeNull();
    const filteredLoc = screen.getByRole('radio', { name: /Nguyễn Văn Lộc/i });
    expect(filteredLoc.tabIndex).toBe(0);
    expect(filteredLoc.getAttribute('aria-checked')).toBe('false');

    fireEvent.change(searchInput, { target: { value: '' } });
    expect(screen.getByRole('radio', { name: /Nguyễn Văn Phú/i }).tabIndex).toBe(0);
    expect(screen.getByRole('radio', { name: /Nguyễn Văn Lộc/i }).tabIndex).toBe(-1);
  });

  it('thôi giao Trưởng chi gửi branchHeadProfileId: null sau khi xác nhận', async () => {
    session.user = makeUser(true);
    setupBaseMocks();
    const updateSpy = vi.spyOn(genealogyApi, 'updateBranch').mockResolvedValue({
      ...BRANCH_1,
      branchHead: null,
    });

    renderBranches();
    await screen.findByText('Chi Trưởng');

    fireEvent.click(screen.getByRole('button', { name: 'Thao tác cho Chi Trưởng' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Thôi giao Trưởng chi' }));
    await screen.findByRole('dialog', { name: 'Thôi giao Trưởng chi?' });
    expect(
      screen.getByText('Nguyễn Quốc Hưng sẽ thôi làm Trưởng Chi Trưởng.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Thôi giao Trưởng chi' }));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('br-1', { branchHeadProfileId: null }),
    );
  });

  it('người thường thấy tiêu đề Chi phái và không thấy các nút quản lý', async () => {
    session.user = makeUser(false);
    setupBaseMocks();

    renderBranches();
    expect(await screen.findByRole('heading', { name: 'Chi phái' })).toBeTruthy();
    await screen.findByText('Chi Trưởng');

    expect(screen.queryByRole('button', { name: /Tạo chi mới/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Chỉ định Trưởng chi/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Đổi Trưởng chi/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Thao tác cho/i })).toBeNull();
  });
});
