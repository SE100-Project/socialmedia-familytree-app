// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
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

  it('hiển thị thẻ nhúng mặc định cho EVENT và cho phép FE-1 ghi đè renderer theo embedType', () => {
    const post = makeBasePost({
      embedType: 'EVENT',
      embedPayload: {
        title: 'Giỗ tổ mùa xuân 2026',
        location: 'Nhà thờ họ Chi 1',
      },
    });

    const { rerender } = render(
      <PostContentRenderer post={post} onOpenLightbox={() => {}} />,
    );

    expect(screen.getByText('Sự kiện gia tộc')).toBeTruthy();
    expect(screen.getByText('Giỗ tổ mùa xuân 2026')).toBeTruthy();
    expect(screen.getByText('Nhà thờ họ Chi 1')).toBeTruthy();

    rerender(
      <PostContentRenderer
        post={post}
        onOpenLightbox={() => {}}
        embedRenderers={{
          EVENT: (p) => <div data-testid="custom-f1-20-card">Custom F1-20: {p.id}</div>,
        }}
      />,
    );

    expect(screen.getByTestId('custom-f1-20-card').textContent).toContain('Custom F1-20: post-1');
  });
});
