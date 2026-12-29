import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { getTodayVietnamDateKey } from '../../lib/date';
import { genealogyApi, type MemberProfile } from '../../lib/genealogy-api';
import * as meModule from '../../lib/me';
import { ProfilesPage } from './ProfilesPage';

function makeProfile(overrides: Partial<MemberProfile> = {}): MemberProfile {
  return {
    id: 'prof-1',
    clanId: 'clan-1',
    branchId: 'br-1',
    fullName: 'Nguyễn Văn An',
    gender: 'MALE',
    bio: null,
    birthDate: '1990-01-01T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderProfilesPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/profiles']}>
          <ProfilesPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ProfilesPage (PR 5B)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(meModule, 'useMe').mockReturnValue({
      user: {
        id: 'acc-1',
        accountCode: 'ACC00001',
        phone: '0901000001',
        email: null,
        status: 'ACTIVE',
        profileId: 'prof-1',
        clanId: 'clan-1',
        roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
      },
      loading: false,
      loggingOut: false,
      refreshMe: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
    } as unknown as ReturnType<typeof meModule.useMe>);
    vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
      items: [{ id: 'br-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 2, branchHead: null }],
      nextCursor: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('gắn nhãn htmlFor/id cho 3 ô lọc và ẩn tên cũ của hồ sơ REMOVED (BR-13)', async () => {
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [
        makeProfile({ id: 'p-1', fullName: 'Nguyễn Văn An', status: 'ALIVE' }),
        makeProfile({ id: 'p-2', fullName: 'Tên Nhạy Cảm Cũ', status: 'REMOVED' }),
      ],
      nextCursor: null,
    });

    renderProfilesPage();

    expect(screen.getByLabelText('Tìm theo họ tên').id).toBe('profile-search-filter');
    expect(screen.getByLabelText('Lọc theo chi').id).toBe('profile-branch-filter');
    expect(screen.getByLabelText('Trạng thái').id).toBe('profile-status-filter');

    await waitFor(() => expect(screen.getByText('Nguyễn Văn An')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Khuyết danh' })).toBeTruthy();
    expect(screen.queryByText(/Tên cũ:/)).toBeNull();
    expect(screen.queryByText(/Tên Nhạy Cảm Cũ/)).toBeNull();
  });

  it('phân trang cursor bằng nút Tải thêm hồ sơ và dùng max ngày giờ Việt Nam', async () => {
    const listSpy = vi
      .spyOn(genealogyApi, 'listProfiles')
      .mockResolvedValueOnce({
        items: [makeProfile({ id: 'p-1', fullName: 'Người Trang 1' })],
        nextCursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        items: [makeProfile({ id: 'p-2', fullName: 'Người Trang 2' })],
        nextCursor: null,
      });

    renderProfilesPage();

    await waitFor(() => expect(screen.getByText('Người Trang 1')).toBeTruthy());
    const loadMoreBtn = screen.getByRole('button', { name: 'Tải thêm hồ sơ' });
    fireEvent.click(loadMoreBtn);

    await waitFor(() => expect(screen.getByText('Người Trang 2')).toBeTruthy());
    expect(listSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ limit: 50, cursor: undefined }),
      expect.any(AbortSignal),
    );
    expect(listSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ limit: 50, cursor: 'cursor-2' }),
      expect.any(AbortSignal),
    );

    // Mở modal ghi nhận qua đời để kiểm tra thuộc tính max theo giờ VN
    fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận qua đời Người Trang 1' }));
    const dateInput = screen.getByLabelText(/Ngày mất/i) as HTMLInputElement;
    expect(dateInput.max).toBe(getTodayVietnamDateKey());
  });

  it('debounce ô tìm kiếm 250ms trước khi gọi API và truyền AbortSignal', async () => {
    const listSpy = vi
      .spyOn(genealogyApi, 'listProfiles')
      .mockResolvedValue({ items: [], nextCursor: null });

    renderProfilesPage();
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(1));

    const searchInput = screen.getByLabelText('Tìm theo họ tên');
    fireEvent.change(searchInput, { target: { value: 'N' } });
    fireEvent.change(searchInput, { target: { value: 'Ng' } });
    fireEvent.change(searchInput, { target: { value: 'Nguyễn' } });

    // Chưa hết 250ms -> chưa bắn thêm request
    expect(listSpy).toHaveBeenCalledTimes(1);

    await waitFor(
      () => {
        expect(listSpy).toHaveBeenCalledTimes(2);
      },
      { timeout: 1000 },
    );

    expect(listSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 50, search: 'Nguyễn' }),
      expect.any(AbortSignal),
    );
  });
});
