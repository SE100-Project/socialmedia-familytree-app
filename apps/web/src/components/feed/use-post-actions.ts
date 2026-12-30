import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { feedApi, type FeedPostView, type FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useToast } from '../ui';
import { cancelFeedCaches, updatePostInFeedCaches } from './feed-cache';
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
