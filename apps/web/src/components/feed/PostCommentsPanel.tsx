import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  Heart,
  MessageSquareReply,
  Smile,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import {
  feedApi,
  type FeedCommentReactionResult,
  type FeedCommentView,
  type FeedReactionKind,
} from '../../lib/feed-api';
import type { PaginatedResult } from '../../lib/genealogy-api';
import { ApiError } from '../../lib/api';
import { formatRelativeTime, REACTION_LABELS } from '../../lib/feed-format';
import { Avatar, Button, useToast } from '../ui';

const REACTION_ICONS: Record<FeedReactionKind, typeof Heart> = {
  LOVE: Heart,
  LIKE: ThumbsUp,
  CARE: Sparkles,
  JOY: Smile,
};

const MAX_REPLY_DEPTH = 2;

function formatCommentError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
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
  onCommentAdded,
}: {
  postId: string;
  comment: FeedCommentView;
  listQueryKey: readonly unknown[];
  depth: number;
  canInteract: boolean;
  onCommentAdded: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [showReplies, setShowReplies] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [reactionOpen, setReactionOpen] = useState(false);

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
    mutationFn: (content: string) => feedApi.createComment(postId, content, comment.id),
    onSuccess: (created) => {
      setShowReplies(true);
      const currentReplies = queryClient.getQueryData<
        InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
      >(repliesQueryKey);
      const lastReplyPage = currentReplies?.pages[currentReplies.pages.length - 1];

      if (currentReplies && currentReplies.pages.length > 0 && lastReplyPage?.nextCursor === null) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>>(
          repliesQueryKey,
          (old) => {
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
          },
        );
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
      onCommentAdded();
    },
    onError: (err) => {
      toast.show('error', formatCommentError(err));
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
      toast.show('error', formatCommentError(err));
    },
  });

  function onSubmitReply(e: FormEvent) {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || replyMutation.isPending) return;
    replyMutation.mutate(trimmed);
  }

  const myReaction = comment.myReaction ?? null;
  const reactionCount = comment.reactionCount ?? 0;
  const ActiveIcon = myReaction ? REACTION_ICONS[myReaction] : Heart;

  return (
    <div
      className={`feed-comment-node${effectiveDepth > 0 ? ' feed-comment-node--nested' : ''}`}
      data-comment-depth={effectiveDepth}
    >
      <div className="feed-comment-item">
        <Avatar
          src={isDeleted ? null : (comment.authorAvatarUrl ?? null)}
          name={isDeleted ? '?' : comment.authorName}
          size="sm"
          decorative
        />
        <div className="feed-comment-body-wrap">
          <div className={`feed-comment-bubble${isDeleted ? ' is-deleted' : ''}`}>
            <div className="feed-comment-author">
              {isDeleted ? 'Thành viên' : comment.authorName}{' '}
              <span className="feed-comment-time">
                · {formatRelativeTime(new Date(comment.createdAt).getTime())}
              </span>
            </div>
            <div className={isDeleted || isHidden ? 'feed-comment-deleted-text' : undefined}>
              {isDeleted
                ? 'Bình luận này đã bị xóa.'
                : isHidden
                  ? comment.content || 'Bình luận đã bị ẩn.'
                  : comment.content}
            </div>
          </div>

          <div className="feed-comment-actions">
            {!isDeleted && !isHidden && (
              <div
                className="comment-reaction-wrap"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) {
                    setReactionOpen(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setReactionOpen(false);
                }}
              >
                <button
                  type="button"
                  className={`feed-comment-action-btn${myReaction ? ' is-active' : ''}`}
                  aria-expanded={reactionOpen}
                  disabled={!canInteract || commentReactionMutation.isPending}
                  onClick={() => setReactionOpen((prev) => !prev)}
                >
                  <ActiveIcon
                    size={13}
                    aria-hidden="true"
                    fill={myReaction === 'LOVE' ? 'currentColor' : 'none'}
                  />
                  <span>{myReaction ? REACTION_LABELS[myReaction] : 'Cảm xúc'}</span>
                  {reactionCount > 0 && (
                    <span className="feed-comment-count">{reactionCount}</span>
                  )}
                </button>

                {reactionOpen && (
                  <div
                    className="reaction-popover reaction-popover--compact"
                    role="group"
                    aria-label="Chọn cảm xúc cho bình luận"
                  >
                    {(Object.keys(REACTION_LABELS) as FeedReactionKind[]).map((key) => {
                      const RIcon = REACTION_ICONS[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          className="reaction-chip"
                          aria-pressed={myReaction === key}
                          onClick={() => {
                            setReactionOpen(false);
                            commentReactionMutation.mutate(myReaction === key ? null : key);
                          }}
                        >
                          <RIcon size={13} aria-hidden="true" />
                          <span>{REACTION_LABELS[key]}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {canReply && (
              <button
                type="button"
                className="feed-comment-action-btn"
                aria-expanded={replyOpen}
                onClick={() => setReplyOpen((prev) => !prev)}
              >
                <MessageSquareReply size={13} aria-hidden="true" />
                <span>Trả lời</span>
              </button>
            )}

            {replyCount > 0 && (
              <button
                type="button"
                className="feed-comment-action-btn feed-comment-branch-toggle"
                aria-expanded={showReplies}
                onClick={() => setShowReplies((prev) => !prev)}
              >
                {showReplies ? (
                  <>
                    <ChevronDown size={14} aria-hidden="true" />
                    <span>Thu gọn phản hồi</span>
                  </>
                ) : (
                  <>
                    <ChevronRight size={14} aria-hidden="true" />
                    <span>Xem {replyCount} phản hồi</span>
                  </>
                )}
              </button>
            )}
          </div>

          {replyOpen && canReply && (
            <form className="feed-comment-form feed-comment-reply-form" onSubmit={onSubmitReply}>
              <input
                type="text"
                className="ui-input"
                style={{ minHeight: 34, borderRadius: 999 }}
                placeholder={`Trả lời ${comment.authorName}...`}
                aria-label={`Trả lời bình luận của ${comment.authorName}`}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                disabled={replyMutation.isPending}
              />
              <Button
                type="submit"
                size="sm"
                isLoading={replyMutation.isPending}
                disabled={!replyDraft.trim() || replyMutation.isPending}
              >
                Gửi
              </Button>
            </form>
          )}

          {showReplies && (
            <div className="feed-comment-replies">
              {repliesQuery.isLoading ? (
                <div className="feed-comment-state">Đang tải phản hồi…</div>
              ) : repliesQuery.isError ? (
                <div role="alert" className="alert alert-error">
                  <span>{formatCommentError(repliesQuery.error)}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void repliesQuery.refetch()}
                  >
                    Thử lại
                  </Button>
                </div>
              ) : replies.length === 0 ? (
                <div className="feed-comment-state">Chưa có phản hồi nào.</div>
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
                      onCommentAdded={onCommentAdded}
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
                        Xem thêm phản hồi
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PostCommentsPanel({
  postId,
  postStatus = 'PUBLISHED',
  onCommentAdded,
}: {
  postId: string;
  postStatus?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
  onCommentAdded: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const canInteract = postStatus === 'PUBLISHED';
  const topLevelQueryKey = ['feed', 'comments', postId] as const;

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
    mutationFn: (content: string) => feedApi.createComment(postId, content),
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
      onCommentAdded();
    },
    onError: (err) => {
      toast.show('error', formatCommentError(err));
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !canInteract || addCommentMutation.isPending) return;
    addCommentMutation.mutate(trimmed);
  }

  return (
    <div className="feed-comments">
      {commentsQuery.isLoading ? (
        <div className="feed-comment-state">Đang tải bình luận…</div>
      ) : commentsQuery.isError ? (
        <div role="alert" className="alert alert-error stack-xs">
          <span>{formatCommentError(commentsQuery.error)}</span>
          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void commentsQuery.refetch()}
            >
              Thử tải lại bình luận
            </Button>
          </div>
        </div>
      ) : comments.length === 0 ? (
        <div className="feed-comment-state">
          Chưa có bình luận nào. Hãy là người đầu tiên chia sẻ ý kiến!
        </div>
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
              onCommentAdded={onCommentAdded}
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
                Xem thêm bình luận
              </Button>
            </div>
          )}
        </>
      )}

      {canInteract ? (
        <form className="feed-comment-form" onSubmit={onSubmit}>
          <input
            type="text"
            className="ui-input"
            style={{ minHeight: 38, borderRadius: 999 }}
            placeholder="Viết bình luận gia đình..."
            aria-label="Viết bình luận"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={addCommentMutation.isPending}
          />
          <Button
            type="submit"
            size="sm"
            isLoading={addCommentMutation.isPending}
            disabled={!draft.trim() || addCommentMutation.isPending}
          >
            Gửi
          </Button>
        </form>
      ) : (
        <div role="note" className="feed-comment-locked">
          Bài viết đã bị ẩn hoặc đã xóa, không thể bình luận hoặc trả lời.
        </div>
      )}
    </div>
  );
}
