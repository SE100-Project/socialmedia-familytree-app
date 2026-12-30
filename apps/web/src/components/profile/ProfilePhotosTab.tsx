import { useT } from '../../lib/i18n';
import { FeedEmptyState, FeedErrorState, FeedSkeleton } from '../feed/FeedStates';
import type { ProfilePhotoItem } from './profile-fields';

export interface ProfilePhotosTabProps {
  photos: readonly ProfilePhotoItem[];
  isLoading: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  onOpenPhoto: (photo: ProfilePhotoItem) => void;
}

export function ProfilePhotosTab({
  photos,
  isLoading,
  errorMessage,
  onRetry,
  onOpenPhoto,
}: ProfilePhotosTabProps) {
  const t = useT();

  if (isLoading) {
    return <FeedSkeleton />;
  }

  if (errorMessage && onRetry) {
    return <FeedErrorState message={errorMessage} onRetry={onRetry} />;
  }

  if (photos.length === 0) {
    return <FeedEmptyState title={t('Chưa có ảnh nào')} />;
  }

  return (
    <section className="pf-photos-card" aria-label={t('Ảnh')}>
      <div className="pf-photos-grid">
        {photos.map((photo, idx) => (
          <button
            key={photo.key}
            type="button"
            className="pf-photo-tile"
            aria-label={t('Ảnh {current}', { current: idx + 1 })}
            onClick={() => onOpenPhoto(photo)}
          >
            <img src={photo.thumbUrl} alt={photo.caption ?? ''} loading="lazy" />
          </button>
        ))}
      </div>
    </section>
  );
}
