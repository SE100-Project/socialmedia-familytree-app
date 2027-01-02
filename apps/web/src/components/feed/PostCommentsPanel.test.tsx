// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../ui';
import { feedApi, type FeedCommentView } from '../../lib/feed-api';
import { applyOptimisticReaction, PostCommentsPanel } from './PostCommentsPanel';

function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const rootComment: FeedCommentView = {
  id: 'c-1',
  postId: 'p-1',
  parentCommentId: null,
  depth: 0,
  status: 'PUBLISHED',
  authorId: 'u-1',
  authorName: 'Nguyễn Minh Quân',
  content: 'Bình luận gốc',
  createdAt: new Date().toISOString(),
  replyCount: 1,
  reactionCount: 1,
  reactionCounts: { LOVE: 1 },
  myReaction: null,
};

const replyComment: FeedCommentView = {
  id: 'c-1-1',
  postId: 'p-1',
  parentCommentId: 'c-1',
  depth: 1,
  status: 'PUBLISHED',
  authorId: 'u-2',
  authorName: 'Nguyễn Phúc Hải',
  content: 'Phản hồi nhánh con',
  createdAt: new Date().toISOString(),
  replyCount: 0,
  reactionCount: 0,
  reactionCounts: {},
  myReaction: null,
};

describe('PostCommentsPanel (F2-15)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('applyOptimisticReaction cập nhật tức thì khi thêm, đổi và gỡ cảm xúc', () => {
    const added = applyOptimisticReaction({ myReaction: null, reactionCount: 2, reactionCounts: { LIKE: 2 } }, 'LOVE');
    expect(added).toEqual({ myReaction: 'LOVE', reactionCount: 3, reactionCounts: { LIKE: 2, LOVE: 1 } });

    const switched = applyOptimisticReaction(added, 'JOY');
    expect(switched).toEqual({ myReaction: 'JOY', reactionCount: 3, reactionCounts: { LIKE: 2, JOY: 1 } });

    const removed = applyOptimisticReaction(switched, null);
    expect(removed).toEqual({ myReaction: null, reactionCount: 2, reactionCounts: { LIKE: 2 } });
  });

  it('mở/thu gọn nhánh phản hồi và trả lời bình luận gọi đúng parentCommentId', async () => {
    const listSpy = vi
      .spyOn(feedApi, 'listComments')
      .mockImplementation(async (_postId, params) => {
        if (params?.parentCommentId === 'c-1') {
          return { items: [replyComment], nextCursor: null };
        }
        return { items: [rootComment], nextCursor: null };
      });
    const createSpy = vi.spyOn(feedApi, 'createComment').mockResolvedValue({
      ...replyComment,
      id: 'c-1-2',
      content: 'Cảm ơn bác!',
    });

    renderWithProviders(<PostCommentsPanel postId="p-1" onCommentAdded={() => {}} />);

    await waitFor(() => expect(screen.getByText('Bình luận gốc')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Xem 1 phản hồi/i }));
    await waitFor(() => expect(screen.getByText('Phản hồi nhánh con')).toBeTruthy());

    fireEvent.click(screen.getAllByRole('button', { name: 'Trả lời' })[0]);
    const replyInput = screen.getByLabelText('Trả lời bình luận của Nguyễn Minh Quân');
    fireEvent.change(replyInput, { target: { value: 'Cảm ơn bác!' } });
    fireEvent.submit(replyInput.closest('form')!);

    await waitFor(() => expect(createSpy).toHaveBeenCalledWith('p-1', 'Cảm ơn bác!', 'c-1', []));
    expect(listSpy).toHaveBeenCalled();
  });

  it('bài ẩn không hiển thị ô bình luận và không cho trả lời', async () => {
    vi.spyOn(feedApi, 'listComments').mockResolvedValue({ items: [rootComment], nextCursor: null });

    renderWithProviders(
      <PostCommentsPanel postId="p-1" postStatus="HIDDEN" onCommentAdded={() => {}} />,
    );

    await waitFor(() => expect(screen.getByText('Bình luận gốc')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Trả lời' })).toBeNull();
    expect(screen.queryByLabelText('Viết bình luận')).toBeNull();
    expect(screen.getByText(/Bài viết đã bị ẩn hoặc đã xóa/)).toBeTruthy();
  });

  it('thả cảm xúc bình luận gặp lỗi sẽ hoàn tác về trạng thái trước đó', async () => {
    vi.spyOn(feedApi, 'listComments').mockResolvedValue({ items: [rootComment], nextCursor: null });
    vi.spyOn(feedApi, 'putCommentReaction').mockRejectedValue(new Error('Mất quyền tương tác'));

    renderWithProviders(<PostCommentsPanel postId="p-1" onCommentAdded={() => {}} />);
    await waitFor(() => expect(screen.getByText('Bình luận gốc')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Cảm xúc/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Yêu thích' }));

    await waitFor(() => expect(screen.getByText('Mất quyền tương tác')).toBeTruthy());
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('cho phép tác giả sửa bình luận và hiển thị liên kết nhắc tên @[Họ Tên](profileId)', async () => {
    const profileId = '11111111-2222-3333-4444-555555555555';
    vi.spyOn(feedApi, 'listComments').mockResolvedValue({
      items: [
        {
          ...rootComment,
          content: `Chào @[Trần Văn A](${profileId}) nhé!`,
          replyCount: 0,
        },
      ],
      nextCursor: null,
    });
    const updateSpy = vi.spyOn(feedApi, 'updateComment').mockResolvedValue({
      ...rootComment,
      content: 'Nội dung đã chỉnh sửa',
      replyCount: 0,
    });

    renderWithProviders(
      <PostCommentsPanel postId="p-1" meAccountId="u-1" onCommentAdded={() => {}} />,
    );

    const mentionLink = await screen.findByRole('link', { name: '@Trần Văn A' });
    expect(mentionLink.getAttribute('href')).toBe(`/profile/${profileId}`);

    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    const editInput = screen.getByLabelText('Chỉnh sửa bình luận');
    fireEvent.change(editInput, { target: { value: 'Nội dung đã chỉnh sửa' } });
    fireEvent.submit(editInput.closest('form')!);

    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('c-1', { content: 'Nội dung đã chỉnh sửa' }),
    );
    await waitFor(() => expect(screen.getByText('Nội dung đã chỉnh sửa')).toBeTruthy());
  });

  it('UC-24: xóa hẳn bình luận không có phản hồi con (preservedChildren=false) và hỗ trợ hủy xác nhận', async () => {
    vi.spyOn(feedApi, 'listComments').mockResolvedValue({
      items: [{ ...rootComment, replyCount: 0 }],
      nextCursor: null,
    });
    const deleteSpy = vi.spyOn(feedApi, 'deleteComment').mockResolvedValue({
      id: 'c-1',
      postId: 'p-1',
      status: 'DELETED',
      preservedChildren: false,
      replyCount: 0,
    });

    renderWithProviders(
      <PostCommentsPanel postId="p-1" meAccountId="u-1" onCommentAdded={() => {}} />,
    );

    expect(await screen.findByText('Bình luận gốc')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    expect(screen.getByRole('button', { name: 'Xác nhận xóa' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Bình luận gốc')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận xóa' }));

    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith('p-1', 'c-1'));
    await waitFor(() => expect(screen.queryByText('Bình luận gốc')).toBeNull());
  });

  it('UC-24: giữ khung đã xóa khi bình luận có phản hồi con (preservedChildren=true)', async () => {
    vi.spyOn(feedApi, 'listComments').mockResolvedValue({
      items: [{ ...rootComment, replyCount: 1 }],
      nextCursor: null,
    });
    const deleteSpy = vi.spyOn(feedApi, 'deleteComment').mockResolvedValue({
      id: 'c-1',
      postId: 'p-1',
      status: 'DELETED',
      preservedChildren: true,
      replyCount: 1,
    });

    renderWithProviders(
      <PostCommentsPanel postId="p-1" meAccountId="u-1" onCommentAdded={() => {}} />,
    );

    expect(await screen.findByText('Bình luận gốc')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận xóa' }));

    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith('p-1', 'c-1'));
    await waitFor(() => expect(screen.getByText('Bình luận này đã bị xóa.')).toBeTruthy());
    expect(screen.queryByText('Bình luận gốc')).toBeNull();
  });
});
