import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export type ModalProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
};

export function Modal({ isOpen, onClose, title, footer, initialFocusRef, children }: ModalProps) {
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

  return (
    <div
      role="presentation"
      className="ui-modal-backdrop"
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
        className="ui-modal-panel"
      >
        <h2 id={titleId} className="ui-modal-title">
          {title}
        </h2>
        {children}
        {footer && <footer className="ui-modal-footer">{footer}</footer>}
      </section>
    </div>
  );
}
