import { Calendar, Coins, Flame, Share2, Tag } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  type FeedPostEmbedType,
  type FeedPostMediaItem,
  type FeedPostView,
} from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { getPostCategoryDisplayLabel } from './feed-labels';
import './feed.css';

export const FEED_MEDIA_STALE_TIME_MS = 20 * 60 * 1000;

import { EventEmbedCard, FundraisingEmbedCard, MemorialEmbedCard } from './FeedEmbedCards';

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

export function extractPostLightboxItems(post: FeedPostView): LightboxItem[] {
  const mediaList: FeedPostMediaItem[] = post.media ?? [];
  if (mediaList.length > 0) {
    return mediaList
      .filter((m) => m.kind === 'IMAGE' && (m.url || m.thumbnailUrl))
      .map((m) => ({
        mediaKey: `${post.id}:${m.id}`,
        url: (m.url ?? m.thumbnailUrl)!,
        thumbUrl: (m.thumbnailUrl ?? m.url)!,
        caption: m.caption ?? post.content,
        title: post.authorName,
      }));
  }
  return (post.images ?? []).map((url, imgIdx) => ({
    mediaKey: `${post.id}:img-${imgIdx}`,
    url,
    thumbUrl: url,
    caption: post.content,
    title: post.authorName,
  }));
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
      className="fd-video-player"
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

function parseIsoYmd(value: string | null): { year: number; day: number; month: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, day, month };
}

function formatYmdAsDmy(value: string | null): string | null {
  if (!value) return null;
  const parsed = parseIsoYmd(value);
  if (!parsed) return value;
  return `${String(parsed.day).padStart(2, '0')}/${String(parsed.month).padStart(2, '0')}/${parsed.year}`;
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} đ`;
}

export function renderTextWithMentions(text: string): ReactNode {
  const regex = /@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const displayName = match[1];
    const profileId = match[2];
    parts.push(
      <Link
        key={`${match.index}-${profileId}`}
        to={`/profile/${encodeURIComponent(profileId)}`}
        className="fd-mention"
      >
        @{displayName}
      </Link>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex === 0) return text;
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function DefaultEmbedCard({
  embedType,
  post,
}: {
  embedType: Exclude<FeedPostEmbedType, 'NORMAL'>;
  post: FeedPostView;
}) {
  const t = useT();
  const payload = post.embedPayload;
  const unavailable =
    !payload ||
    payload.available === false ||
    payload.unavailable === true ||
    payload.hidden === true;

  const metaByType: Record<
    Exclude<FeedPostEmbedType, 'NORMAL'>,
    { labelKey: string; icon: typeof Calendar; tone: string }
  > = {
    MEMORIAL: { labelKey: 'Thẻ tưởng niệm / Ngày giỗ', icon: Flame, tone: 'memorial' },
    EVENT: { labelKey: 'Sự kiện gia tộc', icon: Calendar, tone: 'event' },
    FUNDRAISING: { labelKey: 'Chiến dịch gây quỹ', icon: Coins, tone: 'fundraising' },
    SHARE: { labelKey: 'Bài viết chia sẻ', icon: Share2, tone: 'share' },
  };

  const meta = metaByType[embedType];
  const Icon = meta.icon;

  if (unavailable) {
    const unavailableMsg =
      embedType === 'EVENT' && payload?.cancelled === true
        ? t('Sự kiện đính kèm đã bị hủy.')
        : t('Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.');
    const quoteOnUnavailable =
      embedType === 'SHARE' ? readPayloadString(payload, ['quote']) : null;
    return (
      <div className={`fd-embed fd-embed--${meta.tone}`} data-embed-type={embedType}>
        <div className="fd-embed-head">
          <Icon size={15} aria-hidden="true" />
          <span>{t(meta.labelKey)}</span>
        </div>
        {quoteOnUnavailable && (
          <p className="fd-embed-quote">“{renderTextWithMentions(quoteOnUnavailable)}”</p>
        )}
        <p className="fd-embed-muted">{unavailableMsg}</p>
      </div>
    );
  }

  if (embedType === 'EVENT') {
    const title = readPayloadString(payload, ['title']);
    const eventId = readPayloadString(payload, ['eventId']);
    const solarDate = readPayloadString(payload, ['solarDate']);
    const originalDate = readPayloadString(payload, ['originalDate']);
    const calendar = readPayloadString(payload, ['calendar']);
    const location = readPayloadString(payload, ['location']);
    const description = readPayloadString(payload, ['description']);
    const dateTile = parseIsoYmd(solarDate);
    const dateText = dateTile
      ? calendar === 'LUNAR' && originalDate
        ? t('Âm lịch {date}', { date: formatYmdAsDmy(originalDate) ?? originalDate })
        : null
      : calendar === 'LUNAR' && originalDate
        ? t('Âm lịch {date}', { date: formatYmdAsDmy(originalDate) ?? originalDate })
        : (formatYmdAsDmy(solarDate) ?? formatYmdAsDmy(originalDate));
    const metaParts = [dateText, location].filter(Boolean);

    return (
      <div className="fd-embed fd-embed--event" data-embed-type="EVENT">
        <span className="visually-hidden">{t(meta.labelKey)}</span>
        <div className="fd-embed-event-row">
          {dateTile && (
            <div className="fd-embed-date-tile" aria-hidden="true">
              <span className="fd-embed-date-day">{dateTile.day}</span>
              <span className="fd-embed-date-month">
                {t('Th {month}', { month: dateTile.month })}
              </span>
            </div>
          )}
          <div className="fd-embed-event-body">
            {title && (
              <div className="fd-embed-title">
                {eventId ? (
                  <Link to={`/calendar/events/${encodeURIComponent(eventId)}`}>{title}</Link>
                ) : (
                  title
                )}
              </div>
            )}
            {metaParts.length > 0 && <p className="fd-embed-meta">{metaParts.join(' · ')}</p>}
            {description && <p className="fd-embed-desc">{description}</p>}
          </div>
        </div>
      </div>
    );
  }

  if (embedType === 'MEMORIAL') {
    const fullName = readPayloadString(payload, ['fullName', 'displayName']);
    const profileId = readPayloadString(payload, ['profileId', 'sourceProfileId']);
    const branchName = readPayloadString(payload, ['branchName']);
    const generation = readPayloadNumber(payload, 'generation');
    const deathDate = readPayloadString(payload, ['deathDate']);
    const deathCalendar = readPayloadString(payload, ['deathCalendar']);
    const parts = [
      generation != null ? t('Đời {generation}', { generation }) : null,
      branchName,
      deathDate
        ? deathCalendar === 'LUNAR'
          ? t('Ngày mất: {date} (Âm lịch)', { date: deathDate })
          : t('Ngày mất: {date}', { date: deathDate })
        : null,
    ].filter(Boolean);

    return (
      <div className="fd-embed fd-embed--memorial" data-embed-type="MEMORIAL">
        <div className="fd-embed-head">
          <Icon size={15} aria-hidden="true" />
          <span>{t(meta.labelKey)}</span>
        </div>
        {fullName && (
          <div className="fd-embed-title">
            {profileId ? (
              <Link to={`/profile/${encodeURIComponent(profileId)}`}>{fullName}</Link>
            ) : (
              fullName
            )}
          </div>
        )}
        {parts.length > 0 && <p className="fd-embed-desc">{parts.join(' · ')}</p>}
      </div>
    );
  }

  if (embedType === 'FUNDRAISING') {
    const name = readPayloadString(payload, ['name', 'title']);
    const purpose = readPayloadString(payload, ['purpose', 'description']);
    const fundName = readPayloadString(payload, ['fundName']);
    const targetAmount = readPayloadNumber(payload, 'targetAmount');
    const metaParts = [
      fundName,
      targetAmount != null && targetAmount > 0
        ? t('Mục tiêu: {amount}', { amount: formatVnd(targetAmount) })
        : null,
    ].filter(Boolean);

    return (
      <div className="fd-embed fd-embed--fundraising" data-embed-type="FUNDRAISING">
        <div className="fd-embed-head">
          <Icon size={15} aria-hidden="true" />
          <span>{t(meta.labelKey)}</span>
        </div>
        {name && (
          <div className="fd-embed-title">
            <Link to="/funds">{name}</Link>
          </div>
        )}
        {metaParts.length > 0 && <p className="fd-embed-meta">{metaParts.join(' · ')}</p>}
        {purpose && <p className="fd-embed-desc">{purpose}</p>}
      </div>
    );
  }

  // SHARE (POST | PROFILE | EVENT | FUNDRAISING)
  const quote = readPayloadString(payload, ['quote']);
  const authorName = readPayloadString(payload, ['authorName']);
  const title = readPayloadString(payload, ['title', 'name', 'fullName', 'displayName']);
  const content = readPayloadString(payload, ['content', 'purpose', 'description']);
  const metaParts = [authorName, readPayloadString(payload, ['branchName'])].filter(Boolean);

  return (
    <div className="fd-embed fd-embed--share" data-embed-type="SHARE">
      <div className="fd-embed-head">
        <Icon size={15} aria-hidden="true" />
        <span>{t(meta.labelKey)}</span>
      </div>
      {quote && <p className="fd-embed-quote">“{renderTextWithMentions(quote)}”</p>}
      {metaParts.length > 0 && <p className="fd-embed-meta">{metaParts.join(' · ')}</p>}
      {title && <div className="fd-embed-title">{title}</div>}
      {content && <p className="fd-embed-desc">{renderTextWithMentions(content)}</p>}
    </div>
  );
}

export const DEFAULT_POST_EMBED_RENDERERS: PostEmbedRendererRegistry = {
  NORMAL: () => null,
  MEMORIAL: (post) => <MemorialEmbedCard post={post} />,
  EVENT: (post) => <EventEmbedCard post={post} />,
  FUNDRAISING: (post) => <FundraisingEmbedCard post={post} />,
  SHARE: (post) => <DefaultEmbedCard embedType="SHARE" post={post} />,
};

export interface PostContentRendererProps {
  post: FeedPostView;
  showCategory?: boolean;
  embedRenderers?: PostEmbedRendererRegistry;
  onOpenLightbox: (items: LightboxItem[], index: number) => void;
  onMediaLoaded?: (mediaKey: string) => void;
  onMediaError?: (mediaKey: string) => void;
}

/**
 * Bộ hiển thị nội dung bài viết theo loại nội dung (F2-14):
 * - Nhãn chuyên mục (category) khi `showCategory` bật
 * - Nội dung văn bản
 * - Khối thẻ nhúng mở rộng theo `embedType` (sẵn sàng cho FE-1 gắn thẻ ở F1-20)
 * - Lưới nhiều ảnh (1–4+ ô kèm lớp phủ +N) & trình phát video
 */
export function PostContentRenderer({
  post,
  showCategory = true,
  embedRenderers,
  onOpenLightbox,
  onMediaLoaded,
  onMediaError,
}: PostContentRendererProps) {
  const t = useT();
  const categoryLabel = showCategory
    ? getPostCategoryDisplayLabel(post.category, post.categoryLabel, t)
    : null;
  const embedType: FeedPostEmbedType = post.embedType ?? 'NORMAL';
  const embedRenderer = embedRenderers?.[embedType] ?? DEFAULT_POST_EMBED_RENDERERS[embedType];
  const renderedEmbed = embedType !== 'NORMAL' && embedRenderer ? embedRenderer(post) : null;

  const mediaList: FeedPostMediaItem[] = post.media ?? [];
  const photoItems = extractPostLightboxItems(post);

  const videoItems = mediaList.filter((m) => m.kind === 'VIDEO' && m.url);
  const displayedPhotos = photoItems.slice(0, 4);
  const extraPhotoCount = Math.max(0, photoItems.length - 4);
  const gridMod =
    displayedPhotos.length >= 4 ? 'fd-media--4' : `fd-media--${displayedPhotos.length}`;

  return (
    <div className="fd-content" data-post-embed-type={embedType}>
      {categoryLabel && (
        <div className="fd-cat-row">
          <span className="fd-cat-chip" data-category={post.category}>
            <Tag size={12} aria-hidden="true" />
            {categoryLabel}
          </span>
        </div>
      )}

      {post.content && <p className="fd-body">{renderTextWithMentions(post.content)}</p>}

      {renderedEmbed}

      {displayedPhotos.length > 0 && (
        <div className={`fd-media ${gridMod}`}>
          {displayedPhotos.map((photo, idx) => (
            <button
              key={photo.mediaKey ?? idx}
              type="button"
              className="fd-media-btn"
              onClick={() => onOpenLightbox(photoItems, idx)}
            >
              <img
                src={photo.thumbUrl ?? photo.url}
                loading="lazy"
                alt={
                  photo.caption?.trim() ||
                  t('Ảnh {index} trong bài viết của {name}', {
                    index: idx + 1,
                    name: post.authorName,
                  })
                }
                onLoad={() => {
                  if (photo.mediaKey) onMediaLoaded?.(photo.mediaKey);
                }}
                onError={() => {
                  if (photo.mediaKey) onMediaError?.(photo.mediaKey);
                }}
              />
              {idx === 3 && extraPhotoCount > 0 && (
                <span className="fd-media-more">+{extraPhotoCount}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {videoItems.length > 0 && (
        <div className="fd-video-list">
          {videoItems.map((video) => {
            const durationLabel = formatDurationBadge(video.durationSec);
            const videoKey = `${post.id}:${video.id}`;
            return (
              <div key={video.id} className="fd-video-wrap">
                <StableVideoPlayer
                  src={video.url!}
                  ariaLabel={
                    video.caption ??
                    t('Video {file} của {name}', {
                      file: video.fileName,
                      name: post.authorName,
                    })
                  }
                  onMediaLoaded={() => onMediaLoaded?.(videoKey)}
                  onMediaError={() => onMediaError?.(videoKey)}
                />
                {(video.caption || durationLabel) && (
                  <div className="fd-video-caption">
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
