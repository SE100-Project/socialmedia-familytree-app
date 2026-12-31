import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { FeedPostView } from '../../lib/feed-api';
import type { PaginatedResult } from '../../lib/genealogy-api';
import type { FeedPostsPage } from './feed-refresh';

export async function cancelFeedCaches(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: ['feed', 'posts'] }),
    queryClient.cancelQueries({ queryKey: ['feed', 'profile-posts'] }),
  ]);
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

export function removePostFromFeedCaches(queryClient: QueryClient, postId: string): void {
  queryClient.setQueriesData<InfiniteData<FeedPostsPage, string | undefined>>(
    { queryKey: ['feed', 'posts'] },
    (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.filter((post) => post.id !== postId),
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
        items: old.items.filter((post) => post.id !== postId),
      };
    },
  );
}

export function prependPostToFeedCaches(queryClient: QueryClient, created: FeedPostView): void {
  queryClient.setQueriesData<InfiniteData<FeedPostsPage, string | undefined>>(
    { queryKey: ['feed', 'posts'] },
    (old) => {
      if (!old || old.pages.length === 0) return old;
      const firstPage = old.pages[0];
      if (firstPage.items.some((p) => p.id === created.id)) return old;
      return {
        ...old,
        pages: [
          { ...firstPage, items: [created, ...firstPage.items] },
          ...old.pages.slice(1),
        ],
      };
    },
  );
}

export function invalidateFeedCaches(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
  void queryClient.invalidateQueries({ queryKey: ['feed', 'profile-posts'] });
}
