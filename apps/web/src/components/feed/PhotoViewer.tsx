import { ChevronLeft, ChevronRight, MessageCircle, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { FeedPostView, FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { Avatar } from '../ui';
import { extractPostLightboxItems, type LightboxItem } from './PostContentRenderer';
import { ReactionPicker } from './ReactionPicker';
import './feed.css';

export interface PhotoViewerProps {
  isOpen: boolean;
  post?: FeedPostView | null;
  fallbackTitle?: string;
  items: LightboxItem[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  isOwn?: boolean;
  reactionPending?: boolean;
  onReact?: (kind: FeedReactionKind | null) => void;
  onOpenComments?: () => void;
  onMediaLoaded?: (key: string) => void;
  onMediaError?: (key: string) => void;
}

export function PhotoViewer({
  isOpen,
  post,
  fallbackTitle,
  items,
  index,
  onChangeIndex,
  onClose,
  isOwn = false,
  reactionPending = false,
  onReact,
  onOpenComments,
  onMediaLoaded,
  onMediaError,
}: PhotoViewerProps) {
  const t = useT();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap({
    isOpen,
    containerRef,
    onEscape: onClose,
    lockScroll: true,
  });

  const liveItems = useMemo(() => {
    if (!post) return items;
    const extracted = extractPostLightboxItems(post);
    return extracted.length > 0 ? extracted : items;
  }, [post, items]);

  const total = liveItems.length;
  const safeIndex = total > 0 ? Math.min(Math.max(0, index), total - 1) : 0;
  const current = liveItems[safeIndex];
  const hasMultiple = total > 1;

  useEffect(() => {
    if (!isOpen || !hasMultiple) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onChangeIndex((safeIndex - 1 + total) % total);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onChangeIndex((safeIndex + 1) % total);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, hasMultiple, safeIndex, total, onChangeIndex]);

  if (!isOpen || !current) return null;

  const authorName = post?.authorName ?? fallbackTitle ?? '';
  const headingText = authorName
    ? t('Ảnh của {name}', { name: authorName })
    : t('Xem ảnh');
  const captionText = current.caption?.trim() || post?.content?.trim() || '';
  const postedDate = post?.createdAt ? formatDateDMY(post.createdAt) : '';

  const content = (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="fd-viewer-backdrop"
    >
      <div className="fd-viewer-stage" data-surface="chrome">
        <div className="fd-viewer-topbar">
          <div className="fd-viewer-heading">
            <h2 id={titleId} className="fd-viewer-title">
              {headingText}
            </h2>
            {hasMultiple && (
              <span className="fd-viewer-counter">
                {t('Ảnh {current} trên {total}', {
                  current: safeIndex + 1,
                  total,
                })}
              </span>
            )}
          </div>

          <button type="button" className="fd-viewer-close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
            <span>{t('Đóng')}</span>
          </button>
        </div>

        <div className="fd-viewer-canvas">
          <img
            src={current.url}
            alt={captionText || headingText}
            className="fd-viewer-img"
            onLoad={() => {
              if (current.mediaKey) onMediaLoaded?.(current.mediaKey);
            }}
            onError={() => {
              if (current.mediaKey) onMediaError?.(current.mediaKey);
            }}
          />

          {hasMultiple && (
            <>
              <button
                type="button"
                className="fd-viewer-nav fd-viewer-nav--prev"
                aria-label={t('Ảnh trước')}
                onClick={() => onChangeIndex((safeIndex - 1 + total) % total)}
              >
                <ChevronLeft size={22} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="fd-viewer-nav fd-viewer-nav--next"
                aria-label={t('Ảnh tiếp theo')}
                onClick={() => onChangeIndex((safeIndex + 1) % total)}
              >
                <ChevronRight size={22} aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {hasMultiple && (
          <div className="fd-viewer-thumbs">
            {liveItems.map((item, idx) => (
              <button
                key={item.mediaKey ?? idx}
                type="button"
                className="fd-viewer-thumb"
                aria-label={t('Ảnh {current}', { current: idx + 1 })}
                aria-current={idx === safeIndex ? 'true' : undefined}
                onClick={() => onChangeIndex(idx)}
              >
                <img src={item.thumbUrl ?? item.url} alt="" />
              </button>
            ))}
          </div>
        )}
      </div>

      <aside className="fd-viewer-panel">
        {post && (
          <div className="fd-viewer-author">
            <Avatar
              src={post.author?.avatarUrl ?? null}
              name={post.authorName}
              size={48}
              tone={isOwn ? 'hoe' : 'lam'}
              decorative
            />
            <div>
              <div className="fd-viewer-author-name">{post.authorName}</div>
              {postedDate && (
                <div className="fd-viewer-author-date">
                  {t('Đăng {date}', { date: postedDate })}
                </div>
              )}
            </div>
          </div>
        )}

        {captionText && <p className="fd-viewer-caption">{captionText}</p>}

        {post && (onReact || onOpenComments) && (
          <>
            <hr className="fd-viewer-divider" />
            <div className="fd-viewer-actions">
              {onReact && (
                <ReactionPicker
                  myReaction={post.myReaction}
                  disabled={reactionPending}
                  onSelect={onReact}
                />
              )}
              {onOpenComments && (
                <button
                  type="button"
                  className="fd-action-btn"
                  onClick={() => {
                    onClose();
                    onOpenComments();
                  }}
                >
                  <MessageCircle size={20} aria-hidden="true" />
                  <span>{t('Bình luận')}</span>
                </button>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
