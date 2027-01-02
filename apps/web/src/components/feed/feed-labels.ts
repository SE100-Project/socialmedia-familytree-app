import { HandHeart, Heart, Smile, ThumbsUp, type LucideIcon } from 'lucide-react';
import { ApiError } from '../../lib/api';
import {
  FEED_POST_CATEGORY_LABELS,
  resolvePostCategoryLabel,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
  type FeedReactionKind,
} from '../../lib/feed-api';
import { REACTION_LABELS } from '../../lib/feed-format';
import type { Translate } from '../../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, isPureTechSupport, type Me } from '../../lib/me';

export const REACTION_ORDER: readonly FeedReactionKind[] = ['LOVE', 'LIKE', 'CARE', 'JOY'];

export interface ReactionVisualMeta {
  kind: FeedReactionKind;
  labelKey: string;
  icon: LucideIcon;
  filled: boolean;
  badgeClass: string;
}

export const REACTION_META: Record<FeedReactionKind, ReactionVisualMeta> = {
  LOVE: {
    kind: 'LOVE',
    labelKey: REACTION_LABELS.LOVE,
    icon: Heart,
    filled: true,
    badgeClass: 'fd-rx-badge--love',
  },
  LIKE: {
    kind: 'LIKE',
    labelKey: REACTION_LABELS.LIKE,
    icon: ThumbsUp,
    filled: false,
    badgeClass: 'fd-rx-badge--like',
  },
  CARE: {
    kind: 'CARE',
    labelKey: REACTION_LABELS.CARE,
    icon: HandHeart,
    filled: false,
    badgeClass: 'fd-rx-badge--care',
  },
  JOY: {
    kind: 'JOY',
    labelKey: REACTION_LABELS.JOY,
    icon: Smile,
    filled: false,
    badgeClass: 'fd-rx-badge--joy',
  },
};

export function normalizeCategoryDisplayKey(rawLabel: string | null | undefined): string | null {
  if (!rawLabel) return null;
  const trimmed = rawLabel.trim();
  if (!trimmed) return null;
  if (trimmed === 'Khuyến học–Thành tích') return 'Khuyến học, thành tích';
  return trimmed;
}

export function getCategoryOptionLabel(category: FeedPostCategory, t: Translate): string {
  const key = normalizeCategoryDisplayKey(FEED_POST_CATEGORY_LABELS[category]) ?? category;
  return t(key);
}

const RAW_CATEGORY_CODE_RE = /^[A-Z0-9_]+$/;

export function getPostCategoryDisplayLabel(
  category: string | null | undefined,
  categoryLabel: string | null | undefined,
  t: Translate,
): string | null {
  if (category?.trim().toUpperCase() === 'KHONG_CHUYEN_MUC') return null;
  const resolved = resolvePostCategoryLabel(category, categoryLabel);
  const key = normalizeCategoryDisplayKey(resolved);
  if (!key) return null;
  if (!categoryLabel?.trim() && RAW_CATEGORY_CODE_RE.test(key)) {
    return null;
  }
  return t(key);
}

export function matchesPostCategory(
  post: { category?: string | null; categoryLabel?: string | null },
  selectedCategory: FeedPostCategory | '',
): boolean {
  if (!selectedCategory) return true;
  const postCode = post.category?.trim().toUpperCase();
  if (postCode && postCode === selectedCategory) return true;
  const postResolved = normalizeCategoryDisplayKey(
    resolvePostCategoryLabel(post.category, post.categoryLabel),
  );
  const targetResolved = normalizeCategoryDisplayKey(resolvePostCategoryLabel(selectedCategory));
  return Boolean(postResolved && targetResolved && postResolved === targetResolved);
}

export function getScopeOptionLabel(
  scope: FeedPostScope,
  branchName: string | null | undefined,
  t: Translate,
): string {
  if (scope === 'TOAN_HO') return t('Toàn họ');
  const trimmed = branchName?.trim();
  return trimmed || t('Chi của tôi');
}

export function getPostScopeLabel(
  scope: FeedPostScope,
  branchName: string | null | undefined,
  t: Translate,
): string {
  if (scope === 'TOAN_HO') return t('Toàn họ');
  const trimmed = branchName?.trim();
  return trimmed || t('Trong chi');
}

export const FEED_NETWORK_ERROR =
  'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';
export const FEED_DEFAULT_ERROR =
  'Không thể thực hiện thao tác trên bảng tin. Vui lòng thử lại.';

export function formatFeedError(err: unknown): string {
  if (
    err instanceof TypeError ||
    (err instanceof Error && err.message === 'Failed to fetch')
  ) {
    return FEED_NETWORK_ERROR;
  }
  if (err instanceof ApiError && err.message) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return FEED_DEFAULT_ERROR;
}

export function canModerateFeedPost(
  user: Me | null | undefined,
  post: Pick<FeedPostView, 'scope' | 'branchId'>,
): boolean {
  if (!user || isPureTechSupport(user)) return false;
  if (isClanHead(user)) return true;
  if (post.scope !== 'TRONG_CHI' || !post.branchId) return false;
  return getManagedBranchIds(user).includes(post.branchId);
}

export function isSystemGeneratedPost(post: Pick<FeedPostView, 'embedPayload'>): boolean {
  return Boolean(post.embedPayload && post.embedPayload.systemGenerated === true);
}
