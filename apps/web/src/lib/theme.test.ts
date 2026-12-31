import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  getThemePreference,
  initTheme,
  setThemePreference,
  subscribeThemeChange,
} from './theme';

type ChangeHandler = (event: MediaQueryListEvent) => void;

function createMatchMediaMock(initialDark = false) {
  let matches = initialDark;
  const handlers = new Set<ChangeHandler>();

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof listener === 'function') {
        handlers.add(listener as ChangeHandler);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof listener === 'function') {
        handlers.delete(listener as ChangeHandler);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  } as unknown as MediaQueryList;

  const matchMedia = vi.fn(() => mediaQueryList);

  return {
    matchMedia,
    setDark(nextDark: boolean) {
      matches = nextDark;
      const event = { matches: nextDark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const handler of handlers) {
        handler(event);
      }
    },
    listenerCount() {
      return handlers.size;
    },
  };
}

describe('lib/theme', () => {
  const originalMatchMedia = window.matchMedia;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(window, 'localStorage');

  function restoreLocalStorage() {
    if (originalStorageDesc) {
      Object.defineProperty(window, 'localStorage', originalStorageDesc);
    } else {
      delete (window as unknown as Record<string, unknown>).localStorage;
    }
  }

  beforeEach(() => {
    restoreLocalStorage();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    setThemePreference('light');
    window.localStorage.clear();
  });

  afterEach(() => {
    restoreLocalStorage();
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    setThemePreference('light');
    window.localStorage.clear();
  });

  it('mặc định là light và hỗ trợ đủ ba lựa chọn light, dark, system', () => {
    const mock = createMatchMediaMock(true);
    window.matchMedia = mock.matchMedia;

    expect(getThemePreference()).toBe('light');

    const cleanup = initTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    expect(setThemePreference('dark')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    expect(setThemePreference('light')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    expect(setThemePreference('system')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    cleanup();
  });

  it('tự cập nhật data-theme khi chọn system và hệ thống đổi prefers-color-scheme', () => {
    const mock = createMatchMediaMock(false);
    window.matchMedia = mock.matchMedia;
    window.localStorage.setItem(THEME_STORAGE_KEY, 'system');

    const listener = vi.fn();
    const unsubscribe = subscribeThemeChange(listener);
    const cleanup = initTheme();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(mock.listenerCount()).toBe(1);

    mock.setDark(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(listener).toHaveBeenLastCalledWith('system', 'dark');

    mock.setDark(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(listener).toHaveBeenLastCalledWith('system', 'light');

    // Khi chuyển sang chế độ cố định, thay đổi hệ thống không ghi đè data-theme
    setThemePreference('dark');
    mock.setDark(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    cleanup();
    unsubscribe();
    expect(mock.listenerCount()).toBe(0);
  });

  it('vẫn hoạt động an toàn khi trình duyệt chặn localStorage', () => {
    const mock = createMatchMediaMock(true);
    window.matchMedia = mock.matchMedia;

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });

    expect(() => getThemePreference()).not.toThrow();
    expect(getThemePreference()).toBe('light');

    const cleanup = initTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    expect(() => setThemePreference('dark')).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(getThemePreference()).toBe('dark');

    expect(() => setThemePreference('system')).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    mock.setDark(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    cleanup();
  });

  it('rơi về light khi localStorage chứa giá trị lạ hoặc không hợp lệ', () => {
    const mock = createMatchMediaMock(true);
    window.matchMedia = mock.matchMedia;

    for (const invalid of ['sepia', '', 'DARK', '123', 'auto']) {
      window.localStorage.setItem(THEME_STORAGE_KEY, invalid);
      expect(getThemePreference()).toBe('light');
      const cleanup = initTheme();
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      cleanup();
    }
  });
});
