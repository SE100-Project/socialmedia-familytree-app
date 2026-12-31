import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';
import {
  feedApi,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
} from '../../lib/feed-api';
import { matchesPostCategory } from './feed-labels';
import {
  getFeedRefetchIntervalMs,
  getFeedSignedUrlStaleTime,
  MAX_MEDIA_ERROR_REFETCHES,
  MEDIA_ERROR_REFETCH_COOLDOWN_MS,
  type FeedPostsPage,
} from './feed-refresh';

export function useFeedPosts(options: {
  scope: 'ALL' | FeedPostScope;
  category?: FeedPostCategory | '';
  enabled?: boolean;
}) {
  const { scope, category = '', enabled = true } = options;
  const mediaErrorRetryCountsRef = useRef<Map<string, number>>(new Map());
  const lastMediaErrorRefetchAtRef = useRef(0);
  const consecutiveFeedErrorsRef = useRef<Record<string, number>>({});

  const errorBucket = category ? `${scope}:${category}` : scope;
  const queryKey = category
    ? (['feed', 'posts', scope, category] as const)
    : (['feed', 'posts', scope] as const);

  const feedQuery = useInfiniteQuery({
    queryKey,
    enabled,
    queryFn: async ({ pageParam }): Promise<FeedPostsPage> => {
      try {
        const page = await feedApi.listPosts({
          scope,
          ...(category ? { category } : {}),
          cursor: pageParam,
          limit: 10,
        });
        consecutiveFeedErrorsRef.current[errorBucket] = 0;
        return { ...page, fetchedAt: Date.now() };
      } catch (err) {
        consecutiveFeedErrorsRef.current[errorBucket] =
          (consecutiveFeedErrorsRef.current[errorBucket] ?? 0) + 1;
        throw err;
      }
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: (query) =>
      getFeedSignedUrlStaleTime(query.state.data, query.state.dataUpdatedAt),
    refetchInterval: (query) =>
      getFeedRefetchIntervalMs(query.state.data, {
        isError: query.state.status === 'error',
        consecutiveErrors: consecutiveFeedErrorsRef.current[errorBucket] ?? 1,
      }),
    refetchOnWindowFocus: true,
    refetchOnMount: (query) =>
      Date.now() - query.state.dataUpdatedAt > 30_000 ? 'always' : true,
  });

  const requestMediaRefresh = useCallback(
    (mediaKey: string) => {
      if (feedQuery.isFetching) return;
      const attempts = mediaErrorRetryCountsRef.current.get(mediaKey) ?? 0;
      if (attempts >= MAX_MEDIA_ERROR_REFETCHES) return;
      const now = Date.now();
      if (now - lastMediaErrorRefetchAtRef.current < MEDIA_ERROR_REFETCH_COOLDOWN_MS) {
        return;
      }
      mediaErrorRetryCountsRef.current.set(mediaKey, attempts + 1);
      lastMediaErrorRefetchAtRef.current = now;
      void feedQuery.refetch();
    },
    [feedQuery],
  );

  const markMediaLoaded = useCallback((mediaKey: string) => {
    mediaErrorRetryCountsRef.current.delete(mediaKey);
  }, []);

  const loadedPosts: FeedPostView[] = useMemo(
    () => feedQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [feedQuery.data],
  );

  const posts: FeedPostView[] = useMemo(
    () => (category ? loadedPosts.filter((post) => matchesPostCategory(post, category)) : loadedPosts),
    [loadedPosts, category],
  );

  return {
    feedQuery,
    loadedPosts,
    posts,
    requestMediaRefresh,
    markMediaLoaded,
  };
}
