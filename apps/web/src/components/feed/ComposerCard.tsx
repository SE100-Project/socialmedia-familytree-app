import { Image } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { Avatar } from '../ui';
import './feed.css';

export interface ComposerCardProps {
  avatarUrl?: string | null;
  name?: string | null;
  fallbackText?: string;
  hasDraft: boolean;
  onOpen: (pickMedia?: boolean) => void;
}

function extractFirstName(name: string | null | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) return null;
  if (/^[+\d\s().-]+$/.test(trimmed)) return null;
  if (/^[A-Za-z]{2,}\d+$/.test(trimmed)) return null;
  const parts = trimmed.split(/\s+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

export function ComposerCard({
  avatarUrl,
  name,
  fallbackText,
  hasDraft,
  onOpen,
}: ComposerCardProps) {
  const t = useT();
  const firstName = extractFirstName(name);

  const fullPrompt = firstName
    ? t('{name} ơi, hôm nay nhà mình có gì vui?', { name: firstName })
    : t('Hôm nay nhà mình có gì vui?');

  return (
    <div className="fd-composer-card">
      <Avatar
        src={avatarUrl ?? null}
        name={name ?? undefined}
        fallbackText={fallbackText}
        size={48}
        tone="hoe"
        decorative
      />
      <div className="fd-composer-card-actions">
        <button
          type="button"
          className="fd-composer-trigger"
          onClick={() => onOpen(false)}
        >
          {hasDraft ? (
            t('Viết tiếp bài đang soạn')
          ) : (
            <>
              <span className="fd-composer-prompt-full">{fullPrompt}</span>
              <span className="fd-composer-prompt-short">{t('Nhà mình có gì vui?')}</span>
            </>
          )}
        </button>
        <button
          type="button"
          className="fd-composer-media-btn"
          aria-label={t('Ảnh, video')}
          onClick={() => onOpen(true)}
        >
          <Image size={22} className="fd-composer-media-icon" aria-hidden="true" />
          <span className="fd-composer-media-label">{t('Ảnh, video')}</span>
        </button>
      </div>
    </div>
  );
}
