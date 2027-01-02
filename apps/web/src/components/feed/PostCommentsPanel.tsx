import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../../lib/api';
import {
  feedApi,
  type FeedCommentReactionResult,
  type FeedCommentView,
  type FeedReactionKind,
} from '../../lib/feed-api';
import type { PaginatedResult } from '../../lib/genealogy-api';
import { useLanguage, useT } from '../../lib/i18n';
import { formatFullDateTime, formatRelativeSentence } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Avatar, Button, useToast } from '../ui';
import { FEED_NETWORK_ERROR } from './feed-labels';
import { renderTextWithMentions } from './PostContentRenderer';
import { ReactionPicker } from './ReactionPicker';
import { extractMentionedProfileIds, useMentionPicker } from './use-mention-picker';
import './feed.css';

const MAX_REPLY_DEPTH = 2;

function formatCommentError(err: unknown): string {
  if (
    err instanceof TypeError ||
    (err instanceof Error && err.message === 'Failed to fetch')
  ) {
    return FEED_NETWORK_ERROR;
  }
  if (err instanceof ApiError && err.message) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể thực hiện thao tác bình luận. Vui lòng thử lại.';
}

export function applyOptimisticReaction(
  current: {
    myReaction?: FeedReactionKind | null;
    reactionCount?: number;
    reactionCounts?: Record<string, number>;
  },
  nextKind: FeedReactionKind | null,
): {
  myReaction: FeedReactionKind | null;
  reactionCount: number;
  reactionCounts: Record<string, number>;
} {
  const prevKind = current.myReaction ?? null;
  const counts: Record<string, number> = { ...(current.reactionCounts ?? {}) };
  let total = current.reactionCount ?? 0;

  if (prevKind) {
    const prevVal = Math.max(0, (counts[prevKind] ?? 1) - 1);
    if (prevVal === 0) delete counts[prevKind];
    else counts[prevKind] = prevVal;
    total = Math.max(0, total - 1);
  }

  if (nextKind && nextKind !== prevKind) {
    counts[nextKind] = (counts[nextKind] ?? 0) + 1;
    total += 1;
    return { myReaction: nextKind, reactionCount: total, reactionCounts: counts };
  }

  return { myReaction: null, reactionCount: total, reactionCounts: counts };
}

function mergeCommentPages(
  data: InfiniteData<PaginatedResult<FeedCommentView>, unknown> | undefined,
): FeedCommentView[] {
  const seen = new Set<string>();
  const merged: FeedCommentView[] = [];
  for (const page of data?.pages ?? []) {
    for (const item of page.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return merged;
}

function CommentItemRow({
  postId,
  comment,
  listQueryKey,
  depth,
  canInteract,
  canModerate = false,
  meAccountId,
  onCommentAdded,
  onScrollToComment,
}: {
  postId: string;
  comment: FeedCommentView;
  listQueryKey: readonly unknown[];
  depth: number;
  canInteract: boolean;
  canModerate?: boolean;
  meAccountId?: string | null;
  onCommentAdded: () => void;
  onScrollToComment: (commentId: string) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [showReplies, setShowReplies] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editDraft, setEditDraft] = useState(comment.content);
  const [hideOpen, setHideOpen] = useState(false);
  const [hideReason, setHideReason] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const replyInputRef = useRef<HTMLInputElement>(null);

  const effectiveDepth = comment.depth ?? depth;
  const isHidden = comment.status === 'HIDDEN';
  const isDeleted = !isHidden && Boolean(comment.isDeleted || comment.status === 'DELETED');
  const canReply = canInteract && !isDeleted && !isHidden && effectiveDepth < MAX_REPLY_DEPTH;
  const replyCount = comment.replyCount ?? 0;

  const repliesQueryKey = ['feed', 'comments', postId, comment.id] as const;

  const repliesQuery = useInfiniteQuery({
    queryKey: repliesQueryKey,
    queryFn: ({ pageParam }) =>
      feedApi.listComments(postId, {
        parentCommentId: comment.id,
        cursor: pageParam,
        limit: 10,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: showReplies,
  });

  const replies = useMemo(() => mergeCommentPages(repliesQuery.data), [repliesQuery.data]);

  const replyMutation = useMutation({
    mutationFn: (content: string) =>
      feedApi.createComment(postId, content, comment.id, extractMentionedProfileIds(content)),
    onSuccess: (created) => {
      setShowReplies(true);
      const currentReplies = queryClient.getQueryData<
        InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
      >(repliesQueryKey);
      const lastReplyPage = currentReplies?.pages[currentReplies.pages.length - 1];

      if (
        currentReplies &&
        currentReplies.pages.length > 0 &&
        lastReplyPage?.nextCursor === null
      ) {
        queryClient.setQueryData<
          InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
        >(repliesQueryKey, (old) => {
          if (!old) return old;
          const lastIdx = old.pages.length - 1;
          return {
            ...old,
            pages: old.pages.map((page, idx) =>
              idx === lastIdx
                ? {
                    ...page,
                    items: page.items.some((item) => item.id === created.id)
                      ? page.items
                      : [...page.items, created],
                  }
                : page,
            ),
          };
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: repliesQueryKey, exact: true });
      }
      queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
        listQueryKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((item) =>
                item.id === comment.id
                  ? { ...item, replyCount: (item.replyCount ?? 0) + 1 }
                  : item,
              ),
            })),
          };
        },
      );
      setReplyDraft('');
      setReplyOpen(false);
      onScrollToComment(created.id);
      onCommentAdded();
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatCommentError(err)));
    },
  });

  const commentReactionMutation = useMutation({
    mutationFn: (kind: FeedReactionKind | null) =>
      feedApi.putCommentReaction(postId, comment.id, kind),
    onMutate: async (kind) => {
      await queryClient.cancelQueries({ queryKey: listQueryKey, exact: true });
      const previous =
        queryClient.getQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
          listQueryKey,
        );
      queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
        listQueryKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((item) => {
                if (item.id !== comment.id) return item;
                const optimistic = applyOptimisticReaction(item, kind);
                return { ...item, ...optimistic };
              }),
            })),
          };
        },
      );
      return { previous };
    },
    onSuccess: (result: FeedCommentReactionResult) => {
      queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
        listQueryKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((item) =>
                item.id === result.commentId
                  ? {
                      ...item,
                      myReaction: result.myReaction,
                      reactionCount: result.reactionCount,
                      reactionCounts: result.reactionCounts,
                    }
                  : item,
              ),
            })),
          };
        },
      );
    },
    onError: (err, _kind, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(listQueryKey, context.previous);
      }
      toast.show('error', translateServerMessage(t, formatCommentError(err)));
    },
  });

  const updateCommentMutation = useMutation({
    mutationFn: (payload: { content?: string; status?: 'HIDDEN'; reason?: string }) =>
      feedApi.updateComment(comment.id, payload),
    onSuccess: (updated, vars) => {
      queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
        listQueryKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((item) =>
                item.id === updated.id ? { ...item, ...updated } : item,
              ),
            })),
          };
        },
      );
      if (vars.status === 'HIDDEN') {
        setHideOpen(false);
        setHideReason('');
        toast.show('success', t('Đã ẩn bình luận'));
      } else {
        setEditOpen(false);
        toast.show('success', t('Đã cập nhật bình luận'));
      }
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatCommentError(err)));
    },
  });

  const deleteCommentMutation = useMutation({
    mutationFn: () => feedApi.deleteComment(postId, comment.id),
    onSuccess: (deleted) => {
      queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
        listQueryKey,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: deleted.preservedChildren
                ? page.items.map((item) =>
                    item.id === deleted.id
                      ? { ...item, status: 'DELETED', isDeleted: true, content: '' }
                      : item,
                  )
                : page.items.filter((item) => item.id !== deleted.id),
            })),
          };
        },
      );
      setConfirmDeleteOpen(false);
      if (!deleted.preservedChildren) {
        void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
        void queryClient.invalidateQueries({ queryKey: ['feed', 'profile-posts'] });
      }
      toast.show('success', t('Đã xóa bình luận'));
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatCommentError(err)));
    },
  });

  function onSubmitReply(e: FormEvent) {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || replyMutation.isPending) return;
    replyMutation.mutate(trimmed);
  }

  function onSubmitEdit(e: FormEvent) {
    e.preventDefault();
    const trimmed = editDraft.trim();
    if (!trimmed || updateCommentMutation.isPending) return;
    updateCommentMutation.mutate({ content: trimmed });
  }

  function onSubmitHide(e: FormEvent) {
    e.preventDefault();
    const trimmed = hideReason.trim();
    if (!trimmed || updateCommentMutation.isPending) return;
    updateCommentMutation.mutate({ status: 'HIDDEN', reason: trimmed });
  }

  const myReaction = comment.myReaction ?? null;
  const reactionCount = comment.reactionCount ?? 0;
  const isOwnComment = Boolean(!isDeleted && meAccountId && comment.authorId === meAccountId);
  const canEditComment = isOwnComment && canInteract && !isHidden && !isDeleted;
  const canHideComment = canModerate && !isOwnComment && canInteract && !isHidden && !isDeleted;

  return (
    <div
      className="fd-cmt-node"
      data-comment-depth={effectiveDepth}
      data-comment-id={comment.id}
    >
      <div className="fd-cmt-row">
        <Avatar
          src={isDeleted ? null : (comment.authorAvatarUrl ?? null)}
          name={isDeleted ? '?' : comment.authorName}
          size={36}
          tone={isOwnComment ? 'hoe' : 'lam'}
          decorative
        />
        <div className="fd-cmt-main">
          <div className={`fd-cmt-bubble${isDeleted ? ' is-deleted' : ''}`}>
            <div className="fd-cmt-author">
              {isDeleted ? t('Thành viên dòng họ') : comment.authorName}
            </div>
            {editOpen ? (
              <form className="fd-cmt-form fd-cmt-edit-form" onSubmit={onSubmitEdit}>
                <input
                  type="text"
                  className="fd-cmt-input"
                  aria-label={t('Chỉnh sửa bình luận')}
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  readOnly={updateCommentMutation.isPending}
                />
                <Button
                  type="submit"
                  size="sm"
                  isLoading={updateCommentMutation.isPending}
                  disabled={!editDraft.trim() || updateCommentMutation.isPending}
                >
                  {t('Lưu')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={updateCommentMutation.isPending}
                  onClick={() => {
                    setEditDraft(comment.content);
                    setEditOpen(false);
                  }}
                >
                  {t('Hủy')}
                </Button>
              </form>
            ) : (
              <div className={isDeleted || isHidden ? 'fd-cmt-deleted' : 'fd-cmt-text'}>
                {isDeleted
                  ? t('Bình luận này đã bị xóa.')
                  : isHidden
                    ? comment.content || t('Bình luận đã bị ẩn.')
                    : renderTextWithMentions(comment.content)}
              </div>
            )}
          </div>

          <div className="fd-cmt-meta">
            <time
              className="fd-cmt-time"
              dateTime={comment.createdAt}
              title={formatFullDateTime(lang, comment.createdAt)}
            >
              {formatRelativeSentence(t, lang, comment.createdAt)}
            </time>

            {!isDeleted && !isHidden && (
              <ReactionPicker
                compact
                myReaction={myReaction}
                count={reactionCount}
                disabled={!canInteract || commentReactionMutation.isPending}
                ariaLabel={t('Chọn cảm xúc cho bình luận')}
                onSelect={(kind) => commentReactionMutation.mutate(kind)}
              />
            )}

            {canReply && (
              <button
                type="button"
                className="fd-cmt-action"
                aria-expanded={replyOpen}
                onClick={() => setReplyOpen((prev) => !prev)}
              >
                {t('Trả lời')}
              </button>
            )}

            {canEditComment && !editOpen && (
              <button
                type="button"
                className="fd-cmt-action"
                onClick={() => {
                  setEditDraft(comment.content);
                  setConfirmDeleteOpen(false);
                  setEditOpen(true);
                }}
              >
                {t('Sửa')}
              </button>
            )}

            {canEditComment && !editOpen && !confirmDeleteOpen && (
              <button
                type="button"
                className="fd-cmt-action"
                onClick={() => setConfirmDeleteOpen(true)}
              >
                {t('Xóa')}
              </button>
            )}

            {canEditComment && confirmDeleteOpen && (
              <>
                <button
                  type="button"
                  className="fd-cmt-action"
                  disabled={deleteCommentMutation.isPending}
                  onClick={() => deleteCommentMutation.mutate()}
                >
                  {deleteCommentMutation.isPending ? t('Đang xóa…') : t('Xác nhận xóa')}
                </button>
                <button
                  type="button"
                  className="fd-cmt-action"
                  disabled={deleteCommentMutation.isPending}
                  onClick={() => setConfirmDeleteOpen(false)}
                >
                  {t('Hủy')}
                </button>
              </>
            )}

            {canHideComment && (
              <button
                type="button"
                className="fd-cmt-action"
                aria-expanded={hideOpen}
                onClick={() => setHideOpen((prev) => !prev)}
              >
                {t('Ẩn')}
              </button>
            )}

            {replyCount > 0 && (
              <button
                type="button"
                className="fd-cmt-action"
                aria-expanded={showReplies}
                onClick={() => setShowReplies((prev) => !prev)}
              >
                {showReplies ? (
                  <>
                    <ChevronDown size={14} aria-hidden="true" />
                    <span>{t('Thu gọn phản hồi')}</span>
                  </>
                ) : (
                  <>
                    <ChevronRight size={14} aria-hidden="true" />
                    <span>
                      {replyCount === 1
                        ? t('Xem 1 phản hồi')
                        : t('Xem {count} phản hồi', { count: replyCount })}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>

          {hideOpen && canHideComment && (
            <form className="fd-cmt-form fd-cmt-reply-form" onSubmit={onSubmitHide}>
              <input
                type="text"
                className="fd-cmt-input"
                placeholder={t('Nhập lý do ẩn bình luận (bắt buộc)…')}
                aria-label={t('Lý do ẩn bình luận')}
                value={hideReason}
                onChange={(e) => setHideReason(e.target.value)}
                readOnly={updateCommentMutation.isPending}
              />
              <Button
                type="submit"
                size="sm"
                variant="danger"
                isLoading={updateCommentMutation.isPending}
                disabled={!hideReason.trim() || updateCommentMutation.isPending}
              >
                {t('Xác nhận ẩn')}
              </Button>
            </form>
          )}

          {replyOpen && canReply && (
            <form className="fd-cmt-form fd-cmt-reply-form" onSubmit={onSubmitReply}>
              <input
                ref={replyInputRef}
                type="text"
                className="fd-cmt-input"
                placeholder={t('Trả lời {name}…', { name: comment.authorName })}
                aria-label={t('Trả lời bình luận của {name}', { name: comment.authorName })}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                readOnly={replyMutation.isPending}
                aria-busy={replyMutation.isPending || undefined}
              />
              <Button
                type="submit"
                size="md"
                isLoading={replyMutation.isPending}
                disabled={!replyDraft.trim() || replyMutation.isPending}
              >
                {t('Gửi')}
              </Button>
            </form>
          )}
        </div>
      </div>

      {showReplies && (
        <div className="fd-cmt-replies">
          {repliesQuery.isLoading ? (
            <div className="fd-cmt-state">{t('Đang tải phản hồi…')}</div>
          ) : repliesQuery.isError ? (
            <div role="alert" className="alert alert-error">
              <span>{translateServerMessage(t, formatCommentError(repliesQuery.error))}</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void repliesQuery.refetch()}
              >
                {t('Thử lại')}
              </Button>
            </div>
          ) : replies.length === 0 ? (
            <div className="fd-cmt-state">{t('Chưa có phản hồi nào.')}</div>
          ) : (
            <>
              {replies.map((reply) => (
                <CommentItemRow
                  key={reply.id}
                  postId={postId}
                  comment={reply}
                  listQueryKey={repliesQueryKey}
                  depth={effectiveDepth + 1}
                  canInteract={canInteract}
                  canModerate={canModerate}
                  meAccountId={meAccountId}
                  onCommentAdded={onCommentAdded}
                  onScrollToComment={onScrollToComment}
                />
              ))}
              {repliesQuery.hasNextPage && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    isLoading={repliesQuery.isFetchingNextPage}
                    onClick={() => void repliesQuery.fetchNextPage()}
                  >
                    {t('Xem thêm phản hồi')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export interface PostCommentsPanelProps {
  postId: string;
  postStatus?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
  canModerate?: boolean;
  onCommentAdded: () => void;
  composerSlot?: HTMLElement | null;
  composerInputRef?: RefObject<HTMLInputElement | null>;
  meAccountId?: string | null;
  meAvatarUrl?: string | null;
  meName?: string | null;
}

export function PostCommentsPanel({
  postId,
  postStatus = 'PUBLISHED',
  canModerate = false,
  onCommentAdded,
  composerSlot,
  composerInputRef,
  meAccountId,
  meAvatarUrl,
  meName,
}: PostCommentsPanelProps) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const internalInputRef = useRef<HTMLInputElement>(null);
  const activeInputRef = composerInputRef ?? internalInputRef;
  const canInteract = postStatus === 'PUBLISHED';
  const topLevelQueryKey = ['feed', 'comments', postId] as const;

  useEffect(() => {
    if (!scrollTargetId) return;
    const root = sectionRef.current;
    if (!root) return;
    const target = Array.from(root.querySelectorAll<HTMLElement>('[data-comment-id]')).find(
      (el) => el.dataset.commentId === scrollTargetId,
    );
    if (target) {
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'nearest' });
      }
      setScrollTargetId(null);
    }
  }, [scrollTargetId]);

  const commentsQuery = useInfiniteQuery({
    queryKey: topLevelQueryKey,
    queryFn: ({ pageParam }) =>
      feedApi.listComments(postId, {
        cursor: pageParam,
        limit: 10,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const comments = useMemo(() => mergeCommentPages(commentsQuery.data), [commentsQuery.data]);

  const addCommentMutation = useMutation({
    mutationFn: (content: string) =>
      feedApi.createComment(postId, content, undefined, extractMentionedProfileIds(content)),
    onSuccess: (created: FeedCommentView) => {
      const current = queryClient.getQueryData<
        InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
      >(topLevelQueryKey);
      const lastPage = current?.pages[current.pages.length - 1];

      if (!current || current.pages.length === 0 || lastPage?.nextCursor === null) {
        queryClient.setQueryData<
          InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
        >(topLevelQueryKey, (old) => {
          if (!old || old.pages.length === 0) {
            return {
              pages: [{ items: [created], nextCursor: null }],
              pageParams: [undefined],
            };
          }
          const lastIdx = old.pages.length - 1;
          const nextPages = old.pages.map((page, idx) =>
            idx === lastIdx
              ? {
                  ...page,
                  items: page.items.some((item) => item.id === created.id)
                    ? page.items
                    : [...page.items, created],
                }
              : page,
          );
          return { ...old, pages: nextPages };
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: topLevelQueryKey });
      }
      setDraft('');
      setScrollTargetId(created.id);
      activeInputRef.current?.focus();
      onCommentAdded();
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatCommentError(err)));
    },
  });

  const commentMentionListId = useId();
  const commentMentionPicker = useMentionPicker({
    value: draft,
    onChange: setDraft,
    postId,
    enabled: canInteract && !addCommentMutation.isPending,
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !canInteract || addCommentMutation.isPending) return;
    commentMentionPicker.close();
    addCommentMutation.mutate(trimmed);
  }

  const composerElement = canInteract ? (
    <form className="fd-cmt-form fd-mention-wrap" onSubmit={onSubmit}>
      <Avatar
        src={meAvatarUrl ?? null}
        name={meName ?? undefined}
        size={36}
        tone="hoe"
        decorative
      />
      <input
        ref={activeInputRef}
        type="text"
        className="fd-cmt-input"
        placeholder={t('Viết bình luận')}
        aria-label={t('Viết bình luận')}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={commentMentionPicker.isOpen}
        aria-controls={commentMentionPicker.isOpen ? commentMentionListId : undefined}
        aria-activedescendant={
          commentMentionPicker.isOpen &&
          commentMentionPicker.candidates[commentMentionPicker.activeIndex]
            ? `${commentMentionListId}-opt-${commentMentionPicker.activeIndex}`
            : undefined
        }
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commentMentionPicker.handleCursorChange(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) =>
          commentMentionPicker.handleCursorChange(
            e.currentTarget.value,
            e.currentTarget.selectionStart,
          )
        }
        onKeyDown={commentMentionPicker.handleKeyDown}
        readOnly={addCommentMutation.isPending}
        aria-busy={addCommentMutation.isPending || undefined}
      />
      {commentMentionPicker.isOpen && (
        <div
          id={commentMentionListId}
          className="fd-mention-menu fd-mention-menu--up"
          role="listbox"
          aria-label={t('Gợi ý nhắc tên')}
        >
          {commentMentionPicker.isLoading && commentMentionPicker.candidates.length === 0 ? (
            <div className="fd-mention-empty">{t('Đang tìm thành viên…')}</div>
          ) : (
            commentMentionPicker.candidates.map((candidate, idx) => {
              const isActive = idx === commentMentionPicker.activeIndex;
              return (
                <button
                  key={candidate.profileId}
                  id={`${commentMentionListId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`fd-mention-item${isActive ? ' is-active' : ''}`}
                  onMouseEnter={() => commentMentionPicker.setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commentMentionPicker.selectCandidate(candidate)}
                >
                  <span className="fd-mention-name">{candidate.fullName}</span>
                  {(candidate.branchName || candidate.generation != null) && (
                    <span className="fd-mention-meta">
                      {[
                        candidate.generation != null
                          ? t('Đời {generation}', { generation: candidate.generation })
                          : null,
                        candidate.branchName,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
      <Button
        type="submit"
        size="md"
        isLoading={addCommentMutation.isPending}
        disabled={!draft.trim() || addCommentMutation.isPending}
      >
        {t('Gửi')}
      </Button>
    </form>
  ) : (
    <div role="note" className="fd-cmt-locked">
      {t('Bài viết đã bị ẩn hoặc đã xóa, không thể bình luận hoặc trả lời.')}
    </div>
  );

  return (
    <div ref={sectionRef} className="fd-cmt-section">
      {commentsQuery.isLoading ? (
        <div className="fd-cmt-state">{t('Đang tải bình luận…')}</div>
      ) : commentsQuery.isError ? (
        <div role="alert" className="alert alert-error stack-xs">
          <span>{translateServerMessage(t, formatCommentError(commentsQuery.error))}</span>
          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void commentsQuery.refetch()}
            >
              {t('Thử tải lại bình luận')}
            </Button>
          </div>
        </div>
      ) : comments.length === 0 ? (
        <div className="fd-cmt-state">{t('Chưa có bình luận nào')}</div>
      ) : (
        <>
          {comments.map((comment) => (
            <CommentItemRow
              key={comment.id}
              postId={postId}
              comment={comment}
              listQueryKey={topLevelQueryKey}
              depth={0}
              canInteract={canInteract}
              canModerate={canModerate}
              meAccountId={meAccountId}
              onCommentAdded={onCommentAdded}
              onScrollToComment={setScrollTargetId}
            />
          ))}
          {commentsQuery.hasNextPage && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={commentsQuery.isFetchingNextPage}
                onClick={() => void commentsQuery.fetchNextPage()}
              >
                {t('Xem thêm bình luận')}
              </Button>
            </div>
          )}
        </>
      )}

      {composerSlot ? createPortal(composerElement, composerSlot) : composerElement}
    </div>
  );
}
