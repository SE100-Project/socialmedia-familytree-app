import { Globe, Lock, Users } from 'lucide-react';
import type { FeedPostView } from '../../lib/feed-api';
import type { Gender } from '../../lib/genealogy-api';
import type { Translate } from '../../lib/i18n/server-messages';
import type {
  ProfileDetailView,
  ProfilePrivacySettingsView,
  ProfileRelationItem,
  SensitiveFieldView,
  VisibilityScope,
} from '../../lib/profile-detail-api';
import { extractPostLightboxItems, type LightboxItem } from '../feed/PostContentRenderer';

export type ProfileTabKey = 'posts' | 'about' | 'relatives' | 'photos';

export type RelativeGroupKey = 'parents' | 'spouses' | 'children';

export interface RelativeCardItem extends ProfileRelationItem {
  group: RelativeGroupKey;
  roleLabelKey: 'Cha / Mẹ' | 'Vợ / Chồng' | 'Đã ly hôn' | 'Con';
}

export interface ProfilePhotoItem {
  key: string;
  url: string;
  thumbUrl: string;
  caption?: string | null;
  post: FeedPostView;
  items: LightboxItem[];
  index: number;
}

export function MarriageRingsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="pf-rings-icon"
    >
      <circle cx="12" cy="12" r="11" fill="var(--gold)" />
      <circle cx="9.2" cy="12" r="4.1" stroke="var(--text-on-gold)" strokeWidth="2.5" />
      <circle cx="14.8" cy="12" r="4.1" stroke="var(--text-on-gold)" strokeWidth="2.5" />
    </svg>
  );
}

export function formatProfileDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

export function formatProfileGender(gender: Gender | null, t: Translate): string {
  if (gender === 'MALE') return t('Nam');
  if (gender === 'FEMALE') return t('Nữ');
  if (gender === 'OTHER') return t('Khác');
  return t('Chưa rõ');
}

export function getScopeLabel(scope: VisibilityScope, t: Translate): string {
  if (scope === 'PRIVATE') return t('Chỉ mình tôi');
  if (scope === 'BRANCH') return t('Trong chi');
  return t('Cả họ');
}

export function ScopeBadge({
  scope,
  t,
  showLabel = false,
}: {
  scope: VisibilityScope | null | undefined;
  t: Translate;
  showLabel?: boolean;
}) {
  if (!scope) return null;
  const Icon = scope === 'PRIVATE' ? Lock : scope === 'BRANCH' ? Users : Globe;
  const label = getScopeLabel(scope, t);
  return (
    <span className="pf-scope-tag" title={label}>
      <Icon size={16} aria-hidden="true" />
      {showLabel ? (
        <span className="pf-scope-label">{label}</span>
      ) : (
        <span className="visually-hidden">{label}</span>
      )}
    </span>
  );
}

export function resolveDisplayScope(
  isOwnProfile: boolean,
  ownScope: VisibilityScope | undefined,
  field: SensitiveFieldView | undefined,
): VisibilityScope | null {
  if (isOwnProfile) return ownScope ?? field?.scope ?? null;
  return field?.state === 'VISIBLE' ? field.scope : null;
}

export function isMaskedInPreview(
  viewAsOther: boolean,
  isOwnProfile: boolean,
  scope: VisibilityScope | null,
): boolean {
  return viewAsOther && isOwnProfile && scope !== null && scope !== 'CLAN';
}

export function resolveFieldText(
  field: SensitiveFieldView | undefined,
  fallbackValue: string | null | undefined,
  maskedInPreview: boolean,
): string | null {
  if (maskedInPreview) return null;
  if (field) {
    if (field.state === 'HIDDEN_BY_PRIVACY') return null;
    if (field.state === 'VISIBLE' && field.value?.trim()) return field.value.trim();
    return null;
  }
  return fallbackValue?.trim() ? fallbackValue.trim() : null;
}

export interface ProfileScopes {
  phone: VisibilityScope | null;
  email: VisibilityScope | null;
  address: VisibilityScope | null;
  hometown: VisibilityScope | null;
  birthDate: VisibilityScope | null;
  bio: VisibilityScope | null;
  avatar: VisibilityScope | null;
}

export function getProfileScopes(
  detail: ProfileDetailView,
  privacy: ProfilePrivacySettingsView | undefined,
  isOwnProfile: boolean,
): ProfileScopes {
  return {
    phone: resolveDisplayScope(isOwnProfile, privacy?.phoneScope, detail.contact.phone),
    email: resolveDisplayScope(
      isOwnProfile,
      privacy?.emailScope,
      detail.contact.email ?? detail.personalFields?.email,
    ),
    address: resolveDisplayScope(isOwnProfile, privacy?.addressScope, detail.contact.address),
    hometown: resolveDisplayScope(
      isOwnProfile,
      privacy?.hometownScope,
      detail.personalFields?.hometown,
    ),
    birthDate: resolveDisplayScope(
      isOwnProfile,
      privacy?.birthDateScope,
      detail.personalFields?.birthDate,
    ),
    bio: resolveDisplayScope(isOwnProfile, privacy?.bioScope, detail.personalFields?.bio),
    avatar: resolveDisplayScope(
      isOwnProfile,
      privacy?.avatarScope,
      detail.personalFields?.portraitMediaId,
    ),
  };
}

export function getHiddenPreviewLabels(scopes: ProfileScopes, t: Translate): string[] {
  const hidden: string[] = [];
  if (scopes.phone && scopes.phone !== 'CLAN') hidden.push(t('số điện thoại'));
  if (scopes.email && scopes.email !== 'CLAN') hidden.push(t('email'));
  if (scopes.address && scopes.address !== 'CLAN') hidden.push(t('địa chỉ'));
  if (scopes.hometown && scopes.hometown !== 'CLAN') hidden.push(t('quê quán'));
  if (scopes.birthDate && scopes.birthDate !== 'CLAN') hidden.push(t('ngày sinh'));
  if (scopes.bio && scopes.bio !== 'CLAN') hidden.push(t('lời giới thiệu'));
  if (scopes.avatar && scopes.avatar !== 'CLAN') hidden.push(t('ảnh đại diện'));
  return hidden;
}

export function buildRelativeCards(detail: ProfileDetailView): RelativeCardItem[] {
  return [
    ...detail.relations.parents.map((r) => ({
      ...r,
      group: 'parents' as const,
      roleLabelKey: 'Cha / Mẹ' as const,
    })),
    ...detail.relations.spouses.map((r) => ({
      ...r,
      group: 'spouses' as const,
      roleLabelKey: r.isDivorced ? ('Đã ly hôn' as const) : ('Vợ / Chồng' as const),
    })),
    ...detail.relations.children.map((r) => ({
      ...r,
      group: 'children' as const,
      roleLabelKey: 'Con' as const,
    })),
  ];
}

export function extractProfilePhotos(posts: readonly FeedPostView[]): ProfilePhotoItem[] {
  const photos: ProfilePhotoItem[] = [];
  for (const post of posts) {
    const items = extractPostLightboxItems(post);
    items.forEach((item, index) => {
      photos.push({
        key: item.mediaKey ?? `${post.id}:${index}`,
        url: item.url,
        thumbUrl: item.thumbUrl ?? item.url,
        caption: item.caption,
        post,
        items,
        index,
      });
    });
  }
  return photos;
}
