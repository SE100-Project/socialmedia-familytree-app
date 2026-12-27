import { api } from './api';
import type { PaginatedResult } from './genealogy-api';

export type FeedPostScope = 'TOAN_HO' | 'TRONG_CHI';
export type FeedReactionKind = 'LOVE' | 'LIKE' | 'CARE' | 'JOY';
export type FeedPostEmbedType = 'NORMAL' | 'MEMORIAL' | 'EVENT' | 'FUNDRAISING' | 'SHARE';
export type FeedPostCategory =
  | 'BAO_HY'
  | 'TIN_BUON'
  | 'KY_NIEM_GIA_DINH'
  | 'KHUYEN_HOC_THANH_TICH'
  | 'GOC_HOAI_NIEM';

export const FEED_POST_CATEGORIES: readonly FeedPostCategory[] = [
  'KY_NIEM_GIA_DINH',
  'BAO_HY',
  'TIN_BUON',
  'KHUYEN_HOC_THANH_TICH',
  'GOC_HOAI_NIEM',
] as const;

export const FEED_POST_CATEGORY_LABELS: Record<FeedPostCategory, string> = {
  BAO_HY: 'Báo hỷ',
  TIN_BUON: 'Tin buồn',
  KY_NIEM_GIA_DINH: 'Kỷ niệm gia đình',
  KHUYEN_HOC_THANH_TICH: 'Khuyến học–Thành tích',
  GOC_HOAI_NIEM: 'Góc hoài niệm',
};

export function resolvePostCategoryLabel(
  category?: string | null,
  categoryLabel?: string | null,
): string | null {
  if (categoryLabel?.trim()) return categoryLabel.trim();
  if (!category) return null;
  const upper = category.trim().toUpperCase();
  if (upper in FEED_POST_CATEGORY_LABELS) {
    return FEED_POST_CATEGORY_LABELS[upper as FeedPostCategory];
  }
  if (upper === 'THONG_BAO') return 'Thông báo';
  if (upper === 'SU_KIEN') return 'Sự kiện gia tộc';
  if (upper === 'CHUNG' || upper === 'KY_NIEM') return FEED_POST_CATEGORY_LABELS.KY_NIEM_GIA_DINH;
  return category.trim() || null;
}

export interface FeedPostMediaItem {
  id: string;
  postId: string;
  mediaAssetId: string | null;
  kind: 'IMAGE' | 'VIDEO';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  sortOrder: number;
  caption: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  expiresInSeconds: number | null;
  createdAt: string;
}

export interface FeedPostView {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: FeedPostScope;
  category: string;
  categoryLabel?: string;
  status?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
  embedType?: FeedPostEmbedType;
  embedPayload?: Record<string, unknown> | null;
  authorId: string;
  authorName: string;
  author?: {
    id: string | null;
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
  media?: FeedPostMediaItem[];
  mediaCount?: number;
  /** Optional preview images (legacy mock demo photos) */
  images?: string[];
}

export interface FeedCommentView {
  id: string;
  postId: string;
  parentCommentId?: string | null;
  depth?: number;
  status?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
  isDeleted?: boolean;
  authorId: string | null;
  authorName: string;
  authorAvatarUrl?: string | null;
  content: string;
  createdAt: string;
  replyCount?: number;
  reactionCount?: number;
  reactionCounts?: Record<string, number>;
  myReaction?: FeedReactionKind | null;
}

export interface FeedCommentReactionResult {
  postId: string;
  commentId: string;
  myReaction: FeedReactionKind | null;
  reactionCount: number;
  reactionCounts: Record<string, number>;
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
    mediaItems?: Array<{
      mediaId: string;
      caption?: string | null;
      sortOrder?: number;
    }>;
  }) {
    return api<FeedPostView>('/posts', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async listComments(
    postId: string,
    params?: { parentCommentId?: string; cursor?: string; limit?: number },
  ): Promise<PaginatedResult<FeedCommentView>> {
    const qs = new URLSearchParams();
    if (params?.parentCommentId) qs.set('parentCommentId', params.parentCommentId);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    const res = await api<PaginatedResult<FeedCommentView> | FeedCommentView[]>(
      `/posts/${encodeURIComponent(postId)}/comments${query ? `?${query}` : ''}`,
    );
    return Array.isArray(res) ? { items: res, nextCursor: null } : res;
  },

  createComment(postId: string, content: string, parentCommentId?: string) {
    return api<FeedCommentView>(`/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      body: JSON.stringify(parentCommentId ? { content, parentCommentId } : { content }),
    });
  },

  putCommentReaction(postId: string, commentId: string, kind: FeedReactionKind | null) {
    return api<FeedCommentReactionResult>(
      `/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/reaction`,
      {
        method: 'PUT',
        body: JSON.stringify({ kind }),
      },
    );
  },

  deleteComment(postId: string, commentId: string) {
    return api<{
      id: string;
      postId: string;
      status: string;
      preservedChildren: boolean;
      replyCount: number;
    }>(`/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
  },

  putReaction(postId: string, kind: FeedReactionKind | null) {
    return api<FeedReactionResult>(`/posts/${encodeURIComponent(postId)}/reaction`, {
      method: 'PUT',
      body: JSON.stringify({ kind }),
    });
  },
};
