import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export const APP_NAME = 'Gia Phả Số';

const HEADING_SELECTOR = 'main h1';

/** Người dùng đang gõ hoặc đang ở trong hộp thoại thì không giành tiêu điểm. */
function isUserBusy(): boolean {
  const active = document.activeElement;
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return true;
  return active instanceof HTMLElement && active.matches('main :is(input, select, textarea)');
}

function focusHeading(heading: HTMLElement) {
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

/**
 * Tiêu đề trình duyệt đi theo `h1` của trang. Đổi trang thì tiêu điểm về `h1` của trang mới;
 * đổi tham số trên đường dẫn thì giữ nguyên tiêu điểm.
 */
export function usePageHeading() {
  const { pathname } = useLocation();
  const previousPathname = useRef(pathname);
  const waitingForHeading = useRef(false);

  useEffect(() => {
    const sync = () => {
      const heading = document.querySelector<HTMLElement>(HEADING_SELECTOR);
      const text = heading?.textContent?.replace(/\s+/g, ' ').trim();
      const title = text ? `${text} | ${APP_NAME}` : APP_NAME;
      if (document.title !== title) document.title = title;

      if (heading && waitingForHeading.current) {
        waitingForHeading.current = false;
        if (!isUserBusy()) focusHeading(heading);
      }
    };

    if (previousPathname.current !== pathname) {
      previousPathname.current = pathname;
      waitingForHeading.current = true;
    }
    sync();

    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        sync();
      });
    };

    const target =
      document.querySelector('main') ??
      document.getElementById('root') ??
      document.body;
    const observer = new MutationObserver(scheduleSync);
    observer.observe(target, { childList: true, subtree: true, characterData: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [pathname]);
}
