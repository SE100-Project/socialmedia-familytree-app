import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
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

function renderProfilesPage(initialEntry = '/profiles') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/profiles" element={<ProfilesPage />} />
            <Route path="/update-requests/new" element={<div>Trang gửi đề nghị mới</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ProfilesPage', () => {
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
    vi.spyOn(genealogyApi, 'getClanStats').mockResolvedValue({
      clanId: 'clan-1',
      totalProfiles: 2,
      aliveCount: 1,
      deceasedCount: 0,
      removedCount: 1,
      branchCount: 1,
      relationshipCount: 0,
      maxGeneration: 5,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('gắn nhãn htmlFor/id cho 4 ô lọc và ẩn tên cũ, năm sinh của hồ sơ REMOVED (BR-13)', async () => {
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
      items: [
        makeProfile({ id: 'p-1', fullName: 'Nguyễn Văn An', status: 'ALIVE' }),
        makeProfile({
          id: 'p-2',
          fullName: 'Tên Nhạy Cảm Cũ',
          birthDate: '1975-06-15T00:00:00.000Z',
          status: 'REMOVED',
        }),
      ],
      nextCursor: null,
    });

    renderProfilesPage();

    expect(screen.getByLabelText('Tìm theo họ tên').id).toBe('profile-search-filter');
    expect(screen.getByLabelText('Chi').id).toBe('profile-branch-filter');
    expect(screen.getByLabelText('Đời').id).toBe('profile-generation-filter');
    expect(screen.getByLabelText('Tình trạng').id).toBe('profile-status-filter');

    await waitFor(() => expect(screen.getByText('Nguyễn Văn An')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Khuyết danh' })).toBeTruthy();
    expect(screen.queryByText(/Tên cũ:/)).toBeNull();
    expect(screen.queryByText(/Tên Nhạy Cảm Cũ/)).toBeNull();
    expect(screen.queryByText(/1975/)).toBeNull();

    const table = screen.getByRole('table');
    expect(table.getAttribute('role')).toBe('table');
    expect(table.querySelector('thead')?.getAttribute('role')).toBe('rowgroup');
    expect(table.querySelector('tbody')?.getAttribute('role')).toBe('rowgroup');
    expect(table.querySelector('thead th')?.getAttribute('role')).toBe('columnheader');
    expect(table.querySelector('tbody td')?.getAttribute('role')).toBe('cell');
  });

  it('phân trang cursor bằng nút Xem thêm và giữ nguyên limit 50 + AbortSignal', async () => {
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

    await screen.findByText('Người Trang 1');
    const loadMoreBtn = screen.getByRole('button', { name: 'Xem thêm' });
    fireEvent.click(loadMoreBtn);

    await screen.findByText('Người Trang 2');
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

  it('?new=1 chuyển sang trang gửi đề nghị bổ sung người thân', async () => {
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({ items: [], nextCursor: null });
    renderProfilesPage('/profiles?new=1');
    expect(await screen.findByText('Trang gửi đề nghị mới')).toBeTruthy();
  });
});
