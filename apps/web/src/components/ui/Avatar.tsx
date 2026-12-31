import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { getInitials } from '../../lib/text';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number;

export interface AvatarProps {
  src?: string | null;
  name?: string | null;
  fallbackText?: string;
  size?: AvatarSize;
  tone?: 'lam' | 'hoe';
  className?: string;
  alt?: string;
  decorative?: boolean;
}

const SIZE_PX: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', number> = {
  xs: 26,
  sm: 32,
  md: 40,
  lg: 56,
  xl: 72,
};

function getSizeClass(size: AvatarSize): string {
  if (typeof size !== 'number') return `ui-avatar--${size}`;
  if (size <= 36) return 'ui-avatar--sm';
  if (size <= 48) return 'ui-avatar--md';
  return 'ui-avatar--lg';
}

/**
 * Hiển thị ảnh đại diện / chân dung bo tròn với fallback tự động về chữ cái đầu
 * khi chưa có ảnh hoặc khi ảnh lỗi tải.
 */
export function Avatar({
  src,
  name,
  fallbackText,
  size = 'md',
  tone = 'lam',
  className = '',
  alt,
  decorative = false,
}: AvatarProps) {
  const t = useT();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const px = typeof size === 'number' ? size : SIZE_PX[size];
  const sizeClass = getSizeClass(size);
  const toneClass = tone === 'hoe' ? ' ui-avatar--hoe' : '';
  const initials = fallbackText ?? getInitials(name, 'TV');
  const showImage = Boolean(src) && !failed;

  return (
    <span
      className={`ui-avatar ${sizeClass}${toneClass}${className ? ` ${className}` : ''}`}
      style={{ width: px, height: px }}
      aria-hidden={decorative || undefined}
    >
      {showImage ? (
        <img
          src={src!}
          alt={decorative ? '' : (alt ?? name ?? t('Ảnh đại diện'))}
          className="ui-avatar-img"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="ui-avatar-initials" aria-hidden="true">
          {initials}
        </span>
      )}
    </span>
  );
}
