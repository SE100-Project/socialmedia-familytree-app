import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../lib/me';
import { profileDetailApi, type ProfileDetailView } from '../../lib/profile-detail-api';
import { ToastProvider } from '../ui';
import { ProfileDetailDrawer } from './ProfileDetailDrawer';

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

function makeDetail(overrides: Partial<ProfileDetailView> = {}): ProfileDetailView {
  return {
    id: 'prof-target',
    displayName: 'Nguyễn Quốc Hưng',
    status: 'ALIVE',
    isAnonymous: false,
    isOwner: false,
    gender: 'MALE',
    generation: 3,
    branchId: 'br-1',
    branchName: 'Chi Trưởng',
    birthDate: '1970-05-12T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    bio: 'Dạy học 30 năm ở trường làng.',
    hometown: 'Đặng Giang, Hà Nội',
    hasAccount: true,
    contact: {
      phone: { state: 'VISIBLE', value: '0901000002', scope: 'BRANCH', hiddenMessage: null },
      address: {
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        scope: null,
        hiddenMessage: 'Đã ẩn theo cài đặt riêng tư (Chỉ thành viên cùng chi mới xem được)',
      },
    },
    relations: {
      parents: [
        {
          id: 'prof-parent',
          displayName: 'Nguyễn Phúc Thịnh',
          status: 'DECEASED',
          isAnonymous: false,
          generation: 2,
          branchName: 'Chi Trưởng',
        },
      ],
      spouses: [],
      children: [],
    },
    events: [],
    ...overrides,
  };
}

function renderDrawer(
  profileId: string | null,
  onClose = vi.fn(),
  onNavigateProfile = vi.fn(),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/profiles']}>
          <Routes>
            <Route
              path="/profiles"
              element={
                <ProfileDetailDrawer
                  profileId={profileId}
                  onClose={onClose}
                  onNavigateProfile={onNavigateProfile}
                />
              }
            />
            <Route path="/profile/:profileId" element={<div>Trang cá nhân</div>} />
            <Route path="/update-requests/new" element={<div>Trang đề nghị</div>} />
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

describe('ProfileDetailDrawer', () => {
  it('hiển thị thông tin, ẩn trường trống, hiện Không công khai cho trường riêng tư và điều hướng người thân', async () => {
    session.user = {
      id: 'acc-viewer',
      profileId: 'prof-viewer',
      clanId: CLAN_ID,
      roles: [],
    };
    const onNavigate = vi.fn();
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(makeDetail());

    renderDrawer('prof-target', vi.fn(), onNavigate);

    const dialog = await screen.findByRole('dialog', { name: 'Nguyễn Quốc Hưng' });
    expect(dialog).toBeTruthy();
    expect(screen.getByText('Đời 3, Chi Trưởng')).toBeTruthy();
    expect(screen.getByText('0901000002')).toBeTruthy();
    expect(screen.getByText('Không công khai')).toBeTruthy();
    // Không phải hồ sơ của mình -> không hiện nhãn phạm vi "Trong chi"
    expect(screen.queryByText('Trong chi')).toBeNull();
    // Không có sự kiện -> ẩn mục Sự kiện
    expect(screen.queryByText('Sự kiện')).toBeNull();
    // Có tài khoản -> hiện nút Mở trang cá nhân
    expect(screen.getByRole('button', { name: 'Mở trang cá nhân' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Nguyễn Phúc Thịnh/i }));
    expect(onNavigate).toHaveBeenCalledWith('prof-parent');
  });

  it('ẩn nút Mở trang cá nhân khi hồ sơ chưa có tài khoản và ẩn Đề nghị ẩn hồ sơ với chính Trưởng họ', async () => {
    session.user = {
      id: 'acc-head',
      profileId: 'prof-head',
      clanId: CLAN_ID,
      roles: [{ type: 'CLAN_HEAD', clanId: CLAN_ID, branchId: null }],
    };

    // 1. Hồ sơ người khác chưa có tài khoản
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValueOnce(
      makeDetail({ id: 'prof-no-acc', hasAccount: false, isOwner: false }),
    );
    const { unmount } = renderDrawer('prof-no-acc');
    await screen.findByRole('dialog', { name: 'Nguyễn Quốc Hưng' });
    expect(screen.queryByRole('button', { name: 'Mở trang cá nhân' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Đề nghị sửa' })).toBeTruthy();
    unmount();

    // 2. Hồ sơ của chính Trưởng họ -> hiện "Trang cá nhân của tôi", phạm vi "Trong chi", ẩn "Đề nghị ẩn hồ sơ"
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValueOnce(
      makeDetail({ id: 'prof-head', isOwner: true, hasAccount: true }),
    );
    renderDrawer('prof-head');
    await screen.findByRole('dialog', { name: 'Nguyễn Quốc Hưng' });
    expect(screen.getByRole('button', { name: 'Trang cá nhân của tôi' })).toBeTruthy();
    expect(screen.getByText('Trong chi')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Thao tác khác' }));
    expect(await screen.findByRole('menuitem', { name: 'Thêm con' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Đề nghị ẩn hồ sơ' })).toBeNull();
  });

  it('hồ sơ khuyết danh thay mục thông tin bằng câu đã ẩn, vẫn hiện người thân và ẩn chân', async () => {
    session.user = {
      id: 'acc-viewer',
      profileId: 'prof-viewer',
      clanId: CLAN_ID,
      roles: [],
    };
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(
      makeDetail({
        displayName: 'Khuyết danh',
        status: 'REMOVED',
        isAnonymous: true,
        hasAccount: false,
      }),
    );

    renderDrawer('prof-removed');
    await screen.findByRole('dialog', { name: 'Khuyết danh' });
    expect(screen.getByText('Thông tin người này đã được ẩn.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Nguyễn Phúc Thịnh/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đề nghị sửa' })).toBeNull();
  });

  it('ghi Đã ly hôn ở người thân và có mục Cập nhật hôn nhân trong menu', async () => {
    const spouse = {
      id: 'prof-ex',
      displayName: 'Trịnh Thu Nga',
      status: 'ALIVE' as const,
      isAnonymous: false,
      isDivorced: true,
      generation: 3,
      branchName: null,
    };
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(
      makeDetail({ relations: { parents: [], spouses: [spouse], children: [] } }),
    );
    renderDrawer('prof-target');
    await screen.findByRole('dialog', { name: 'Nguyễn Quốc Hưng' });
    expect(screen.getByText('Đã ly hôn, đời 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thao tác khác' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cập nhật hôn nhân' }));
    expect(await screen.findByText('Trang đề nghị')).toBeTruthy();
  });

  it('đóng ngăn kéo khi nhấn chuột xuống lớp phủ và giữ nguyên khi nhấn trong khung', async () => {
    session.user = {
      id: 'acc-viewer',
      profileId: 'prof-viewer',
      clanId: CLAN_ID,
      roles: [],
    };
    const onClose = vi.fn();
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(makeDetail());

    renderDrawer('prof-target', onClose);
    const dialog = await screen.findByRole('dialog', { name: 'Nguyễn Quốc Hưng' });
    const backdrop = dialog.parentElement!;

    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
