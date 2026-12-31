import { Heart } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { REACTION_META, REACTION_ORDER } from './feed-labels';
import './feed.css';

const HOVER_OPEN_DELAY_MS = 160;
const HOVER_CLOSE_DELAY_MS = 220;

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
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimers, [clearHoverTimers]);

  const activeMeta = myReaction ? REACTION_META[myReaction] : null;
  const TriggerIcon = activeMeta ? activeMeta.icon : Heart;
  const iconSize = compact ? 15 : 20;

  return (
    <div
      className="fd-rx-wrap"
      onPointerEnter={(e) => {
        if (disabled || e.pointerType === 'touch') return;
        clearHoverTimers();
        openTimerRef.current = window.setTimeout(() => {
          openTimerRef.current = null;
          setOpen(true);
        }, HOVER_OPEN_DELAY_MS);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'touch') return;
        clearHoverTimers();
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          setOpen(false);
        }, HOVER_CLOSE_DELAY_MS);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          clearHoverTimers();
          setOpen(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          clearHoverTimers();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`${compact ? 'fd-cmt-action' : 'fd-action-btn'}${myReaction ? ' is-active' : ''}`}
        data-reaction={myReaction ?? undefined}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          clearHoverTimers();
          setOpen((prev) => !prev);
        }}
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
                data-reaction={kind}
                aria-pressed={myReaction === kind}
                onClick={() => {
                  clearHoverTimers();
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
