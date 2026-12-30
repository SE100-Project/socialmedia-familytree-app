import {
  BadgeCheck,
  Bookmark,
  EyeOff,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Pin,
  Share2,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FeedPostView, FeedReactionKind } from '../../lib/feed-api';
import { useLanguage, useT } from '../../lib/i18n';
import { formatFullDateTime, formatRelative } from '../../lib/i18n/relative-time';
import { Avatar, DropdownMenu, DropdownMenuItem } from '../ui';
import {
  getPostCategoryDisplayLabel,
  getPostScopeLabel,
  REACTION_META,
  REACTION_ORDER,
} from './feed-labels';
import {
  PostContentRenderer,
  type LightboxItem,
  type PostEmbedRendererRegistry,
} from './PostContentRenderer';
import { ReactionPicker } from './ReactionPicker';
import './feed.css';

export type PostCardProps = {
  post: FeedPostView;
  isOwn: boolean;
  isSaved: boolean;
  reactionPending: boolean;
  canModerate?: boolean;
  embedRenderers?: PostEmbedRendererRegistry;
  variant?: 'card' | 'dialog';
  onReact: (kind: FeedReactionKind | null) => void;
  onOpenComments: () => void;
  onToggleSave: () => void;
  onOpenPhoto: (items: LightboxItem[], index: number) => void;
  onPinToggle?: () => void;
  onOfficialToggle?: () => void;
  onEdit?: () => void;
  onHide?: () => void;
  onDelete?: () => void;
  onShare?: () => void;
  onMediaLoaded?: (key: string) => void;
  onMediaError?: (key: string) => void;
};

function getTopReactions(post: FeedPostView): FeedReactionKind[] {
  const ranked = REACTION_ORDER.map((kind) => ({
    kind,
    count: post.reactionCounts?.[kind] ?? 0,
  }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((entry) => entry.kind);

  if (ranked.length > 0) return ranked;
  if (post.myReaction) return [post.myReaction];
  return post.reactionCount > 0 ? ['LOVE'] : [];
}

export function PostCard({
  post,
  isOwn,
  isSaved,
  reactionPending,
  canModerate = false,
  embedRenderers,
  variant = 'card',
  onReact,
  onOpenComments,
  onToggleSave,
  onOpenPhoto,
  onPinToggle,
  onOfficialToggle,
  onEdit,
  onHide,
  onDelete,
  onShare,
  onMediaLoaded,
  onMediaError,
}: PostCardProps) {
  const t = useT();
  const lang = useLanguage();

  const scopeLabel = getPostScopeLabel(post.scope, post.branchName, t);
  const categoryLabel = getPostCategoryDisplayLabel(post.category, post.categoryLabel, t);
  const profileLink =
    post.author?.profileId && !post.author.isAnonymous ? `/profile/${post.author.profileId}` : null;

  const topReactions = getTopReactions(post);
  const hasSummary = post.reactionCount > 0 || post.commentCount > 0;

  const reactionSummaryLabel = (() => {
    if (post.reactionCount <= 0) return '';
    if (post.myReaction) {
      if (post.reactionCount === 1) return t('Bạn');
      const others = post.reactionCount - 1;
      return others === 1
        ? t('Bạn và 1 người')
        : t('Bạn và {count} người', { count: others });
    }
    return post.reactionCount === 1
      ? t('1 người')
      : t('{count} người', { count: post.reactionCount });
  })();

  const reactionSrLabel =
    post.reactionCount === 1
      ? t('1 cảm xúc')
      : t('{count} cảm xúc', { count: post.reactionCount });

  const commentCountLabel =
    post.commentCount === 1
      ? t('1 bình luận')
      : t('{count} bình luận', { count: post.commentCount });

  return (
    <article className={`fd-post${variant === 'dialog' ? ' fd-post--dialog' : ''}`}>
      <header className="fd-post-head">
        <div className="fd-post-author">
          <Avatar
            src={post.author?.avatarUrl ?? null}
            name={post.authorName}
            size={48}
            tone={isOwn ? 'hoe' : 'lam'}
            decorative
          />
          <div className="fd-post-author-copy">
            <div className="fd-post-name-row">
              {profileLink ? (
                <Link to={profileLink} className="fd-post-author-link">
                  {post.authorName}
                </Link>
              ) : (
                <span className="fd-post-author-name">{post.authorName}</span>
              )}
              {post.official && (
                <span className="fd-official-badge">
                  <BadgeCheck size={15} aria-hidden="true" />
                  <span>{t('Thông báo chính thức')}</span>
                </span>
              )}
            </div>

            <div className="fd-post-meta">
              <span>{scopeLabel}</span>
              <span>, </span>
              <time
                dateTime={post.createdAt}
                title={formatFullDateTime(lang, post.createdAt)}
              >
                {formatRelative(t, lang, post.createdAt)}
              </time>
              {categoryLabel && (
                <>
                  <span>. </span>
                  <span>{categoryLabel}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="fd-post-head-right">
          {post.pinned && (
            <span className="fd-post-pin" title={t('Đã ghim')}>
              <Pin size={20} aria-hidden="true" />
              <span className="visually-hidden">{t('Đã ghim')}</span>
            </span>
          )}

          {((canModerate && (onPinToggle || onOfficialToggle || onHide || onDelete)) ||
            (isOwn && (onEdit || onDelete))) && (
            <DropdownMenu
              floating
              align="end"
              label={t('Tùy chọn bài viết')}
              trigger={(triggerProps) => (
                <button
                  type="button"
                  className="fd-post-menu-btn"
                  aria-label={t('Tùy chọn bài viết')}
                  {...triggerProps}
                >
                  <MoreHorizontal size={20} aria-hidden="true" />
                </button>
              )}
            >
              {canModerate && onPinToggle && (
                <DropdownMenuItem icon={<Pin size={16} />} onSelect={onPinToggle}>
                  {post.pinned ? t('Bỏ ghim bài') : t('Ghim bài lên đầu')}
                </DropdownMenuItem>
              )}
              {canModerate && onOfficialToggle && (
                <DropdownMenuItem icon={<BadgeCheck size={16} />} onSelect={onOfficialToggle}>
                  {post.official
                    ? t('Bỏ đánh dấu thông báo chính thức')
                    : t('Đánh dấu thông báo chính thức')}
                </DropdownMenuItem>
              )}
              {isOwn && onEdit && (
                <DropdownMenuItem icon={<Pencil size={16} />} onSelect={onEdit}>
                  {t('Chỉnh sửa bài viết')}
                </DropdownMenuItem>
              )}
              {canModerate && onHide && (
                <DropdownMenuItem icon={<EyeOff size={16} />} onSelect={onHide}>
                  {t('Ẩn bài viết này')}
                </DropdownMenuItem>
              )}
              {(isOwn || canModerate) && onDelete && (
                <DropdownMenuItem icon={<Trash2 size={16} />} tone="danger" onSelect={onDelete}>
                  {t('Xóa bài viết này')}
                </DropdownMenuItem>
              )}
            </DropdownMenu>
          )}
        </div>
      </header>

      <PostContentRenderer
        post={post}
        showCategory={false}
        embedRenderers={embedRenderers}
        onOpenLightbox={onOpenPhoto}
        onMediaLoaded={onMediaLoaded}
        onMediaError={onMediaError}
      />

      {hasSummary && (
        <div className="fd-post-summary">
          {post.reactionCount > 0 && (
            <div className="fd-rx-summary">
              <span className="fd-rx-stack" aria-hidden="true">
                {topReactions.map((kind) => {
                  const meta = REACTION_META[kind];
                  const Icon = meta.icon;
                  return (
                    <span key={kind} className={`fd-rx-badge ${meta.badgeClass}`}>
                      <Icon size={13} fill={meta.filled ? 'currentColor' : 'none'} />
                    </span>
                  );
                })}
              </span>
              <span className="fd-rx-text">{reactionSummaryLabel}</span>
              <span className="visually-hidden">{reactionSrLabel}</span>
            </div>
          )}

          {post.commentCount > 0 && (
            <button type="button" className="fd-cmt-count-btn" onClick={onOpenComments}>
              {commentCountLabel}
            </button>
          )}
        </div>
      )}

      <div className="fd-post-actions">
        <div className="fd-post-actions-left">
          <ReactionPicker
            myReaction={post.myReaction}
            disabled={reactionPending}
            onSelect={onReact}
          />
          <button type="button" className="fd-action-btn" onClick={onOpenComments}>
            <MessageCircle size={20} aria-hidden="true" />
            <span>{t('Bình luận')}</span>
          </button>
          {onShare && post.status !== 'HIDDEN' && post.status !== 'DELETED' && (
            <button type="button" className="fd-action-btn" onClick={onShare}>
              <Share2 size={20} aria-hidden="true" />
              <span>{t('Chia sẻ')}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className={`fd-action-btn fd-save-btn${isSaved ? ' is-active' : ''}`}
          aria-pressed={isSaved}
          aria-label={isSaved ? t('Bỏ lưu bài viết') : t('Lưu bài viết')}
          onClick={onToggleSave}
        >
          <Bookmark size={20} aria-hidden="true" fill={isSaved ? 'currentColor' : 'none'} />
          <span className="fd-save-label">{isSaved ? t('Đã lưu') : t('Lưu')}</span>
        </button>
      </div>
    </article>
  );
}
