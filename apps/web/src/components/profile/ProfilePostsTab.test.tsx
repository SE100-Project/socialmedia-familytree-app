// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedPostView } from '../../lib/feed-api';
import type { ProfileDetailView } from '../../lib/profile-detail-api';
import type { ProfileScopes } from './profile-fields';
import { ProfilePostsTab } from './ProfilePostsTab';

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
  birthDate: null,
  deathDate: null,
  deathCalendar: null,
  bio: null,
  hometown: null,
  version: 1,
  hasAccount: true,
  contact: {
    phone: { state: 'NOT_PROVIDED', value: null, scope: 'CLAN', hiddenMessage: null },
    address: { state: 'NOT_PROVIDED', value: null, scope: 'CLAN', hiddenMessage: null },
  },
  relations: {
    parents: [],
    spouses: [],
    children: [],
  },
  events: [],
};

const sampleScopes: ProfileScopes = {
  phone: 'CLAN',
  email: 'CLAN',
  address: 'CLAN',
  hometown: 'CLAN',
  birthDate: 'CLAN',
  bio: 'CLAN',
  avatar: 'CLAN',
};

function makePhotoPost(overrides: Partial<FeedPostView> = {}): FeedPostView {
  return {
    id: 'post-1',
    clanId: 'clan-1',
    branchId: 'b-1',
    branchName: 'Chi Trưởng',
    scope: 'TOAN_HO',
    category: 'KY_NIEM_GIA_DINH',
    authorId: 'acc-1',
    authorName: 'Nguyễn Minh Đức',
    content: '',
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
        postId: 'post-1',
        mediaAssetId: 'a-1',
        kind: 'IMAGE',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        width: 800,
        height: 600,
        durationSec: null,
        sortOrder: 0,
        caption: null,
        url: 'https://cdn.example.test/photo.jpg',
        thumbnailUrl: 'https://cdn.example.test/photo-thumb.jpg',
        expiresInSeconds: 1800,
        createdAt: '2026-12-20T08:00:00.000Z',
      },
    ],
    mediaCount: 1,
    ...overrides,
  };
}

function renderPostsTab(posts: FeedPostView[]) {
  return render(
    <MemoryRouter>
      <ProfilePostsTab
        detail={sampleDetail}
        scopes={sampleScopes}
        isOwnProfile={false}
        viewAsOther={false}
        hasComposerDraft={false}
        relatives={[]}
        photos={[]}
        posts={posts}
        isLoadingPosts={false}
        onRetryPosts={vi.fn()}
        isSaved={() => false}
        isReactingPost={() => false}
        isOwnPost={() => false}
        onOpenComposer={vi.fn()}
        onEditPrivacy={vi.fn()}
        onSeeAllRelatives={vi.fn()}
        onSeeAllPhotos={vi.fn()}
        onSelectRelative={vi.fn()}
        onReact={vi.fn()}
        onOpenComments={vi.fn()}
        onToggleSave={vi.fn()}
        onOpenPhoto={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe('ProfilePostsTab — .pf-grid-item aria-label', () => {
  afterEach(() => {
    cleanup();
  });

  it('đặt aria-label theo chú thích ảnh cho bài chỉ có ảnh có caption', () => {
    const base = makePhotoPost();
    const post = makePhotoPost({
      content: '',
      media: [{ ...base.media![0], caption: 'Ảnh họp họ đầu xuân' }],
    });

    renderPostsTab([post]);
    fireEvent.click(screen.getByRole('button', { name: 'Lưới' }));

    const item = screen.getByRole('button', { name: 'Ảnh họp họ đầu xuân' });
    expect(item.className).toBe('pf-grid-item');
    expect(item.getAttribute('aria-label')).toBe('Ảnh họp họ đầu xuân');
  });

  it('đặt aria-label mặc định cho bài chỉ có ảnh không có chú thích', () => {
    const post = makePhotoPost({ content: '   ' });

    renderPostsTab([post]);
    fireEvent.click(screen.getByRole('button', { name: 'Lưới' }));

    const item = screen.getByRole('button', { name: 'Xem bài viết có ảnh' });
    expect(item.className).toBe('pf-grid-item');
    expect(item.getAttribute('aria-label')).toBe('Xem bài viết có ảnh');
  });

  it('không đặt aria-label cho bài có ảnh kèm chữ', () => {
    const base = makePhotoPost();
    const post = makePhotoPost({
      content: 'Chuyến đi thăm quê',
      media: [{ ...base.media![0], caption: 'Chú thích ảnh' }],
    });

    renderPostsTab([post]);
    fireEvent.click(screen.getByRole('button', { name: 'Lưới' }));

    const item = screen.getByRole('button', { name: 'Chuyến đi thăm quê' });
    expect(item.className).toBe('pf-grid-item');
    expect(item.hasAttribute('aria-label')).toBe(false);
  });
});
