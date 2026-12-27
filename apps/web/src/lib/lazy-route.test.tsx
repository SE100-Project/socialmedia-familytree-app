// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  clearChunkPreloadFlag,
  lazyRoute,
  registerChunkPreloadRecovery,
  resetFailedLazyRoutes,
} from './lazy-route';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('lazy-route recovery (PR 4B)', () => {
  it('tự reload đúng 1 lần khi gặp vite:preloadError, chỉ cho reload lại sau khi clearChunkPreloadFlag', () => {
    const reload = vi.fn();
    const fakeWindow = new EventTarget() as unknown as Window;
    Object.defineProperty(fakeWindow, 'location', {
      value: { reload },
      configurable: true,
    });
    Object.defineProperty(fakeWindow, 'navigator', {
      value: { onLine: true },
      configurable: true,
    });
    const storage = createMemoryStorage();
    const cleanup = registerChunkPreloadRecovery(fakeWindow, storage);

    try {
      const firstEvent = new Event('vite:preloadError', { cancelable: true });
      fakeWindow.dispatchEvent(firstEvent);
      expect(firstEvent.defaultPrevented).toBe(true);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(storage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('1');

      const secondEvent = new Event('vite:preloadError', { cancelable: true });
      fakeWindow.dispatchEvent(secondEvent);
      expect(secondEvent.defaultPrevented).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);

      clearChunkPreloadFlag(fakeWindow, storage);
      const thirdEvent = new Event('vite:preloadError', { cancelable: true });
      fakeWindow.dispatchEvent(thirdEvent);
      expect(thirdEvent.defaultPrevented).toBe(true);
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      cleanup();
    }
  });

  it('bỏ qua tự reload khi đang offline (navigator.onLine === false)', () => {
    const reload = vi.fn();
    const fakeWindow = new EventTarget() as unknown as Window;
    Object.defineProperty(fakeWindow, 'location', {
      value: { reload },
      configurable: true,
    });
    Object.defineProperty(fakeWindow, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    const storage = createMemoryStorage();
    const cleanup = registerChunkPreloadRecovery(fakeWindow, storage);

    try {
      const event = new Event('vite:preloadError', { cancelable: true });
      fakeWindow.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(storage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBeNull();
    } finally {
      cleanup();
    }
  });

  it('giữ nguyên menu khi chunk lỗi và thực sự tải lại khi bấm "Thử lại"', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let attempt = 0;
      const BrokenPage = lazyRoute(async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('Failed to fetch dynamically imported module');
        }
        return {
          default: () => <div>Nội dung trang đã phục hồi</div>,
        };
      });

      render(
        <div>
          <nav aria-label="Menu chính">Menu vẫn hiển thị</nav>
          <main>
            <ErrorBoundary
              variant="section"
              title="Không thể hiển thị trang này"
              onReset={resetFailedLazyRoutes}
            >
              <Suspense fallback={<div>Đang tải...</div>}>
                <BrokenPage />
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>,
      );

      expect(await screen.findByText('Không thể hiển thị trang này')).toBeTruthy();
      expect(screen.getByRole('navigation', { name: 'Menu chính' })).toBeTruthy();
      expect(attempt).toBe(1);

      fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
      expect(await screen.findByText('Nội dung trang đã phục hồi')).toBeTruthy();
      expect(attempt).toBe(2);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
