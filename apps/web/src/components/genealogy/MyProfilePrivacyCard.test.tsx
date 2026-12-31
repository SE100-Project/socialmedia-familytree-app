// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../ui';
import * as meModule from '../../lib/me';
import { profileDetailApi, type ProfileDetailView } from '../../lib/profile-detail-api';
import { MyProfilePrivacyCard } from './MyProfilePrivacyCard';

const sampleDetail: ProfileDetailView = {
  id: 'prof-1',
  displayName: 'Nguyễn Phúc Hải',
  status: 'ALIVE',
  isAnonymous: false,
  isOwner: true,
  gender: 'MALE',
  generation: 3,
  branchId: 'b-1',
  branchName: 'Chi Trưởng',
  birthDate: '1980-05-10T00:00:00.000Z',
  deathDate: null,
  deathCalendar: null,
  bio: 'Kỹ sư xây dựng',
  hometown: 'Hải Phòng',
  version: 2,
  hasAccount: true,
  contact: {
    phone: { state: 'VISIBLE', value: '0901000001', scope: 'BRANCH', hiddenMessage: null },
    email: { state: 'VISIBLE', value: 'hai@giapha.vn', scope: 'BRANCH', hiddenMessage: null },
    address: { state: 'VISIBLE', value: 'Hà Nội', scope: 'PRIVATE', hiddenMessage: null },
  },
  relations: { parents: [], spouses: [], children: [] },
  events: [],
};

describe('MyProfilePrivacyCard (F2-05)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(meModule, 'useMe').mockReturnValue({
      user: {
        id: 'acc-1',
        accountCode: 'ACC00001',
        phone: '0901000001',
        email: 'hai@giapha.vn',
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
  });

  afterEach(() => {
    cleanup();
  });

  it('tải đúng dữ liệu hồ sơ và cài đặt riêng tư, cho phép lưu PATCH /profiles/me và PUT /profiles/me/privacy', async () => {
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockResolvedValue({
      profileId: 'prof-1',
      phoneScope: 'BRANCH',
      addressScope: 'PRIVATE',
      emailScope: 'BRANCH',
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
        addressScope: 'CLAN',
        emailScope: 'BRANCH',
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
        <MemoryRouter>
          <ToastProvider>
            <MyProfilePrivacyCard />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect((screen.getByLabelText('Số điện thoại liên hệ') as HTMLInputElement).value).toBe(
        '0901000001',
      ),
    );

    fireEvent.change(screen.getByLabelText('Địa chỉ hiện tại', { selector: 'input' }), {
      target: { value: 'Quận 1, TP.HCM' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu hồ sơ cá nhân' }));

    await waitFor(() =>
      expect(updateProfileSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: 2,
          address: 'Quận 1, TP.HCM',
        }),
      ),
    );

    fireEvent.change(screen.getByLabelText('Phạm vi hiển thị Số điện thoại'), {
      target: { value: 'PRIVATE' },
    });
    fireEvent.change(screen.getByLabelText('Phạm vi hiển thị Địa chỉ hiện tại'), {
      target: { value: 'CLAN' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cài đặt riêng tư' }));

    await waitFor(() =>
      expect(updatePrivacySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneScope: 'PRIVATE',
          addressScope: 'CLAN',
        }),
      ),
    );
  });
});
