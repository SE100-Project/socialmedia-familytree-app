import { api } from './api';
import type { PaginatedResult } from './genealogy-api';

export type FeedPostScope = 'TOAN_HO' | 'TRONG_CHI';
export type FeedReactionKind = 'LOVE' | 'LIKE' | 'CARE' | 'JOY';

export interface FeedPostView {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: FeedPostScope;
  category: string;
  authorId: string;
  authorName: string;
  author?: {
    id: string;
    profileId: string | null;
    displayName: string;
    isAnonymous: boolean;
    branchId: string | null;
    generation: number | null;
    avatarUrl?: string | null;
  };
  content: string;
  pinned: boolean;
  official: boolean;
  createdAt: string;
  reactionCount: number;
  reactionCounts: Record<string, number>;
  myReaction: FeedReactionKind | null;
  commentCount: number;
  /** Optional preview images (used when backend attachments or mock demo photos exist) */
  images?: string[];
}

export interface FeedCommentView {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  content: string;
  createdAt: string;
}

export interface FeedReactionResult {
  postId: string;
  myReaction: FeedReactionKind | null;
  reactionCount: number;
  reactionCounts: Record<string, number>;
}

export const feedApi = {
  listPosts(params?: {
    scope?: 'ALL' | FeedPostScope;
    category?: string;
    cursor?: string;
    limit?: number;
  }) {
    const qs = new URLSearchParams();
    if (params?.scope && params.scope !== 'ALL') qs.set('scope', params.scope);
    if (params?.category) qs.set('category', params.category);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return api<PaginatedResult<FeedPostView>>(`/posts${query ? `?${query}` : ''}`);
  },

  createPost(body: {
    content: string;
    scope?: FeedPostScope;
    branchId?: string;
    category?: string;
  }) {
    return api<FeedPostView>('/posts', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  listComments(postId: string, params?: { cursor?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return api<PaginatedResult<FeedCommentView> | FeedCommentView[]>(
      `/posts/${encodeURIComponent(postId)}/comments${query ? `?${query}` : ''}`,
    ).then((res): PaginatedResult<FeedCommentView> =>
      Array.isArray(res) ? { items: res, nextCursor: null } : res,
    );
  },

  createComment(postId: string, content: string) {
    return api<FeedCommentView>(`/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  },

  putReaction(postId: string, kind: FeedReactionKind | null) {
    return api<FeedReactionResult>(`/posts/${encodeURIComponent(postId)}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ kind }),
    });
  },
};
