import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { feedApi, type FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useToast } from '../ui';
import {
  cancelFeedCaches,
  restoreFeedCaches,
  snapshotFeedCaches,
  updatePostInFeedCaches,
} from './feed-cache';
import { formatFeedError } from './feed-labels';
import { applyOptimisticReaction } from './PostCommentsPanel';

export function usePostActions() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useT();

  const reactionMutation = useMutation({
    mutationFn: ({ postId, kind }: { postId: string; kind: FeedReactionKind | null }) =>
      feedApi.putReaction(postId, kind),
    onMutate: async ({ postId, kind }) => {
      await cancelFeedCaches(queryClient);
      const snapshot = snapshotFeedCaches(queryClient);
      updatePostInFeedCaches(queryClient, postId, (post) => {
        const optimistic = applyOptimisticReaction(post, kind);
        return { ...post, ...optimistic };
      });
      return { snapshot };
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
      restoreFeedCaches(queryClient, context?.snapshot);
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
  };
}
