import { PostEmbedType } from '@prisma/client';

export const POST_SCOPES = ['TOAN_HO', 'TRONG_CHI'] as const;
export type PostScopeDto = (typeof POST_SCOPES)[number];

/**
 * 5 chuyên mục bài viết theo thiết kế UI-13 / UC-19:
 *   - BAO_HY: Báo hỷ
 *   - TIN_BUON: Tin buồn
 *   - KY_NIEM_GIA_DINH: Kỷ niệm gia đình
 *   - KHUYEN_HOC_THANH_TICH: Khuyến học–Thành tích
 *   - GOC_HOAI_NIEM: Góc hoài niệm
 */
export const POST_CATEGORIES = [
  'KHONG_CHUYEN_MUC',
  'BAO_HY',
  'TIN_BUON',
  'KY_NIEM_GIA_DINH',
  'KHUYEN_HOC_THANH_TICH',
  'GOC_HOAI_NIEM',
] as const;
export type PostCategoryDto = (typeof POST_CATEGORIES)[number];

export const DEFAULT_POST_CATEGORY: PostCategoryDto = 'KY_NIEM_GIA_DINH';

export const POST_CATEGORY_LABELS: Record<PostCategoryDto, string> = {
  KHONG_CHUYEN_MUC: 'Không chuyên mục',
  BAO_HY: 'Báo hỷ',
  TIN_BUON: 'Tin buồn',
  KY_NIEM_GIA_DINH: 'Kỷ niệm gia đình',
  KHUYEN_HOC_THANH_TICH: 'Khuyến học–Thành tích',
  GOC_HOAI_NIEM: 'Góc hoài niệm',
};

const CATEGORY_ALIAS_MAP: Record<string, PostCategoryDto> = {
  khong_chuyen_muc: 'KHONG_CHUYEN_MUC',
  'không chuyên mục': 'KHONG_CHUYEN_MUC',
  'không chọn chuyên mục': 'KHONG_CHUYEN_MUC',
  'tự do': 'KHONG_CHUYEN_MUC',
  tu_do: 'KHONG_CHUYEN_MUC',
  bao_hy: 'BAO_HY',
  'báo hỷ': 'BAO_HY',
  'báo hỉ': 'BAO_HY',
  tin_buon: 'TIN_BUON',
  'tin buồn': 'TIN_BUON',
  ky_niem_gia_dinh: 'KY_NIEM_GIA_DINH',
  'kỷ niệm gia đình': 'KY_NIEM_GIA_DINH',
  khuyen_hoc_thanh_tich: 'KHUYEN_HOC_THANH_TICH',
  'khuyến học-thành tích': 'KHUYEN_HOC_THANH_TICH',
  goc_hoai_niem: 'GOC_HOAI_NIEM',
  'góc hoài niệm': 'GOC_HOAI_NIEM',
};

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  THONG_BAO: 'Thông báo',
  CHUNG: POST_CATEGORY_LABELS.KY_NIEM_GIA_DINH,
};

export function normalizePostCategoryInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const nfc = trimmed.normalize('NFC');
  const key = nfc
    .replace(/\s+/g, ' ')
    .replace(/ ?[–—-] ?/g, '-')
    .toLowerCase();
  if (key in CATEGORY_ALIAS_MAP) {
    return CATEGORY_ALIAS_MAP[key];
  }
  const upperCode = nfc.replace(/\s+/g, '_').toUpperCase();
  if ((POST_CATEGORIES as readonly string[]).includes(upperCode)) {
    return upperCode;
  }
  return nfc;
}

export function resolveCategoryLabel(category: string): string {
  const normalized = normalizePostCategoryInput(category);
  if (typeof normalized === 'string') {
    if (normalized in POST_CATEGORY_LABELS) {
      return POST_CATEGORY_LABELS[normalized as PostCategoryDto];
    }
    if (normalized in LEGACY_CATEGORY_LABELS) {
      return LEGACY_CATEGORY_LABELS[normalized];
    }
  }
  return LEGACY_CATEGORY_LABELS[category] ?? category;
}

export const REACTION_KINDS = ['LOVE', 'LIKE', 'CARE', 'JOY'] as const;
export type ReactionKindDto = (typeof REACTION_KINDS)[number];

export const POST_EMBED_TYPES = [
  PostEmbedType.NORMAL,
  PostEmbedType.MEMORIAL,
  PostEmbedType.EVENT,
  PostEmbedType.FUNDRAISING,
  PostEmbedType.SHARE,
] as const;

export const SHARE_TARGET_TYPES = ['POST', 'PROFILE', 'EVENT', 'FUNDRAISING'] as const;
export type ShareTargetTypeDto = (typeof SHARE_TARGET_TYPES)[number];

export const MAX_POST_MEDIA_ITEMS = 10;
export const MAX_POST_VIDEOS = 1;
export const MAX_COMMENT_DEPTH = 2;
export const MAX_MENTIONS_PER_CONTENT = 20;
export const MAX_TAGS_PER_POST = 20;
export const MAX_MODERATION_REASON_LENGTH = 500;

export function normalizeOptionalReason(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
