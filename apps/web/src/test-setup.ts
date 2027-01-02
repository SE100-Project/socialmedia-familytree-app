import { loadEnglishDictionary } from './lib/i18n';

// Node 25+/26 có thuộc tính experimental `localStorage` trả về undefined khi không truyền --localstorage-file,
// làm che khuất Storage của happy-dom. Chỉ bù khi `localStorage.clear` không tồn tại (không ảnh hưởng Node 20/22).
class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(String(key)) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.store.set(String(key), String(value));
  }
}

if (typeof window !== 'undefined') {
  let hasWorkingLocalStorage = false;
  try {
    hasWorkingLocalStorage = typeof window.localStorage?.clear === 'function';
  } catch {
    hasWorkingLocalStorage = false;
  }
  if (!hasWorkingLocalStorage) {
    const fallback = new MemoryStorage();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: fallback,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: fallback,
    });
  }
}

// Nạp sẵn từ điển tiếng Anh trong môi trường Vitest để các test gọi translate('en', ...) đồng bộ hoạt động tức thì.
// File này chỉ chạy trong Vitest (test.setupFiles), không bao giờ được đóng gói vào bản build production.
await loadEnglishDictionary();
