import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
} from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'giapha:chunk-preload-reloaded';

function getSafeStorage(win: Window, explicit?: Storage): Storage | null {
  if (explicit) return explicit;
  try {
    return win.sessionStorage;
  } catch {
    return null;
  }
}

export function clearChunkPreloadFlag(
  win: Window = window,
  storageOverride?: Storage,
): void {
  const storage = getSafeStorage(win, storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // Bỏ qua khi sessionStorage bị chặn.
  }
}

/**
 * Lắng nghe lỗi `vite:preloadError` khi tab cũ tải chunk JS đã bị xóa sau lần deploy mới.
 * - Bỏ qua tự tải lại khi trình duyệt đang offline (`navigator.onLine === false`) để giữ khung lỗi có menu.
 * - Chỉ tự tải lại đúng 1 lần cho tới khi một trang/chunk tải thành công (`clearChunkPreloadFlag`), tránh lặp vô hạn khi mạng chậm.
 */
export function registerChunkPreloadRecovery(
  win: Window = window,
  storageOverride?: Storage,
): () => void {
  const handlePreloadError = (event: Event) => {
    const nav = (win as Window & { navigator?: Navigator }).navigator ??
      (typeof navigator !== 'undefined' ? navigator : undefined);
    if (nav && nav.onLine === false) {
      return;
    }

    const storage = getSafeStorage(win, storageOverride);
    let shouldReload = false;

    if (storage) {
      try {
        const alreadyReloaded = storage.getItem(CHUNK_RELOAD_STORAGE_KEY) === '1';
        if (!alreadyReloaded) {
          storage.setItem(CHUNK_RELOAD_STORAGE_KEY, '1');
          shouldReload = true;
        }
      } catch {
        // Nếu sessionStorage bị chặn (chế độ riêng tư nghiêm ngặt), không tự reload để tránh lặp vô hạn.
        shouldReload = false;
      }
    }

    if (shouldReload) {
      event.preventDefault();
      win.location.reload();
    }
  };

  win.addEventListener('vite:preloadError', handlePreloadError);
  return () => {
    win.removeEventListener('vite:preloadError', handlePreloadError);
  };
}

const failedRouteResetters = new Set<() => void>();

/**
 * Xóa cache của các route từng tải chunk thất bại.
 * Được gọi khi người dùng bấm "Thử lại" trong `RouteErrorBoundary` hoặc khi đổi đường dẫn,
 * tránh xóa cache ngay lúc render khiến React Suspense tự retry lặp vô hạn.
 */
export function resetFailedLazyRoutes(): void {
  const resetters = Array.from(failedRouteResetters);
  failedRouteResetters.clear();
  for (const reset of resetters) {
    reset();
  }
}

/**
 * Bọc `React.lazy` để hỗ trợ thử lại sau khi dynamic import thất bại.
 * - Khi `loader()` lỗi, giữ nguyên `cachedLazy` cho tới khi `resetFailedLazyRoutes()` được gọi,
 *   nhờ đó `RouteErrorBoundary` bắt lỗi ngay thay vì gọi lại `loader()` trong quá trình reconcile.
 * - Khi tải thành công, tái sử dụng `cachedLazy` cho các lần vào lại (không chớp fallback).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRoute<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): ComponentType<ComponentProps<T>> {
  let cachedLazy: LazyExoticComponent<T> | null = null;
  const reset = () => {
    cachedLazy = null;
  };

  const ensureLazy = (): LazyExoticComponent<T> => {
    if (!cachedLazy) {
      cachedLazy = lazy(() =>
        loader()
          .then((mod) => {
            if (typeof window !== 'undefined') {
              clearChunkPreloadFlag(window);
            }
            return mod;
          })
          .catch((err) => {
            failedRouteResetters.add(reset);
            throw err;
          }),
      );
    }
    return cachedLazy;
  };

  function LazyRouteWrapper(props: ComponentProps<T>) {
    return createElement(ensureLazy(), props);
  }

  return LazyRouteWrapper;
}
