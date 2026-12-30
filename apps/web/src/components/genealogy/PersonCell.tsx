import type { ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { Avatar } from '../ui';
import './members.css';

export interface PersonCellProps {
  name: string;
  subtitle?: ReactNode;
  avatarUrl?: string | null;
  isAnonymous?: boolean;
  isDeceased?: boolean;
  isSelf?: boolean;
  onNameClick?: () => void;
  className?: string;
}

export function PersonCell({
  name,
  subtitle,
  avatarUrl,
  isAnonymous = false,
  isDeceased = false,
  isSelf = false,
  onNameClick,
  className,
}: PersonCellProps) {
  const t = useT();
  const displayName = isAnonymous ? t('Khuyết danh') : name;
  const avatarClass = isAnonymous
    ? 'mb-avatar-removed'
    : isDeceased
      ? 'mb-avatar-deceased'
      : undefined;

  return (
    <div className={['mb-person', className ?? ''].filter(Boolean).join(' ')}>
      <Avatar
        src={isAnonymous ? null : (avatarUrl ?? null)}
        name={displayName}
        fallbackText={isAnonymous ? '?' : undefined}
        size={36}
        tone={!isAnonymous && !isDeceased && isSelf ? 'hoe' : 'lam'}
        className={avatarClass}
        decorative
      />
      <div className="mb-person-text">
        {onNameClick ? (
          <button
            type="button"
            className="mb-person-name-btn"
            onClick={(e) => {
              e.stopPropagation();
              onNameClick();
            }}
          >
            {displayName}
          </button>
        ) : (
          <span className="mb-person-name">{displayName}</span>
        )}
        {subtitle ? <span className="mb-person-sub">{subtitle}</span> : null}
      </div>
    </div>
  );
}
