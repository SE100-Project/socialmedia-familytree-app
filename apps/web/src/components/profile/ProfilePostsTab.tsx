import { Bookmark, LayoutGrid, Rows3 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { FeedPostView, FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import type { ProfileDetailView } from '../../lib/profile-detail-api';
import { ComposerCard } from '../feed/ComposerCard';
import { FeedEmptyState, FeedErrorState, FeedSkeleton } from '../feed/FeedStates';
import { PostCard } from '../feed/PostCard';
import { extractPostLightboxItems, type LightboxItem } from '../feed/PostContentRenderer';
import { Avatar } from '../ui';
import { ProfileAboutCard } from './ProfileAboutCard';
import type { ProfilePhotoItem, ProfileScopes, RelativeCardItem } from './profile-fields';

export interface ProfilePostsTabProps {
  detail: ProfileDetailView;
  scopes: ProfileScopes;
  isOwnProfile: boolean;
  viewAsOther: boolean;
  meAvatarUrl?: string | null;
  meRealName?: string | null;
  meFallbackText?: string;
  hasComposerDraft: boolean;
  relatives: readonly RelativeCardItem[];
  photos: readonly ProfilePhotoItem[];
  posts: readonly FeedPostView[];
  isLoadingPosts: boolean;
  postsErrorMessage?: string | null;
  onRetryPosts: () => void;
  isSaved: (postId: string) => boolean;
  isReactingPost: (postId: string) => boolean;
  isOwnPost: (post: FeedPostView) => boolean;
  onOpenComposer: (pickMedia?: boolean) => void;
  onEditPrivacy: () => void;
  onSeeAllRelatives: () => void;
  onSeeAllPhotos: () => void;
  onSelectRelative: (profileId: string) => void;
  onReact: (postId: string, kind: FeedReactionKind | null) => void;
  onOpenComments: (post: FeedPostView) => void;
  onToggleSave: (postId: string) => void;
  onOpenPhoto: (post: FeedPostView, items: LightboxItem[], index: number) => void;
}

export function ProfilePostsTab({
  detail,
  scopes,
  isOwnProfile,
  viewAsOther,
  meAvatarUrl,
  meRealName,
  meFallbackText,
  hasComposerDraft,
  relatives,
  photos,
  posts,
  isLoadingPosts,
  postsErrorMessage,
  onRetryPosts,
  isSaved,
  isReactingPost,
  isOwnPost,
  onOpenComposer,
  onEditPrivacy,
  onSeeAllRelatives,
  onSeeAllPhotos,
  onSelectRelative,
  onReact,
  onOpenComments,
  onToggleSave,
  onOpenPhoto,
}: ProfilePostsTabProps) {
  const t = useT();
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const showOwnerControls = isOwnProfile && !viewAsOther;

  return (
    <div className="pf-cols">
      <div className="pf-col-left">
        <ProfileAboutCard
          detail={detail}
          scopes={scopes}
          isOwnProfile={isOwnProfile}
          viewAsOther={viewAsOther}
          onEdit={onEditPrivacy}
        />

        <section className="pf-card">
          <div className="pf-card-head">
            <h2 className="pf-card-title">{t('Người thân')}</h2>
            {relatives.length > 0 && (
              <button type="button" className="pf-card-link-btn" onClick={onSeeAllRelatives}>
                {t('Xem tất cả')}
              </button>
            )}
          </div>

          {relatives.length === 0 ? (
            <p className="pf-bio pf-muted">{t('Chưa có người thân trên cây')}</p>
          ) : (
            <div className="pf-rel-mini-grid">
              {relatives.slice(0, 6).map((rel) => {
                const isDeceased = rel.status === 'DECEASED';
                return (
                  <button
                    key={rel.id}
                    type="button"
                    className="pf-rel-mini-tile"
                    onClick={() => onSelectRelative(rel.id)}
                  >
                    <span className={`pf-rel-mini-box${isDeceased ? ' is-deceased' : ''}`}>
                      <Avatar name={rel.displayName} size={48} tone="lam" decorative />
                    </span>
                    <span className="pf-rel-mini-name">{rel.displayName}</span>
                    <span className="pf-rel-mini-meta">
                      <span
                        className={`pf-status-badge${isDeceased ? ' is-deceased' : ''}`}
                        title={isDeceased ? t('Đã mất') : t('Còn sống')}
                      >
                        <span className="pf-status-dot" aria-hidden="true" />
                        <span className="visually-hidden">
                          {isDeceased ? t('Đã mất') : t('Còn sống')}
                        </span>
                      </span>
                      <span>{t(rel.roleLabelKey)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {photos.length > 0 && (
          <section className="pf-card">
            <div className="pf-card-head">
              <h2 className="pf-card-title">{t('Ảnh')}</h2>
              <button type="button" className="pf-card-link-btn" onClick={onSeeAllPhotos}>
                {t('Xem tất cả')}
              </button>
            </div>
            <div className="pf-photo-mini-grid">
              {photos.slice(0, 6).map((photo, idx) => (
                <button
                  key={photo.key}
                  type="button"
                  className="pf-photo-tile"
                  aria-label={t('Ảnh {current}', { current: idx + 1 })}
                  onClick={() => onOpenPhoto(photo.post, photo.items, photo.index)}
                >
                  <img src={photo.thumbUrl} alt={photo.caption ?? ''} loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="pf-col-right">
        {showOwnerControls && (
          <ComposerCard
            avatarUrl={meAvatarUrl}
            name={meRealName}
            fallbackText={meFallbackText}
            hasDraft={hasComposerDraft}
            onOpen={onOpenComposer}
          />
        )}

        <section className="pf-card pf-posts-bar">
          <div className="pf-posts-bar-head">
            <h2 className="pf-card-title">{t('Bài viết')}</h2>
            {showOwnerControls && (
              <Link to="/saved" className="ui-btn ui-btn--secondary ui-btn--sm">
                <Bookmark size={16} aria-hidden="true" />
                <span>{t('Bài đã lưu')}</span>
              </Link>
            )}
          </div>

          <div className="pf-view-toggle">
            <button
              type="button"
              className="pf-view-btn"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
            >
              <Rows3 size={18} aria-hidden="true" />
              <span>{t('Danh sách')}</span>
            </button>
            <button
              type="button"
              className="pf-view-btn"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
            >
              <LayoutGrid size={18} aria-hidden="true" />
              <span>{t('Lưới')}</span>
            </button>
          </div>
        </section>

        {isLoadingPosts ? (
          <FeedSkeleton />
        ) : postsErrorMessage ? (
          <FeedErrorState message={postsErrorMessage} onRetry={onRetryPosts} />
        ) : posts.length === 0 ? (
          <FeedEmptyState
            title={t('Chưa có bài viết nào')}
            actionLabel={showOwnerControls ? t('Viết bài') : undefined}
            onAction={showOwnerControls ? () => onOpenComposer(false) : undefined}
          />
        ) : viewMode === 'grid' ? (
          <div className="pf-grid-card">
            <div className="pf-posts-grid">
              {posts.map((post) => {
                const postPhotos = extractPostLightboxItems(post);
                const firstPhoto = postPhotos[0];
                const firstLine = post.content.split(/\r?\n/)[0]?.trim() || post.content.trim();
                const photoOnlyLabel =
                  firstPhoto && !firstLine
                    ? firstPhoto.caption?.trim() || t('Xem bài viết có ảnh')
                    : undefined;
                return (
                  <button
                    key={post.id}
                    type="button"
                    className="pf-grid-item"
                    aria-label={photoOnlyLabel}
                    onClick={() => onOpenComments(post)}
                  >
                    {firstPhoto ? (
                      <>
                        <span className="pf-grid-thumb">
                          <img
                            src={firstPhoto.thumbUrl ?? firstPhoto.url}
                            alt=""
                            loading="lazy"
                          />
                        </span>
                        <span className="pf-grid-caption">{firstLine}</span>
                      </>
                    ) : (
                      <span className="pf-grid-text-tile">{post.content}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="fd-list">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                isOwn={isOwnPost(post)}
                isSaved={isSaved(post.id)}
                reactionPending={isReactingPost(post.id)}
                onReact={(kind) => onReact(post.id, kind)}
                onOpenComments={() => onOpenComments(post)}
                onToggleSave={() => onToggleSave(post.id)}
                onOpenPhoto={(items, index) => onOpenPhoto(post, items, index)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
