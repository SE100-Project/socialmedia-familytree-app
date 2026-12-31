import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import {
  genealogyApi,
  type JoinRequestInboxItem,
  type PaginatedResult,
} from '../../lib/genealogy-api';

const MAX_PAGES = 20;

/** Máy chủ không có API lấy một đơn, nên tìm trong danh sách đã tải trước. */
export function findLoadedJoinRequest(
  client: QueryClient,
  id: string,
): { item: JoinRequestInboxItem; updatedAt: number } | null {
  for (const query of client.getQueryCache().findAll({ queryKey: ['join-requests'] })) {
    if (query.state.isInvalidated) continue;
    const data = query.state.data as
      | InfiniteData<PaginatedResult<JoinRequestInboxItem>>
      | { items?: JoinRequestInboxItem[] }
      | null
      | undefined;
    if (!data) continue;
    const items =
      'pages' in data
        ? data.pages.flatMap((page) => page.items)
        : 'items' in data
          ? (data.items ?? [])
          : [];
    const item = items.find((request) => request.id === id);
    if (item) return { item, updatedAt: query.state.dataUpdatedAt };
  }
  return null;
}

export async function fetchJoinRequest(id: string): Promise<JoinRequestInboxItem | null> {
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await genealogyApi.listJoinRequests({ limit: 50, cursor });
    const found = result.items.find((request) => request.id === id);
    if (found) return found;
    const next = result.nextCursor ?? undefined;
    if (!next || seen.has(next)) return null;
    seen.add(next);
    cursor = next;
  }
  return null;
}
