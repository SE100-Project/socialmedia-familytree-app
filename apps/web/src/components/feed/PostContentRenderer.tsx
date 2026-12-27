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

function readPayloadNumber(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  if (!payload) return null;
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} đ`;
}

function DefaultEmbedCard({
  embedType,
  post,
}: {
  embedType: Exclude<FeedPostEmbedType, 'NORMAL'>;
  post: FeedPostView;
}) {
  const payload = post.embedPayload;
  const unavailable =
    !payload ||
    payload.available === false ||
    payload.unavailable === true ||
    payload.hidden === true;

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

  const renderBody = () => {
    if (unavailable) {
      const unavailableMsg =
        embedType === 'EVENT' && payload?.cancelled === true
          ? 'Sự kiện đính kèm đã bị hủy.'
          : 'Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.';
      const quoteOnUnavailable =
        embedType === 'SHARE' ? readPayloadString(payload, ['quote']) : null;
      return (
        <>
          {quoteOnUnavailable && <p className="post-embed-card-quote">“{quoteOnUnavailable}”</p>}
          <p className="post-embed-card-muted">{unavailableMsg}</p>
        </>
      );
    }

    if (embedType === 'MEMORIAL') {
      const fullName = readPayloadString(payload, ['fullName', 'displayName']);
      const branchName = readPayloadString(payload, ['branchName']);
      const generation = readPayloadNumber(payload, 'generation');
      const deathDate = readPayloadString(payload, ['deathDate']);
      const deathCalendar = readPayloadString(payload, ['deathCalendar']);
      const parts = [
        generation != null ? `Đời ${generation}` : null,
        branchName,
        deathDate
          ? `Ngày mất: ${deathDate}${deathCalendar === 'LUNAR' ? ' (Âm lịch)' : ''}`
          : null,
      ].filter(Boolean);
      return (
        <>
          {fullName && <div className="post-embed-card-title">{fullName}</div>}
          {parts.length > 0 && <p className="post-embed-card-desc">{parts.join(' · ')}</p>}
        </>
      );
    }

    if (embedType === 'EVENT') {
      const title = readPayloadString(payload, ['title']);
      const solarDate = readPayloadString(payload, ['solarDate']);
      const originalDate = readPayloadString(payload, ['originalDate']);
      const calendar = readPayloadString(payload, ['calendar']);
      const location = readPayloadString(payload, ['location']);
      const description = readPayloadString(payload, ['description']);
      const dateText = solarDate
        ? calendar === 'LUNAR' && originalDate
          ? `${originalDate} (Âm lịch · Dương: ${solarDate})`
          : solarDate
        : originalDate;
      const metaParts = [dateText, location].filter(Boolean);
      return (
        <>
          {title && <div className="post-embed-card-title">{title}</div>}
          {metaParts.length > 0 && (
            <p className="post-embed-card-meta">{metaParts.join(' · ')}</p>
          )}
          {description && <p className="post-embed-card-desc">{description}</p>}
        </>
      );
    }

    if (embedType === 'FUNDRAISING') {
      const name = readPayloadString(payload, ['name', 'title']);
      const purpose = readPayloadString(payload, ['purpose', 'description']);
      const fundName = readPayloadString(payload, ['fundName']);
      const targetAmount = readPayloadNumber(payload, 'targetAmount');
      const metaParts = [
        fundName,
        targetAmount != null && targetAmount > 0 ? `Mục tiêu: ${formatVnd(targetAmount)}` : null,
      ].filter(Boolean);
      return (
        <>
          {name && <div className="post-embed-card-title">{name}</div>}
          {metaParts.length > 0 && (
            <p className="post-embed-card-meta">{metaParts.join(' · ')}</p>
          )}
          {purpose && <p className="post-embed-card-desc">{purpose}</p>}
        </>
      );
    }

    // SHARE (POST | PROFILE | EVENT | FUNDRAISING)
    const quote = readPayloadString(payload, ['quote']);
    const authorName = readPayloadString(payload, ['authorName']);
    const title = readPayloadString(payload, ['title', 'name', 'fullName', 'displayName']);
    const content = readPayloadString(payload, ['content', 'purpose', 'description']);
    const metaParts = [authorName, readPayloadString(payload, ['branchName'])].filter(Boolean);

    return (
      <>
        {quote && <p className="post-embed-card-quote">“{quote}”</p>}
        {metaParts.length > 0 && (
          <p className="post-embed-card-meta">{metaParts.join(' · ')}</p>
        )}
        {title && <div className="post-embed-card-title">{title}</div>}
        {content && <p className="post-embed-card-desc">{content}</p>}
      </>
    );
  };

  return (
    <div
      className={`post-embed-card post-embed-card--${meta.tone}`}
      data-embed-type={embedType}
    >
      <div className="post-embed-card-head">
        <Icon size={15} aria-hidden="true" />
        <span>{meta.label}</span>
      </div>
      {renderBody()}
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
