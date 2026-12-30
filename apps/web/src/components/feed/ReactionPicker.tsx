import { Heart } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { REACTION_META, REACTION_ORDER } from './feed-labels';
import './feed.css';

export interface ReactionPickerProps {
  myReaction: FeedReactionKind | null;
  disabled?: boolean;
  compact?: boolean;
  count?: number;
  ariaLabel?: string;
  onSelect: (kind: FeedReactionKind | null) => void;
}

export function ReactionPicker({
  myReaction,
  disabled = false,
  compact = false,
  count,
  ariaLabel,
  onSelect,
}: ReactionPickerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeMeta = myReaction ? REACTION_META[myReaction] : null;
  const TriggerIcon = activeMeta ? activeMeta.icon : Heart;
  const iconSize = compact ? 15 : 20;

  return (
    <div
      className="fd-rx-wrap"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`${compact ? 'fd-cmt-action' : 'fd-action-btn'}${myReaction ? ' is-active' : ''}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
      >
        <TriggerIcon
          size={iconSize}
          aria-hidden="true"
          fill={activeMeta?.filled ? 'currentColor' : 'none'}
        />
        <span>{activeMeta ? t(activeMeta.labelKey) : t('Cảm xúc')}</span>
        {compact && typeof count === 'number' && count > 0 && (
          <span className="fd-cmt-rx-count">{count}</span>
        )}
      </button>

      {open && (
        <div
          className="fd-rx-popover"
          role="group"
          aria-label={ariaLabel ?? t('Chọn cảm xúc')}
        >
          {REACTION_ORDER.map((kind) => {
            const meta = REACTION_META[kind];
            const Icon = meta.icon;
            return (
              <button
                key={kind}
                type="button"
                className="fd-rx-option"
                aria-pressed={myReaction === kind}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                  onSelect(myReaction === kind ? null : kind);
                }}
              >
                <span className={`fd-rx-badge ${meta.badgeClass}`} aria-hidden="true">
                  <Icon size={14} fill={meta.filled ? 'currentColor' : 'none'} />
                </span>
                <span>{t(meta.labelKey)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
