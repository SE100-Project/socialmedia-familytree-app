import { Calendar, Coins, Flame, Share2, Tag } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  resolvePostCategoryLabel,
  type FeedPostEmbedType,
  type FeedPostMediaItem,
  type FeedPostView,
} from '../../lib/feed-api';

export const FEED_MEDIA_STALE_TIME_MS = 20 * 60 * 1000;

export interface LightboxItem {
  mediaKey?: string;
  url: string;
  thumbUrl?: string;
  caption?: string | null;
  title?: string;
}

export function formatDurationBadge(durationSec?: number | null): string | null {
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const total = Math.round(durationSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Giữ URL phát video ổn định khi `feedQuery` làm mới chữ ký Presigned URL (thả cảm xúc, bình luận, refetch định kỳ),
 * tránh trình phát HTML5 `<video>` tự động reset về 0:00 giữa chừng.
 */
export function StableVideoPlayer({
  src,
  ariaLabel,
  onMediaError,
  onMediaLoaded,
}: {
  src: string;
  ariaLabel: string;
  onMediaError?: () => void;
  onMediaLoaded?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [activeSrc, setActiveSrc] = useState(src);
  const [hasError, setHasError] = useState(false);
  const loadedAtRef = useRef(Date.now());
  const resumeTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (src === activeSrc) return;
    const el = videoRef.current;
    const isPlaying = Boolean(el && !el.paused && !el.ended);
    const isStale = Date.now() - loadedAtRef.current >= FEED_MEDIA_STALE_TIME_MS;
    if (hasError || (!isPlaying && isStale)) {
      loadedAtRef.current = Date.now();
      setHasError(false);
      setActiveSrc(src);
    }
  }, [src, activeSrc, hasError]);

  return (
    <video
      ref={videoRef}
      controls
      preload="metadata"
      playsInline
      src={activeSrc}
      className="post-video-player"
      aria-label={ariaLabel}
      onLoadedMetadata={() => {
        setHasError(false);
        onMediaLoaded?.();
        const resumeAt = resumeTimeRef.current;
        if (resumeAt != null && videoRef.current && resumeAt > 0) {
          resumeTimeRef.current = null;
          try {
            videoRef.current.currentTime = resumeAt;
          } catch {
            // Bỏ qua lỗi đặt currentTime sớm trên một số trình duyệt
          }
        }
      }}
      onError={() => {
        const el = videoRef.current;
        if (el && Number.isFinite(el.currentTime) && el.currentTime > 0) {
          resumeTimeRef.current = el.currentTime;
        }
        if (src !== activeSrc) {
          loadedAtRef.current = Date.now();
          setHasError(false);
          setActiveSrc(src);
          return;
        }
        setHasError(true);
        onMediaError?.();
      }}
    />
  );
}

/**
 * Hợp đồng mở rộng (F2-14 -> F1-20):
 * FE-1 có thể truyền `embedRenderers` hoặc đăng ký renderer theo `FeedPostEmbedType`
 * (`MEMORIAL`, `EVENT`, `FUNDRAISING`, `SHARE`) để gắn thẻ nội dung phong phú mà không sửa HomePage.
 */
export type PostEmbedCardRenderer = (post: FeedPostView) => ReactNode;

export type PostEmbedRendererRegistry = Partial<Record<FeedPostEmbedType, PostEmbedCardRenderer>>;

function readPayloadString(
  payload: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!payload) return null;
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function DefaultEmbedCard({
  embedType,
  post,
}: {
  embedType: Exclude<FeedPostEmbedType, 'NORMAL'>;
  post: FeedPostView;
}) {
  const payload = post.embedPayload;
  const unavailable = payload?.unavailable === true || payload?.hidden === true;

  const metaByType: Record<
    Exclude<FeedPostEmbedType, 'NORMAL'>,
    { label: string; icon: typeof Calendar; tone: string }
  > = {
    MEMORIAL: { label: 'Thẻ tưởng niệm / Ngày giỗ', icon: Flame, tone: 'memorial' },
    EVENT: { label: 'Sự kiện gia tộc', icon: Calendar, tone: 'event' },
    FUNDRAISING: { label: 'Chiến dịch gây quỹ', icon: Coins, tone: 'fundraising' },
    SHARE: { label: 'Bài viết chia sẻ', icon: Share2, tone: 'share' },
  };

  const meta = metaByType[embedType];
  const Icon = meta.icon;
  const title = readPayloadString(payload, ['title', 'fullName', 'displayName', 'name']);
  const subtitle = readPayloadString(payload, [
    'dateLabel',
    'location',
    'quote',
    'excerpt',
    'content',
    'description',
  ]);

  return (
    <div
      className={`post-embed-card post-embed-card--${meta.tone}`}
      data-embed-type={embedType}
    >
      <div className="post-embed-card-head">
        <Icon size={15} aria-hidden="true" />
        <span>{meta.label}</span>
      </div>
      {unavailable ? (
        <p className="post-embed-card-muted">Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.</p>
      ) : (
        <>
          {title && <div className="post-embed-card-title">{title}</div>}
          {subtitle && <p className="post-embed-card-desc">{subtitle}</p>}
        </>
      )}
    </div>
  );
}

export const DEFAULT_POST_EMBED_RENDERERS: PostEmbedRendererRegistry = {
  NORMAL: () => null,
  MEMORIAL: (post) => <DefaultEmbedCard embedType="MEMORIAL" post={post} />,
  EVENT: (post) => <DefaultEmbedCard embedType="EVENT" post={post} />,
  FUNDRAISING: (post) => <DefaultEmbedCard embedType="FUNDRAISING" post={post} />,
  SHARE: (post) => <DefaultEmbedCard embedType="SHARE" post={post} />,
};

export interface PostContentRendererProps {
  post: FeedPostView;
  embedRenderers?: PostEmbedRendererRegistry;
  onOpenLightbox: (items: LightboxItem[], index: number) => void;
  onMediaLoaded?: (mediaKey: string) => void;
  onMediaError?: (mediaKey: string) => void;
}

/**
 * Bộ hiển thị nội dung bài viết theo loại nội dung (F2-14):
 * - Nhãn chuyên mục (category)
 * - Nội dung văn bản
 * - Khối thẻ nhúng mở rộng theo `embedType` (sẵn sàng cho FE-1 gắn thẻ ở F1-20)
 * - Lưới nhiều ảnh (1–4+ ô kèm lớp phủ +N) & trình phát video
 */
export function PostContentRenderer({
  post,
  embedRenderers,
  onOpenLightbox,
  onMediaLoaded,
  onMediaError,
}: PostContentRendererProps) {
  const categoryLabel = resolvePostCategoryLabel(post.category, post.categoryLabel);
  const embedType: FeedPostEmbedType = post.embedType ?? 'NORMAL';
  const embedRenderer = embedRenderers?.[embedType] ?? DEFAULT_POST_EMBED_RENDERERS[embedType];
  const renderedEmbed = embedType !== 'NORMAL' && embedRenderer ? embedRenderer(post) : null;

  const mediaList: FeedPostMediaItem[] = post.media ?? [];
  const photoItems: LightboxItem[] =
    mediaList.length > 0
      ? mediaList
          .filter((m) => m.kind === 'IMAGE' && (m.url || m.thumbnailUrl))
          .map((m) => ({
            mediaKey: `${post.id}:${m.id}`,
            url: (m.url ?? m.thumbnailUrl)!,
            thumbUrl: (m.thumbnailUrl ?? m.url)!,
            caption: m.caption ?? post.content,
            title: `Ảnh của ${post.authorName}`,
          }))
      : (post.images ?? []).map((url, imgIdx) => ({
          mediaKey: `${post.id}:img-${imgIdx}`,
          url,
          thumbUrl: url,
          caption: post.content,
          title: `Ảnh của ${post.authorName}`,
        }));

  const videoItems = mediaList.filter((m) => m.kind === 'VIDEO' && m.url);
  const displayedPhotos = photoItems.slice(0, 4);
  const extraPhotoCount = Math.max(0, photoItems.length - 4);
  const gridMod =
    displayedPhotos.length >= 4
      ? 'post-images-grid--4'
      : `post-images-grid--${displayedPhotos.length}`;

  return (
    <div className="post-content-renderer" data-post-embed-type={embedType}>
      {categoryLabel && (
        <div className="post-category-row">
          <span className="post-category-badge" data-category={post.category}>
            <Tag size={12} aria-hidden="true" />
            {categoryLabel}
          </span>
        </div>
      )}

      {post.content && <p className="feed-post-body">{post.content}</p>}

      {renderedEmbed}

      {displayedPhotos.length > 0 && (
        <div className={`post-images-grid ${gridMod}`}>
          {displayedPhotos.map((photo, idx) => (
            <button
              key={photo.mediaKey ?? idx}
              type="button"
              className="post-image-btn"
              onClick={() => onOpenLightbox(photoItems, idx)}
            >
              <img
                src={photo.thumbUrl ?? photo.url}
                loading="lazy"
                alt={photo.caption ?? `Ảnh ${idx + 1} trong bài viết của ${post.authorName}`}
                onLoad={() => {
                  if (photo.mediaKey) onMediaLoaded?.(photo.mediaKey);
                }}
                onError={() => {
                  if (photo.mediaKey) onMediaError?.(photo.mediaKey);
                }}
              />
              {idx === 3 && extraPhotoCount > 0 && (
                <span className="post-image-more-overlay">+{extraPhotoCount}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {videoItems.length > 0 && (
        <div className="post-video-list">
          {videoItems.map((video) => {
            const durationLabel = formatDurationBadge(video.durationSec);
            const videoKey = `${post.id}:${video.id}`;
            return (
              <div key={video.id} className="post-video-wrap">
                <StableVideoPlayer
                  src={video.url!}
                  ariaLabel={video.caption ?? `Video ${video.fileName} của ${post.authorName}`}
                  onMediaLoaded={() => onMediaLoaded?.(videoKey)}
                  onMediaError={() => onMediaError?.(videoKey)}
                />
                {(video.caption || durationLabel) && (
                  <div className="post-video-caption">
                    <span>{video.caption ?? video.fileName}</span>
                    {durationLabel && <span className="badge badge-muted">{durationLabel}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
