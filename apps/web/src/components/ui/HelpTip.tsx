import { CircleQuestionMark } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePopover } from '../../lib/use-popover';
import './help-tip.css';

export interface HelpTipProps {
  label: string;
  children: ReactNode;
}

export function HelpTip({ label, children }: HelpTipProps) {
  const { open, toggle, popoverId, wrapRef, triggerRef } = usePopover();
  const panelRef = useRef<HTMLDivElement>(null);
  const [shiftX, setShiftX] = useState(0);

  useLayoutEffect(() => {
    if (!open) {
      setShiftX(0);
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const vw = window.innerWidth;
    if (vw <= 0 || rect.width === 0) return;

    const margin = 16;
    let nextShift = 0;
    if (rect.right > vw - margin) {
      nextShift = vw - margin - rect.right;
    }
    if (rect.left + nextShift < margin) {
      nextShift = margin - rect.left;
    }
    setShiftX(Math.round(nextShift));
  }, [open]);

  return (
    <div className="htip-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="htip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={toggle}
      >
        <CircleQuestionMark size={18} aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={popoverId}
          role="note"
          className="htip-panel"
          style={shiftX !== 0 ? { transform: `translateX(${shiftX}px)` } : undefined}
        >
          {children}
        </div>
      )}
    </div>
  );
}
