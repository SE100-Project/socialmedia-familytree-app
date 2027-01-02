import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useLanguage } from '../lib/i18n';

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
 * Sau khi tìm thấy `main h1`, chỉ theo dõi đúng phần tử `h1` thay vì quan sát toàn bộ `#root`.
 */
export function usePageHeading() {
  const { pathname } = useLocation();
  const lang = useLanguage();
  const previousPathname = useRef(pathname);
  const waitingForHeading = useRef(false);

  useEffect(() => {
    let timerId: number | null = null;
    let observedHeading: HTMLElement | null = null;
    let observer: MutationObserver | null = null;

    const attachHeadingObserver = (heading: HTMLElement) => {
      if (observedHeading === heading) return;
      observedHeading = heading;
      observer?.disconnect();
      observer = new MutationObserver(scheduleSync);
      observer.observe(heading, { childList: true, subtree: true, characterData: true });
    };

    const sync = () => {
      const heading = document.querySelector<HTMLElement>(HEADING_SELECTOR);
      const text = heading?.textContent?.replace(/\s+/g, ' ').trim();
      const title = text ? `${text} | ${APP_NAME}` : APP_NAME;
      if (document.title !== title) document.title = title;

      if (heading) {
        if (waitingForHeading.current) {
          waitingForHeading.current = false;
          if (!isUserBusy()) focusHeading(heading);
        }
        attachHeadingObserver(heading);
      }
    };

    const scheduleSync = () => {
      if (timerId !== null) return;
      timerId = window.setTimeout(() => {
        timerId = null;
        sync();
      }, 50);
    };

    if (previousPathname.current !== pathname) {
      previousPathname.current = pathname;
      waitingForHeading.current = true;
    }
    sync();

    if (!observedHeading) {
      const target = document.querySelector('main') ?? document.getElementById('root') ?? document.body;
      observer = new MutationObserver(scheduleSync);
      observer.observe(target, { childList: true, subtree: true });
    }

    return () => {
      observer?.disconnect();
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };
  }, [pathname, lang]);
}
