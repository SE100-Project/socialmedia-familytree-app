import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import type { FeedPostView } from '../../lib/feed-api';
import type { PaginatedResult } from '../../lib/genealogy-api';
import type { FeedPostsPage } from './feed-refresh';

export type FeedCacheSnapshot = {
  infiniteEntries: Array<[QueryKey, InfiniteData<FeedPostsPage, string | undefined> | undefined]>;
  profileEntries: Array<[QueryKey, PaginatedResult<FeedPostView> | undefined]>;
};

export async function cancelFeedCaches(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: ['feed', 'posts'] }),
    queryClient.cancelQueries({ queryKey: ['feed', 'profile-posts'] }),
  ]);
}

export function snapshotFeedCaches(queryClient: QueryClient): FeedCacheSnapshot {
  return {
    infiniteEntries: queryClient.getQueriesData<InfiniteData<FeedPostsPage, string | undefined>>({
      queryKey: ['feed', 'posts'],
    }),
    profileEntries: queryClient.getQueriesData<PaginatedResult<FeedPostView>>({
      queryKey: ['feed', 'profile-posts'],
    }),
  };
}

export function restoreFeedCaches(
  queryClient: QueryClient,
  snapshot: FeedCacheSnapshot | undefined,
): void {
  if (!snapshot) return;
  for (const [key, data] of snapshot.infiniteEntries) {
    queryClient.setQueryData(key, data);
  }
  for (const [key, data] of snapshot.profileEntries) {
    queryClient.setQueryData(key, data);
  }
}

export function updatePostInFeedCaches(
  queryClient: QueryClient,
  postId: string,
  updater: (post: FeedPostView) => FeedPostView,
): void {
  queryClient.setQueriesData<InfiniteData<FeedPostsPage, string | undefined>>(
    { queryKey: ['feed', 'posts'] },
    (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.map((post) => (post.id === postId ? updater(post) : post)),
        })),
      };
    },
  );

  queryClient.setQueriesData<PaginatedResult<FeedPostView>>(
    { queryKey: ['feed', 'profile-posts'] },
    (old) => {
      if (!old || !Array.isArray(old.items)) return old;
      return {
        ...old,
        items: old.items.map((post) => (post.id === postId ? updater(post) : post)),
      };
    },
  );
}

export function invalidateFeedCaches(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
  void queryClient.invalidateQueries({ queryKey: ['feed', 'profile-posts'] });
}
