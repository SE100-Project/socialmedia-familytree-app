import type { InfiniteData } from '@tanstack/react-query';
import type { FeedPostView } from '../../lib/feed-api';
import type { PaginatedResult } from '../../lib/genealogy-api';

// Presigned URL media có hạn 30 phút -> làm mới định kỳ sau 20 phút
export const FEED_SIGNED_URL_STALE_TIME_MS = 20 * 60 * 1000;
export const MIN_FEED_REFETCH_INTERVAL_MS = 1_000;
export const FEED_ERROR_RETRY_BASE_MS = 60 * 1000;
export const FEED_ERROR_RETRY_MAX_MS = 5 * 60 * 1000;
export const MAX_MEDIA_ERROR_REFETCHES = 2;
export const MEDIA_ERROR_REFETCH_COOLDOWN_MS = 3_000;

export type FeedPostsPage = PaginatedResult<FeedPostView> & {
  fetchedAt: number;
};

export function getRemainingSignedUrlMs(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  now = Date.now(),
  ttlMs = FEED_SIGNED_URL_STALE_TIME_MS,
): number {
  const pages = data?.pages;
  if (!pages || pages.length === 0) return ttlMs;
  let oldestFetchedAt = Infinity;
  for (const page of pages) {
    if (typeof page.fetchedAt === 'number' && page.fetchedAt < oldestFetchedAt) {
      oldestFetchedAt = page.fetchedAt;
    }
  }
  if (!Number.isFinite(oldestFetchedAt)) return ttlMs;
  const elapsed = Math.max(0, now - oldestFetchedAt);
  return Math.max(0, ttlMs - elapsed);
}

export function getFeedSignedUrlStaleTime(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  dataUpdatedAt: number,
  now = Date.now(),
  ttlMs = FEED_SIGNED_URL_STALE_TIME_MS,
): number {
  const remaining = getRemainingSignedUrlMs(data, now, ttlMs);
  if (remaining <= 0) return 0;
  const sinceDataUpdated = dataUpdatedAt > 0 ? Math.max(0, now - dataUpdatedAt) : 0;
  return sinceDataUpdated + remaining;
}

export function getFeedRefetchIntervalMs(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  options?: { isError?: boolean; consecutiveErrors?: number; now?: number; ttlMs?: number },
): number {
  if (options?.isError) {
    const attempts = Math.max(1, options.consecutiveErrors ?? 1);
    const backoff = FEED_ERROR_RETRY_BASE_MS * 2 ** (attempts - 1);
    return Math.min(FEED_ERROR_RETRY_MAX_MS, backoff);
  }
  const remaining = getRemainingSignedUrlMs(data, options?.now, options?.ttlMs);
  return remaining > 0 ? remaining : MIN_FEED_REFETCH_INTERVAL_MS;
}
