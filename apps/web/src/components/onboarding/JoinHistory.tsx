import { useState } from 'react';
import type { MyJoinRequestItem } from '../../lib/genealogy-api';
import { useLanguage, useT } from '../../lib/i18n';
import { StatusBadge } from '../ui';

const INITIAL_LIMIT = 3;

function formatShortDate(iso: string, lang: 'vi' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export interface JoinHistoryProps {
  items: MyJoinRequestItem[];
}

export function JoinHistory({ items }: JoinHistoryProps) {
  const t = useT();
  const lang = useLanguage();
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  const visible = expanded ? items : items.slice(0, INITIAL_LIMIT);

  return (
    <section className="ob-card" aria-label={t('Các lần gửi trước')}>
      <h2 className="ob-history-title">{t('Các lần gửi trước')}</h2>

      <ul className="ob-history-list">
        {visible.map((req) => {
          const codeText =
            req.kind === 'BY_CLAN_CODE'
              ? t('Mã gia phả {code}', { code: req.referenceCode })
              : t('Mã người thân {code}', { code: req.referenceCode });
          const dateText = formatShortDate(req.createdAt, lang);
          const reasonText = req.decision?.reason
            ? t('Lý do: {reason}', { reason: req.decision.reason })
            : null;

          return (
            <li key={req.id} className="ob-history-item">
              <div className="ob-history-copy">
                <strong className="ob-history-code">{codeText}</strong>
                <span className="ob-history-meta">
                  {reasonText ? `${dateText}. ${reasonText}` : dateText}
                </span>
              </div>
              <StatusBadge status={req.status} />
            </li>
          );
        })}
      </ul>

      {!expanded && items.length > INITIAL_LIMIT && (
        <div>
          <button
            type="button"
            className="link-btn"
            onClick={() => setExpanded(true)}
          >
            {t('Xem tất cả {count}', { count: items.length })}
          </button>
        </div>
      )}
    </section>
  );
}
