import { CloudOff, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { Button } from '../ui';
import './feed.css';

export function FeedSkeleton() {
  const t = useT();
  return (
    <div className="fd-skeleton-list" aria-busy="true">
      <span className="visually-hidden">{t('Đang tải bảng tin')}</span>
      {[0, 1, 2].map((cardIdx) => (
        <div key={cardIdx} className="fd-skeleton-card" aria-hidden="true">
          <div className="fd-skeleton-row">
            <span className="fd-skeleton-circle" />
            <div className="fd-skeleton-lines">
              <span className="fd-skeleton-bar fd-skeleton-bar--r1-a" />
              <span className="fd-skeleton-bar fd-skeleton-bar--r1-b" />
            </div>
          </div>
          <div className="fd-skeleton-row">
            <span className="fd-skeleton-circle" />
            <div className="fd-skeleton-lines">
              <span className="fd-skeleton-bar fd-skeleton-bar--r2-a" />
              <span className="fd-skeleton-bar fd-skeleton-bar--r2-b" />
            </div>
          </div>
          <div className="fd-skeleton-row">
            <span className="fd-skeleton-circle" />
            <div className="fd-skeleton-lines">
              <span className="fd-skeleton-bar fd-skeleton-bar--r3-a" />
              <span className="fd-skeleton-bar fd-skeleton-bar--r3-b" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function FeedEmptyMark() {
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" fill="none" aria-hidden="true">
      <circle
        cx="44"
        cy="44"
        r="42"
        stroke="var(--brand-primary-soft)"
        strokeWidth="4"
        strokeDasharray="198 66"
        strokeLinecap="round"
        transform="rotate(-90 44 44)"
      />
      <circle
        cx="44"
        cy="44"
        r="28"
        stroke="var(--brand-mid)"
        strokeWidth="4"
        strokeDasharray="132 44"
        strokeLinecap="round"
        transform="rotate(-45 44 44)"
      />
      <circle cx="44" cy="44" r="14" fill="var(--gold)" />
    </svg>
  );
}

export interface FeedEmptyStateProps {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionTo?: string;
}

export function FeedEmptyState({
  title,
  description,
  actionLabel,
  onAction,
  actionTo,
}: FeedEmptyStateProps) {
  return (
    <div className="fd-state-card">
      <FeedEmptyMark />
      <h2 className="fd-state-title">{title}</h2>
      {description && <p className="fd-state-desc">{description}</p>}
      {actionLabel && actionTo ? (
        <Link to={actionTo} className="ui-btn ui-btn--primary ui-btn--md">
          {actionLabel}
        </Link>
      ) : actionLabel && onAction ? (
        <Button type="button" variant="primary" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

export interface FeedErrorStateProps {
  message: string;
  onRetry: () => void;
}

export function FeedErrorState({ message, onRetry }: FeedErrorStateProps) {
  const t = useT();
  return (
    <div role="alert" className="fd-state-card">
      <span className="fd-state-icon-error" aria-hidden="true">
        <CloudOff size={40} />
      </span>
      <h2 className="fd-state-title">{t('Chưa tải được bảng tin')}</h2>
      <p className="fd-state-desc">{message}</p>
      <Button type="button" variant="primary" onClick={onRetry}>
        <RefreshCw size={18} aria-hidden="true" />
        <span>{t('Thử tải lại')}</span>
      </Button>
    </div>
  );
}
