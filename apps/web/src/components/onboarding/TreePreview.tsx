import { useT } from '../../lib/i18n';
import { getInitials } from '../../lib/text';

export interface TreePreviewProps {
  step: 0 | 1 | 2;
  ancestorName: string;
  creatorName: string;
  creatorGeneration: number | null;
}

export function TreePreview({
  step,
  ancestorName,
  creatorName,
  creatorGeneration,
}: TreePreviewProps) {
  const t = useT();

  const trimmedAncestor = ancestorName.trim();
  const centerActive = step >= 1;
  const innerActive = step >= 1;
  const outerActive = step >= 2;
  const youInitials = getInitials(creatorName.trim() || t('Bạn'), 'B');
  const youLabel =
    creatorGeneration != null
      ? t('Bạn, đời {generation}', { generation: creatorGeneration })
      : t('Bạn');

  return (
    <aside className="ob-tree-preview" aria-label={t('Cây của bạn đang hình thành')}>
      <h2 className="ob-tree-title">{t('Cây của bạn đang hình thành')}</h2>

      <div className="ob-tree-stage" aria-hidden="true">
        <svg className="ob-tree-svg" viewBox="0 0 320 320" fill="none">
          <circle
            cx="160"
            cy="160"
            r="156.5"
            stroke={outerActive ? 'var(--brand-fill)' : 'var(--bg-chrome-raised)'}
            strokeWidth="7"
          />
          <circle
            cx="160"
            cy="160"
            r="106.5"
            stroke={innerActive ? 'var(--brand-fill)' : 'var(--bg-chrome-raised)'}
            strokeWidth="7"
          />
          <circle
            cx="160"
            cy="160"
            r="58"
            fill={centerActive ? 'var(--gold)' : 'var(--bg-chrome-raised)'}
          />
        </svg>

        <div className={`ob-tree-center${centerActive ? ' ob-tree-center--active' : ''}`}>
          <span className="ob-tree-center-name">
            {centerActive ? trimmedAncestor || t('Cụ tổ') : t('Cụ tổ')}
          </span>
          {!centerActive && <span className="ob-tree-center-sub">{t('Đời 1')}</span>}
        </div>

        {outerActive && (
          <div className="ob-tree-you-pill">
            <span className="ob-tree-you-dot">{youInitials}</span>
            <span className="ob-tree-you-label">{youLabel}</span>
          </div>
        )}
      </div>
    </aside>
  );
}
