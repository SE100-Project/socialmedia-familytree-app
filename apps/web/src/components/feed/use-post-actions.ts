import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import {
  feedApi,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
  type FeedReactionKind,
} from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useToast } from '../ui';
import {
  cancelFeedCaches,
  invalidateFeedCaches,
  prependPostToFeedCaches,
  removePostFromFeedCaches,
  updatePostInFeedCaches,
} from './feed-cache';
import { formatFeedError } from './feed-labels';
import { applyOptimisticReaction } from './PostCommentsPanel';

type ReactionFields = Pick<FeedPostView, 'myReaction' | 'reactionCount' | 'reactionCounts'>;

export function usePostActions() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useT();

  const reactionMutation = useMutation({
    mutationFn: ({ postId, kind }: { postId: string; kind: FeedReactionKind | null }) =>
      feedApi.putReaction(postId, kind),
    onMutate: async ({ postId, kind }) => {
      await cancelFeedCaches(queryClient);
      let previous = null as ReactionFields | null;
      updatePostInFeedCaches(queryClient, postId, (post) => {
        previous ??= {
          myReaction: post.myReaction,
          reactionCount: post.reactionCount,
          reactionCounts: post.reactionCounts,
        };
        const optimistic = applyOptimisticReaction(post, kind);
        return { ...post, ...optimistic };
      });
      return { postId, previous };
    },
    onSuccess: (result) => {
      updatePostInFeedCaches(queryClient, result.postId, (post) => ({
        ...post,
        myReaction: result.myReaction,
        reactionCount: result.reactionCount,
        reactionCounts: result.reactionCounts,
      }));
    },
    onError: (err, _vars, context) => {
      const previous = context?.previous;
      if (context && previous) {
        updatePostInFeedCaches(queryClient, context.postId, (post) => ({ ...post, ...previous }));
      }
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const reactToPost = useCallback(
    (postId: string, kind: FeedReactionKind | null) => {
      reactionMutation.mutate({ postId, kind });
    },
    [reactionMutation],
  );

  const isReactingPost = useCallback(
    (postId: string) =>
      reactionMutation.isPending && reactionMutation.variables?.postId === postId,
    [reactionMutation.isPending, reactionMutation.variables?.postId],
  );

  const pinMutation = useMutation({
    mutationFn: ({
      postId,
      pinned,
      official,
    }: {
      postId: string;
      pinned?: boolean;
      official?: boolean;
    }) => feedApi.pinPost(postId, { pinned, official }),
    onSuccess: (updated, vars) => {
      updatePostInFeedCaches(queryClient, updated.id, (prev) => ({ ...prev, ...updated }));
      invalidateFeedCaches(queryClient);
      if (vars.pinned !== undefined) {
        toast.show('success', vars.pinned ? t('Đã ghim bài viết') : t('Đã bỏ ghim bài viết'));
      } else if (vars.official !== undefined) {
        toast.show(
          'success',
          vars.official
            ? t('Đã đánh dấu thông báo chính thức')
            : t('Đã bỏ đánh dấu thông báo chính thức'),
        );
      }
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const editPostMutation = useMutation({
    mutationFn: ({
      postId,
      content,
      category,
    }: {
      postId: string;
      content: string;
      category: FeedPostCategory;
    }) => feedApi.updatePost(postId, { content, category }),
    onSuccess: (updated) => {
      updatePostInFeedCaches(queryClient, updated.id, (prev) => ({ ...prev, ...updated }));
      toast.show('success', t('Đã cập nhật bài viết'));
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const hidePostMutation = useMutation({
    mutationFn: ({ postId, reason }: { postId: string; reason?: string }) =>
      feedApi.updatePost(postId, { status: 'HIDDEN', reason }),
    onSuccess: (_res, vars) => {
      removePostFromFeedCaches(queryClient, vars.postId);
      toast.show('success', t('Đã ẩn bài viết'));
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const deletePostMutation = useMutation({
    mutationFn: ({ postId, reason }: { postId: string; reason?: string }) =>
      feedApi.deletePost(postId, reason),
    onSuccess: (_res, vars) => {
      removePostFromFeedCaches(queryClient, vars.postId);
      toast.show('success', t('Đã xóa bài viết'));
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const sharePostMutation = useMutation({
    mutationFn: ({
      postId,
      message,
      scope,
      branchId,
    }: {
      postId: string;
      message?: string;
      scope: FeedPostScope;
      branchId?: string;
    }) => feedApi.sharePost(postId, { message, scope, branchId }),
    onSuccess: (created) => {
      prependPostToFeedCaches(queryClient, created);
      invalidateFeedCaches(queryClient);
      toast.show('success', t('Đã chia sẻ bài viết'));
    },
    onError: (err) => {
      toast.show('error', translateServerMessage(t, formatFeedError(err)));
    },
  });

  const incrementCommentCount = useCallback(
    (postId: string) => {
      updatePostInFeedCaches(queryClient, postId, (post) => ({
        ...post,
        commentCount: post.commentCount + 1,
      }));
    },
    [queryClient],
  );

  return {
    reactToPost,
    isReactingPost,
    incrementCommentCount,
    pinPost: pinMutation.mutateAsync,
    isPinning: pinMutation.isPending,
    editPost: editPostMutation.mutateAsync,
    isEditingPost: editPostMutation.isPending,
    hidePost: hidePostMutation.mutateAsync,
    isHidingPost: hidePostMutation.isPending,
    deletePost: deletePostMutation.mutateAsync,
    isDeletingPost: deletePostMutation.isPending,
    sharePost: sharePostMutation.mutateAsync,
    isSharingPost: sharePostMutation.isPending,
  };
}
