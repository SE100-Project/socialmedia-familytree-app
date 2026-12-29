import { CircleHelp } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { TREE_SYMBOL_LIST, TreeSymbol } from './TreeSymbols';

export interface TreeLegendProps {
  compact: boolean;
  onOpenGuide: () => void;
}

export function TreeLegend({ compact, onOpenGuide }: TreeLegendProps) {
  const t = useT();

  if (compact) {
    return (
      <button
        type="button"
        className="tr-legend-fab"
        aria-label={t('Cách đọc cây')}
        title={t('Cách đọc cây')}
        onClick={onOpenGuide}
      >
        <CircleHelp size={20} aria-hidden="true" />
      </button>
    );
  }

  const lifeItems = TREE_SYMBOL_LIST.filter((item) => item.group === 'life');
  const maritalItems = TREE_SYMBOL_LIST.filter((item) => item.group === 'marital');

  return (
    <div className="tr-legend" role="region" aria-label={t('Chú giải ký hiệu')}>
      <div className="tr-legend-list">
        {lifeItems.map((item) => (
          <span key={item.kind} className="tr-legend-item">
            <TreeSymbol kind={item.kind} size={22} />
            <span>{t(item.labelKey)}</span>
          </span>
        ))}
        <span className="tr-legend-divider" aria-hidden="true" />
        {maritalItems.map((item) => (
          <span key={item.kind} className="tr-legend-item">
            <TreeSymbol kind={item.kind} size={22} />
            <span>{t(item.labelKey)}</span>
          </span>
        ))}
      </div>

      <button type="button" className="tr-legend-guide-btn" onClick={onOpenGuide}>
        <CircleHelp size={16} aria-hidden="true" />
        <span>{t('Xem hướng dẫn')}</span>
      </button>
    </div>
  );
}
