import { ArrowLeft, X } from 'lucide-react';
import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useT } from '../../lib/i18n';
import './dialog.css';

export type DialogProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  size?: 'md' | 'lg';
  mobile?: 'full' | 'card';
  footer?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
};

export function Dialog({
  isOpen,
  onClose,
  title,
  size = 'md',
  mobile = 'full',
  footer,
  initialFocusRef,
  className,
  children,
}: DialogProps) {
  const t = useT();
  const titleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);

  useFocusTrap({
    isOpen,
    containerRef: panelRef,
    onEscape: onClose,
    initialFocusRef,
    lockScroll: true,
  });

  if (!isOpen) return null;

  const panelClass = ['dlg-panel', `dlg-panel--${size}`, className ?? ''].filter(Boolean).join(' ');
  const backdropClass = `dlg-backdrop dlg-backdrop--mobile-${mobile}`;

  const content = (
    <div
      role="presentation"
      className={backdropClass}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={panelClass}
      >
        <header className="dlg-header">
          <h2 id={titleId} className="dlg-title">
            {title}
          </h2>
          <button
            type="button"
            className="dlg-close"
            aria-label={t('Đóng')}
            onClick={onClose}
          >
            <X size={22} aria-hidden="true" className="dlg-close-icon-desktop" />
            {mobile === 'full' && (
              <ArrowLeft size={22} aria-hidden="true" className="dlg-close-icon-mobile" />
            )}
          </button>
        </header>

        <div className="dlg-body">{children}</div>

        {footer && <footer className="dlg-footer">{footer}</footer>}
      </section>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
