// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { feedApi } from '../lib/feed-api';
import { genealogyApi } from '../lib/genealogy-api';
import * as meModule from '../lib/me';
import { profileDetailApi, type ProfileDetailView } from '../lib/profile-detail-api';
import { ProfilePage } from './ProfilePage';

const sampleDetail: ProfileDetailView = {
  id: 'prof-1',
  displayName: 'Nguyễn Minh Đức',
  status: 'ALIVE',
  isAnonymous: false,
  isOwner: true,
  gender: 'MALE',
  generation: 4,
  branchId: 'b-1',
  branchName: 'Chi Trưởng',
  birthDate: '1995-04-12T00:00:00.000Z',
  deathDate: null,
  deathCalendar: null,
  bio: 'Kỹ sư xây dựng, thích đá bóng và chụp ảnh.',
  hometown: 'Đặng Giang, Hà Nội',
  version: 2,
  hasAccount: true,
  contact: {
    phone: { state: 'VISIBLE', value: '0912 345 678', scope: 'BRANCH', hiddenMessage: null },
    email: { state: 'VISIBLE', value: 'minhduc@example.com', scope: 'PRIVATE', hiddenMessage: null },
    address: { state: 'VISIBLE', value: 'Cầu Giấy, Hà Nội', scope: 'BRANCH', hiddenMessage: null },
  },
  relations: {
    parents: [],
    spouses: [
      {
        id: 'prof-spouse',
        displayName: 'Vũ Mai Linh',
        status: 'ALIVE',
        isAnonymous: false,
        generation: 4,
        branchName: 'Chi Trưởng',
      },
    ],
    children: [],
  },
  events: [],
};

describe('ProfilePage (C46 / C14 / C15 — Men Lam & F2-05)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(meModule, 'useMe').mockReturnValue({
      user: {
        id: 'acc-1',
        accountCode: 'ACC00001',
        phone: '0912345678',
        email: 'minhduc@example.com',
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
    vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(feedApi, 'listPosts').mockResolvedValue({ items: [], nextCursor: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('hiển thị C46 Giới thiệu, mở ngăn kéo C15 và lưu thay đổi liên hệ + quyền riêng tư', async () => {
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockResolvedValue({
      profileId: 'prof-1',
      phoneScope: 'BRANCH',
      emailScope: 'PRIVATE',
      addressScope: 'BRANCH',
      hometownScope: 'CLAN',
      birthDateScope: 'CLAN',
      bioScope: 'CLAN',
      avatarScope: 'CLAN',
      updatedAt: null,
    });
    const updateProfileSpy = vi
      .spyOn(profileDetailApi, 'updateMyProfile')
      .mockResolvedValue({ ...sampleDetail, version: 3 });
    const updatePrivacySpy = vi
      .spyOn(profileDetailApi, 'updateMyPrivacySettings')
      .mockResolvedValue({
        profileId: 'prof-1',
        phoneScope: 'PRIVATE',
        emailScope: 'PRIVATE',
        addressScope: 'CLAN',
        hometownScope: 'CLAN',
        birthDateScope: 'CLAN',
        bioScope: 'CLAN',
        avatarScope: 'CLAN',
        updatedAt: new Date().toISOString(),
      });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/profile']}>
            <Routes>
              <Route path="/profile" element={<ProfilePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Nguyễn Minh Đức' })).toBeTruthy());
    expect(screen.getByText('Kết hôn với Vũ Mai Linh')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Bài viết' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'Giới thiệu' }));
    fireEvent.click(screen.getByRole('button', { name: /Sửa liên hệ và quyền xem/i }));

    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Liên hệ và quyền riêng tư' })).toBeTruthy(),
    );

    const phoneRadioGroup = screen.getByRole('radiogroup', { name: 'Phạm vi Điện thoại' });
    fireEvent.click(
      phoneRadioGroup.querySelector('button:first-child') as HTMLButtonElement,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => expect(updateProfileSpy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(updatePrivacySpy).toHaveBeenCalledWith(
        expect.objectContaining({ phoneScope: 'PRIVATE' }),
      ),
    );
  });
});
