import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { FeedPostView } from '../../lib/feed-api';
import { PostContentRenderer } from './PostContentRenderer';

function makeBasePost(overrides: Partial<FeedPostView> = {}): FeedPostView {
  return {
    id: 'post-1',
    clanId: 'clan-1',
    branchId: null,
    branchName: null,
    scope: 'TOAN_HO',
    category: 'BAO_HY',
    authorId: 'acc-1',
    authorName: 'Nguyễn Văn An',
    content: 'Chúc mừng ngày vui của gia đình!',
    pinned: false,
    official: false,
    createdAt: new Date().toISOString(),
    reactionCount: 0,
    reactionCounts: {},
    myReaction: null,
    commentCount: 0,
    media: [],
    mediaCount: 0,
    images: [],
    ...overrides,
  };
}

describe('PostContentRenderer (F2-14 & hợp đồng mở rộng F1-20)', () => {
  it('hiển thị nhãn chuyên mục, lưới tối đa 4 ảnh kèm +N và mở lightbox đúng chỉ số', () => {
    const onOpenLightbox = vi.fn();
    const post = makeBasePost({
      media: Array.from({ length: 6 }, (_, i) => ({
        id: `m-${i}`,
        postId: 'post-1',
        mediaAssetId: `a-${i}`,
        kind: 'IMAGE' as const,
        fileName: `img-${i + 1}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        width: 800,
        height: 600,
        durationSec: null,
        sortOrder: i,
        caption: `Ảnh số ${i + 1}`,
        url: `https://cdn.example.test/img-${i + 1}.jpg`,
        thumbnailUrl: `https://cdn.example.test/thumb-${i + 1}.jpg`,
        expiresInSeconds: 1800,
        createdAt: new Date().toISOString(),
      })),
      mediaCount: 6,
    });

    render(<PostContentRenderer post={post} onOpenLightbox={onOpenLightbox} />);

    expect(screen.getByText('Báo hỷ')).toBeTruthy();
    expect(screen.getByText('+2')).toBeTruthy();
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);

    fireEvent.click(buttons[2]);
    expect(onOpenLightbox).toHaveBeenCalledTimes(1);
    expect(onOpenLightbox.mock.calls[0][0]).toHaveLength(6);
    expect(onOpenLightbox.mock.calls[0][1]).toBe(2);
  });

  it('hiển thị đúng payload thật của API (EVENT, FUNDRAISING, SHARE, available: false) và cho phép FE-1 ghi đè renderer', () => {
    const eventPost = makeBasePost({
      embedType: 'EVENT',
      embedPayload: {
        eventId: 'ev-1',
        available: true,
        cancelled: false,
        title: 'Giỗ tổ mùa xuân 2026',
        location: 'Nhà thờ họ Chi 1',
        calendar: 'LUNAR',
        originalDate: '15/01',
        solarDate: '2026-03-03',
        description: 'Kính mời các gia đình tham dự đầy đủ.',
      },
    });

    const { rerender } = render(
      <PostContentRenderer post={eventPost} onOpenLightbox={() => {}} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText('Sự kiện gia tộc')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Giỗ tổ mùa xuân 2026' }).getAttribute('href'),
    ).toBe('/calendar/events/ev-1');
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('Th 3')).toBeTruthy();
    expect(screen.getByText(/15\/01.*Nhà thờ họ Chi 1/)).toBeTruthy();

    rerender(
      <PostContentRenderer
        post={makeBasePost({
          embedType: 'EVENT',
          embedPayload: { eventId: 'ev-2', available: false, cancelled: true },
        })}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('Sự kiện đính kèm đã bị hủy.')).toBeTruthy();

    rerender(
      <PostContentRenderer
        post={makeBasePost({
          embedType: 'FUNDRAISING',
          embedPayload: {
            campaignId: 'camp-1',
            available: true,
            name: 'Quỹ khuyến học 2026',
            purpose: 'Trao thưởng học sinh giỏi toàn họ',
            fundName: 'Quỹ Khuyến học',
            targetAmount: 20000000,
          },
        })}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('Quỹ khuyến học 2026')).toBeTruthy();
    expect(screen.getByText('Trao thưởng học sinh giỏi toàn họ')).toBeTruthy();

    rerender(
      <PostContentRenderer
        post={makeBasePost({
          embedType: 'SHARE',
          embedPayload: {
            targetType: 'POST',
            targetPostId: 'post-origin',
            available: true,
            quote: 'Gửi cả chi cùng xem',
            authorName: 'Nguyễn Phúc Bình',
            content: 'Nội dung bài viết gốc cần chia sẻ',
          },
        })}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('“Gửi cả chi cùng xem”')).toBeTruthy();
    expect(screen.getByText('Nguyễn Phúc Bình')).toBeTruthy();
    expect(screen.getByText('Nội dung bài viết gốc cần chia sẻ')).toBeTruthy();

    rerender(
      <PostContentRenderer
        post={eventPost}
        onOpenLightbox={() => {}}
        embedRenderers={{
          EVENT: (p) => <div data-testid="custom-f1-20-card">Custom F1-20: {p.id}</div>,
        }}
      />,
    );

    expect(screen.getByTestId('custom-f1-20-card').textContent).toContain('Custom F1-20: post-1');
  });

  it('ảnh có chú thích rỗng vẫn có alt mặc định để nút ảnh có tên trợ năng', () => {
    const post = makeBasePost({
      content: '',
      media: [
        {
          id: 'm-empty-cap',
          postId: 'post-1',
          mediaAssetId: 'a-1',
          kind: 'IMAGE',
          fileName: 'img-1.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
          width: 800,
          height: 600,
          durationSec: null,
          sortOrder: 0,
          caption: '   ',
          url: 'https://cdn.example.test/img-1.jpg',
          thumbnailUrl: 'https://cdn.example.test/thumb-1.jpg',
          expiresInSeconds: 1800,
          createdAt: new Date().toISOString(),
        },
      ],
      mediaCount: 1,
    });

    render(<PostContentRenderer post={post} onOpenLightbox={() => {}} />);
    expect(screen.getByAltText('Ảnh 1 trong bài viết của Nguyễn Văn An')).toBeTruthy();
  });

  it('hiển thị thẻ gây quỹ F1-20 với tiến độ, vinh danh, CTA Đóng góp ngay khi đang mở và ẩn khi đã đóng', () => {
    const openPost = makeBasePost({
      embedType: 'FUNDRAISING',
      embedPayload: {
        campaignId: 'camp-open',
        fundId: 'fund-1',
        available: true,
        isClosed: false,
        name: 'Tu bổ nhà thờ họ 2026',
        fundName: 'Quỹ Từ đường',
        targetAmount: 10000000,
        raisedAmount: 6000000,
        contributionCount: 5,
        honoredContributors: ['Nguyễn A', 'Nguyễn B', 'Nguyễn C', 'Nguyễn D'],
      },
    });

    const { rerender } = render(
      <PostContentRenderer post={openPost} onOpenLightbox={() => {}} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText('Đang mở')).toBeTruthy();
    const progress = screen.getByRole('progressbar');
    expect(progress.getAttribute('aria-valuenow')).toBe('60');
    expect(screen.getByText(/5 lượt đóng góp/)).toBeTruthy();
    expect(screen.getByText(/Nguyễn A, Nguyễn B, Nguyễn C và 1 người khác/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Đóng góp ngay' }).getAttribute('href')).toBe(
      '/funds?contribute=camp-open',
    );
    expect(screen.getByRole('link', { name: 'Xem sổ quỹ' }).getAttribute('href')).toBe(
      '/funds?fundId=fund-1',
    );

    rerender(
      <PostContentRenderer
        post={{
          ...openPost,
          embedPayload: {
            ...openPost.embedPayload!,
            isClosed: false,
            endAt: '2020-01-01T00:00:00.000Z',
          },
        }}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('Đã hết hạn')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Đóng góp ngay' }).getAttribute('href')).toBe(
      '/funds?contribute=camp-open',
    );

    rerender(
      <PostContentRenderer
        post={{
          ...openPost,
          embedPayload: { ...openPost.embedPayload!, isClosed: true },
        }}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('Đã đóng')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Đóng góp ngay' })).toBeNull();
  });

  it('hiển thị thẻ giỗ F1-20 kèm ngày âm/dương, nút xem lịch giỗ và che Khuyết danh khi BR-13', () => {
    const memorialPost = makeBasePost({
      embedType: 'MEMORIAL',
      embedPayload: {
        profileId: 'prof-1',
        eventId: 'ev-mem-1',
        available: true,
        isAnonymous: false,
        title: 'Giỗ cụ Nguyễn Phúc Khang',
        fullName: 'Nguyễn Phúc Khang',
        generation: 1,
        branchName: 'Chi Trưởng',
        solarDate: '2026-04-10',
        lunarDate: '23/02',
        location: 'Nhà thờ họ',
      },
    });

    const { rerender } = render(
      <PostContentRenderer post={memorialPost} onOpenLightbox={() => {}} />,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByText('Giỗ cụ Nguyễn Phúc Khang')).toBeTruthy();
    expect(screen.getByText(/Âm lịch 23\/02/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Xem chi tiết lịch giỗ' }).getAttribute('href')).toBe(
      '/calendar/events/ev-mem-1',
    );
    expect(screen.getByRole('link', { name: 'Xem hồ sơ' }).getAttribute('href')).toBe(
      '/profile/prof-1',
    );

    rerender(
      <PostContentRenderer
        post={makeBasePost({
          embedType: 'MEMORIAL',
          embedPayload: { available: false, isAnonymous: true },
        })}
        onOpenLightbox={() => {}}
      />,
    );
    expect(screen.getByText('Khuyết danh')).toBeTruthy();
  });
});
