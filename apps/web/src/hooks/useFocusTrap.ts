import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const activeTrapStack: symbol[] = [];
let scrollLockCount = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';

function acquireScrollLock() {
  if (typeof document === 'undefined') return;
  if (scrollLockCount === 0) {
    const { style } = document.body;
    savedBodyOverflow = style.overflow;
    savedBodyPaddingRight = style.paddingRight;
    // Thanh cuộn biến mất thì trang giãn ra; bù đúng phần đó để nội dung không giật.
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      const currentPadding = Number.parseFloat(getComputedStyle(document.body).paddingRight) || 0;
      style.paddingRight = `${currentPadding + scrollbarWidth}px`;
      document.documentElement.style.setProperty('--scrollbar-comp', `${scrollbarWidth}px`);
    }
  }
  scrollLockCount += 1;
}

function releaseScrollLock() {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;
    document.documentElement.style.removeProperty('--scrollbar-comp');
  }
}

export interface UseFocusTrapOptions {
  isOpen: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onEscape?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  lockScroll?: boolean;
}

export function useFocusTrap({
  isOpen,
  containerRef,
  onEscape,
  initialFocusRef,
  lockScroll = true,
}: UseFocusTrapOptions) {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const initialFocusRefHolder = useRef(initialFocusRef);
  initialFocusRefHolder.current = initialFocusRef;

  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const trapId = Symbol('focus-trap');
    activeTrapStack.push(trapId);

    if (document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }

    if (lockScroll) {
      acquireScrollLock();
    }

    const rafId = window.requestAnimationFrame(() => {
      if (activeTrapStack[activeTrapStack.length - 1] !== trapId) return;
      const target = initialFocusRefHolder.current?.current;
      if (target) {
        target.focus();
        return;
      }
      const container = containerRef.current;
      if (!container) return;
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (activeTrapStack[activeTrapStack.length - 1] !== trapId) return;

      if (event.key === 'Escape') {
        onEscapeRef.current?.();
        return;
      }
      if (event.key === 'Tab' && containerRef.current) {
        const container = containerRef.current;
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!container.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      const idx = activeTrapStack.lastIndexOf(trapId);
      if (idx !== -1) {
        activeTrapStack.splice(idx, 1);
      }
      if (lockScroll) {
        releaseScrollLock();
      }
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, [isOpen, containerRef, lockScroll]);
}
