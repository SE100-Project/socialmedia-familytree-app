// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { feedApi, type FeedPostView } from '../lib/feed-api';
import { genealogyApi } from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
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
    vi.spyOn(genealogyApi, 'getClanStats').mockResolvedValue({
      clanId: 'clan-1',
      totalProfiles: 120,
      aliveCount: 100,
      deceasedCount: 18,
      removedCount: 2,
      branchCount: 3,
      relationshipCount: 140,
      maxGeneration: 5,
    });
    vi.spyOn(feedApi, 'listPosts').mockResolvedValue({ items: [], nextCursor: null });
  });

  afterEach(() => {
    cleanup();
    setLanguage('vi');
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

    // Chỉ đổi quyền riêng tư (không sửa trường hồ sơ) -> không gọi PATCH /profiles/me thừa
    await waitFor(() =>
      expect(updatePrivacySpy).toHaveBeenCalledWith(
        expect.objectContaining({ phoneScope: 'PRIVATE' }),
      ),
    );
    expect(updateProfileSpy).not.toHaveBeenCalled();
  });

  it('khi GET /profiles/me/privacy lỗi: hiện lỗi, khóa nút Lưu và không ghi đè quyền riêng tư bằng mặc định', async () => {
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockRejectedValue(
      new Error('Mất kết nối máy chủ'),
    );
    const updatePrivacySpy = vi.spyOn(profileDetailApi, 'updateMyPrivacySettings');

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
    fireEvent.click(screen.getByRole('button', { name: /Sửa trang/i }));

    await waitFor(() => expect(screen.getByText('Mất kết nối máy chủ')).toBeTruthy());
    const saveBtn = screen.getByRole('button', { name: 'Lưu thay đổi' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    fireEvent.click(saveBtn);
    expect(updatePrivacySpy).not.toHaveBeenCalled();
  });

  it('chuẩn hóa SĐT có dấu cách trước khi gửi PATCH /profiles/me và báo lỗi khi tải bài viết thất bại', async () => {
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
    vi.spyOn(feedApi, 'listPosts').mockRejectedValue(new Error('Lỗi tải bài viết'));
    const updateProfileSpy = vi
      .spyOn(profileDetailApi, 'updateMyProfile')
      .mockResolvedValue({ ...sampleDetail, version: 3 });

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

    await waitFor(() => expect(screen.getByText('Lỗi tải bài viết')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Sửa trang/i }));
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Liên hệ và quyền riêng tư' })).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText('Số điện thoại'), {
      target: { value: '0988 111 222' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() =>
      expect(updateProfileSpy).toHaveBeenCalledWith(
        expect.objectContaining({ expectedVersion: 2, phone: '0988111222' }),
      ),
    );
  });

  it('tab Ảnh chỉ hiện ảnh của đúng người đang xem', async () => {
    const ownPost: FeedPostView = {
      id: 'p-own',
      clanId: 'clan-1',
      branchId: 'b-1',
      branchName: 'Chi Trưởng',
      scope: 'TOAN_HO',
      category: 'KY_NIEM_GIA_DINH',
      authorId: 'acc-1',
      authorName: 'Nguyễn Minh Đức',
      author: {
        id: 'acc-1',
        profileId: 'prof-1',
        displayName: 'Nguyễn Minh Đức',
        isAnonymous: false,
        branchId: 'b-1',
        generation: 4,
        avatarUrl: null,
      },
      content: 'Ảnh đi Hạ Long của Đức',
      pinned: false,
      official: false,
      createdAt: '2026-12-20T08:00:00.000Z',
      reactionCount: 0,
      reactionCounts: {},
      myReaction: null,
      commentCount: 0,
      media: [
        {
          id: 'm-1',
          postId: 'p-own',
          mediaAssetId: 'a-1',
          kind: 'IMAGE',
          fileName: 'ha-long.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
          width: 800,
          height: 600,
          durationSec: null,
          sortOrder: 0,
          caption: 'Ảnh Hạ Long của Đức',
          url: 'https://cdn.example.test/duc.jpg',
          thumbnailUrl: 'https://cdn.example.test/duc-thumb.jpg',
          expiresInSeconds: 1800,
          createdAt: '2026-12-20T08:00:00.000Z',
        },
      ],
      mediaCount: 1,
    };
    const otherPost: FeedPostView = {
      ...ownPost,
      id: 'p-other',
      authorId: 'acc-2',
      authorName: 'Trần Thu Hà',
      author: {
        id: 'acc-2',
        profileId: 'prof-2',
        displayName: 'Trần Thu Hà',
        isAnonymous: false,
        branchId: 'b-1',
        generation: 3,
        avatarUrl: null,
      },
      content: 'Ảnh của người khác',
      media: [
        {
          ...ownPost.media![0],
          id: 'm-2',
          postId: 'p-other',
          caption: 'Ảnh của Hà',
          url: 'https://cdn.example.test/ha.jpg',
          thumbnailUrl: 'https://cdn.example.test/ha-thumb.jpg',
        },
      ],
    };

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
    vi.spyOn(feedApi, 'listPosts').mockResolvedValue({
      items: [ownPost, otherPost],
      nextCursor: null,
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
    fireEvent.click(screen.getByRole('tab', { name: 'Ảnh' }));

    await waitFor(() => {
      const imgs = Array.from(document.querySelectorAll('.pf-photos-grid img'));
      expect(imgs).toHaveLength(1);
      expect(imgs[0]?.getAttribute('src')).toBe('https://cdn.example.test/duc-thumb.jpg');
    });
  });

  it('chuyển sang kiểu xem Lưới hiển thị bài viết dạng ô lưới', async () => {
    const samplePost: FeedPostView = {
      id: 'p-grid-1',
      clanId: 'clan-1',
      branchId: 'b-1',
      branchName: 'Chi Trưởng',
      scope: 'TOAN_HO',
      category: 'KY_NIEM_GIA_DINH',
      authorId: 'acc-1',
      authorName: 'Nguyễn Minh Đức',
      author: {
        id: 'acc-1',
        profileId: 'prof-1',
        displayName: 'Nguyễn Minh Đức',
        isAnonymous: false,
        branchId: 'b-1',
        generation: 4,
        avatarUrl: null,
      },
      content: 'Bài viết dạng lưới không ảnh',
      pinned: false,
      official: false,
      createdAt: '2026-12-20T08:00:00.000Z',
      reactionCount: 0,
      reactionCounts: {},
      myReaction: null,
      commentCount: 0,
      media: [],
      mediaCount: 0,
    };

    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockResolvedValue({
      profileId: 'prof-1',
      phoneScope: 'CLAN',
      emailScope: 'CLAN',
      addressScope: 'CLAN',
      hometownScope: 'CLAN',
      birthDateScope: 'CLAN',
      bioScope: 'CLAN',
      avatarScope: 'CLAN',
      updatedAt: null,
    });
    vi.spyOn(feedApi, 'listPosts').mockResolvedValue({ items: [samplePost], nextCursor: null });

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

    await waitFor(() => expect(screen.getByText('Bài viết dạng lưới không ảnh')).toBeTruthy());
    const gridBtn = screen.getByRole('button', { name: 'Lưới' });
    fireEvent.click(gridBtn);

    expect(gridBtn.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.pf-posts-grid')).not.toBeNull();
    expect(screen.getByText('Bài viết dạng lưới không ảnh')).toBeTruthy();
  });

  it('bật xem như người trong họ hiện Đang ẩn: số điện thoại, ẩn nút Sửa trang, thoát thì có lại', async () => {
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

    await waitFor(() => expect(screen.getByRole('button', { name: /Sửa trang/i })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Xem trang như người trong họ' }));

    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Đang ẩn: số điện thoại'),
    );
    expect(screen.queryByRole('button', { name: /Sửa trang/i })).toBeNull();
    expect(screen.queryByText('0912 345 678')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Thoát chế độ xem' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Sửa trang/i })).toBeTruthy());
    expect(screen.getByText('0912 345 678')).toBeTruthy();
  });

  it('trang người khác bỏ hẳn các hàng bị ẩn theo quyền riêng tư', async () => {
    const otherDetail: ProfileDetailView = {
      ...sampleDetail,
      id: 'prof-other',
      displayName: 'Nguyễn Quốc Hưng',
      isOwner: false,
      bio: 'Thầy giáo về hưu',
      contact: {
        phone: {
          state: 'HIDDEN_BY_PRIVACY',
          value: null,
          scope: null,
          hiddenMessage: 'Đã ẩn theo cài đặt riêng tư',
        },
        email: {
          state: 'HIDDEN_BY_PRIVACY',
          value: null,
          scope: null,
          hiddenMessage: 'Đã ẩn theo cài đặt riêng tư',
        },
        address: { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null },
      },
    };
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(otherDetail);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/profile/prof-other']}>
            <Routes>
              <Route path="/profile/:profileId" element={<ProfilePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Nguyễn Quốc Hưng' })).toBeTruthy());
    expect(screen.queryByText(/Đã ẩn theo cài đặt riêng tư/i)).toBeNull();
    expect(screen.queryByText('Chưa cập nhật')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Giới thiệu' }));
    expect(screen.queryByText('Liên hệ')).toBeNull();
    expect(screen.queryByText(/Đã ẩn theo cài đặt riêng tư/i)).toBeNull();
  });

  it('hồ sơ không có tài khoản ẩn tab Bài viết và không gọi API /posts', async () => {
    const noAccountDetail: ProfileDetailView = {
      ...sampleDetail,
      id: 'prof-ancestor',
      displayName: 'Cụ Nguyễn Phúc Thịnh',
      isOwner: false,
      hasAccount: false,
      status: 'DECEASED',
    };
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(noAccountDetail);
    const listPostsSpy = vi.spyOn(feedApi, 'listPosts');

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/profile/prof-ancestor']}>
            <Routes>
              <Route path="/profile/:profileId" element={<ProfilePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Cụ Nguyễn Phúc Thịnh' })).toBeTruthy(),
    );
    expect(screen.queryByRole('tab', { name: 'Bài viết' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Ảnh' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Giới thiệu' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(listPostsSpy).not.toHaveBeenCalled();
  });

  it('thả cảm xúc ở trang cá nhân cập nhật ngay trên thẻ bài', async () => {
    const samplePost: FeedPostView = {
      id: 'p-react-1',
      clanId: 'clan-1',
      branchId: 'b-1',
      branchName: 'Chi Trưởng',
      scope: 'TOAN_HO',
      category: 'KY_NIEM_GIA_DINH',
      authorId: 'acc-1',
      authorName: 'Nguyễn Minh Đức',
      author: {
        id: 'acc-1',
        profileId: 'prof-1',
        displayName: 'Nguyễn Minh Đức',
        isAnonymous: false,
        branchId: 'b-1',
        generation: 4,
        avatarUrl: null,
      },
      content: 'Bài viết cần thả cảm xúc',
      pinned: false,
      official: false,
      createdAt: '2026-12-20T08:00:00.000Z',
      reactionCount: 0,
      reactionCounts: {},
      myReaction: null,
      commentCount: 0,
      media: [],
      mediaCount: 0,
    };

    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockResolvedValue({
      profileId: 'prof-1',
      phoneScope: 'CLAN',
      emailScope: 'CLAN',
      addressScope: 'CLAN',
      hometownScope: 'CLAN',
      birthDateScope: 'CLAN',
      bioScope: 'CLAN',
      avatarScope: 'CLAN',
      updatedAt: null,
    });
    vi.spyOn(feedApi, 'listPosts').mockResolvedValue({ items: [samplePost], nextCursor: null });
    vi.spyOn(feedApi, 'putReaction').mockResolvedValue({
      postId: 'p-react-1',
      myReaction: 'LOVE',
      reactionCount: 1,
      reactionCounts: { LOVE: 1, LIKE: 0, CARE: 0, JOY: 0 },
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

    await waitFor(() => expect(screen.getByText('Bài viết cần thả cảm xúc')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Cảm xúc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yêu thích' }));

    await waitFor(() => expect(screen.getByText('1 cảm xúc')).toBeTruthy());
  });

  it('người đã mất hiện Mất … ở đầu trang và hàng Ngày mất ở tab Giới thiệu; người còn sống không có', async () => {
    const deceasedDetail: ProfileDetailView = {
      ...sampleDetail,
      id: 'prof-deceased',
      displayName: 'Cụ Nguyễn Phúc Thịnh',
      isOwner: false,
      hasAccount: false,
      status: 'DECEASED',
      generation: 1,
      branchName: 'Chi Trưởng',
      deathDate: '1985-03-12T00:00:00.000Z',
      deathCalendar: 'LUNAR',
    };
    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(deceasedDetail);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/profile/prof-deceased']}>
            <Routes>
              <Route path="/profile/:profileId" element={<ProfilePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Cụ Nguyễn Phúc Thịnh' })).toBeTruthy(),
    );
    expect(screen.getByText(/Đời 1, Chi Trưởng\. Mất 12\/03\/1985/)).toBeTruthy();
    expect(screen.queryByText(/người trong họ/)).toBeNull();
    expect(screen.getByText('Ngày mất')).toBeTruthy();
    expect(screen.getByText('12/03/1985, âm lịch')).toBeTruthy();

    unmount();

    vi.spyOn(profileDetailApi, 'getProfileDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(profileDetailApi, 'getMyPrivacySettings').mockResolvedValue({
      profileId: 'prof-1',
      phoneScope: 'CLAN',
      emailScope: 'CLAN',
      addressScope: 'CLAN',
      hometownScope: 'CLAN',
      birthDateScope: 'CLAN',
      bioScope: 'CLAN',
      avatarScope: 'CLAN',
      updatedAt: null,
    });

    const livingClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={livingClient}>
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
    fireEvent.click(screen.getByRole('tab', { name: 'Giới thiệu' }));
    expect(screen.queryByText('Ngày mất')).toBeNull();
  });
});
