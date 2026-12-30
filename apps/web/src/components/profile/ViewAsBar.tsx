import { Eye, X } from 'lucide-react';
import type { RefObject } from 'react';
import { useT } from '../../lib/i18n';
import { Button } from '../ui';

export interface ViewAsBarProps {
  hiddenLabels: readonly string[];
  exitWrapRef?: RefObject<HTMLDivElement | null>;
  onExit: () => void;
}

export function ViewAsBar({ hiddenLabels, exitWrapRef, onExit }: ViewAsBarProps) {
  const t = useT();
  const baseText = t('Người trong họ thấy trang của bạn như thế này.');
  const hiddenText =
    hiddenLabels.length > 0
      ? ` ${t('Đang ẩn: {items}.', { items: hiddenLabels.join(', ') })}`
      : '';

  return (
    <div className="pf-viewas" role="status">
      <div className="pf-wrap pf-viewas-inner">
        <div className="pf-viewas-copy">
          <Eye size={20} className="pf-viewas-icon" aria-hidden="true" />
          <span>
            {baseText}
            {hiddenText}
          </span>
        </div>

        <div ref={exitWrapRef}>
          <Button type="button" size="sm" variant="secondary" onClick={onExit}>
            <X size={16} aria-hidden="true" />
            <span>{t('Thoát chế độ xem')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
