import { useCallback, useSyncExternalStore } from 'react';

export const LANGUAGE_STORAGE_KEY = 'gp_lang_pref';

export type Language = 'vi' | 'en';

const VI_OVERRIDES: Record<string, string> = {
  'Thành viên dòng họ': 'Thành viên',
};

let memoryLanguage: Language | null = null;
let storageWriteFailed = false;
let enDictionary: Record<string, string> | null = null;
let enLoadPromise: Promise<void> | null = null;
let dictRevision = 0;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function parseLanguage(value: string | null | undefined): Language {
  return value === 'en' ? 'en' : 'vi';
}

function applyDocumentLanguage(lang: Language): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

/**
 * Tải lười từ điển tiếng Anh (chunk riêng) khi người dùng chọn ngôn ngữ `en`.
 * Sau khi tải xong, tăng `dictRevision` và báo cho mọi component dùng `useT` tự vẽ lại.
 */
export function loadEnglishDictionary(): Promise<void> {
  if (enDictionary) return Promise.resolve();
  if (!enLoadPromise) {
    enLoadPromise = import('./en')
      .then((mod) => {
        enDictionary = mod.en;
        dictRevision += 1;
        notifyListeners();
      })
      .catch(() => {
        // Cho phép thử lại lần sau nếu mất mạng thoáng qua lúc tải chunk ngôn ngữ
        enLoadPromise = null;
      });
  }
  return enLoadPromise;
}

/** Chỉ dùng cho unit test kiểm tra luồng lazy-load từ điển tiếng Anh. */
export function __resetEnglishDictionaryForTest(): void {
  enDictionary = null;
  enLoadPromise = null;
  dictRevision += 1;
}

export function translate(
  lang: Language,
  text: string,
  params?: Record<string, string | number>,
): string {
  let result = lang === 'en' ? (enDictionary?.[text] ?? text) : (VI_OVERRIDES[text] ?? text);
  if (params) {
    // Số ít, số nhiều trong câu tiếng Anh: "{count} {count:post|posts}".
    result = result.replace(
      /\{(\w+):([^{}|]*)\|([^{}|]*)\}/g,
      (_match, key: string, one: string, many: string) => (Number(params[key]) === 1 ? one : many),
    );
    result = result.replace(/\{(\w+)\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
    );
  }
  return result;
}

export function getLanguage(): Language {
  if (storageWriteFailed && memoryLanguage !== null) {
    return memoryLanguage;
  }
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    const parsed = parseLanguage(raw);
    memoryLanguage = parsed;
    return parsed;
  } catch {
    return memoryLanguage ?? 'vi';
  }
}

export function setLanguage(next: Language): void {
  const normalized = parseLanguage(next);
  memoryLanguage = normalized;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    storageWriteFailed = false;
  } catch {
    storageWriteFailed = true;
  }
  applyDocumentLanguage(normalized);
  if (normalized === 'en' && !enDictionary) {
    void loadEnglishDictionary();
  }
  notifyListeners();
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initLanguage(): void {
  const lang = getLanguage();
  applyDocumentLanguage(lang);
  if (lang === 'en' && !enDictionary) {
    void loadEnglishDictionary();
  }
}

function getTranslationSnapshot(): string {
  return `${getLanguage()}:${dictRevision}`;
}

export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, () => 'vi');
}

export function useT(): (text: string, params?: Record<string, string | number>) => string {
  const snapshot = useSyncExternalStore(subscribeLanguage, getTranslationSnapshot, () => 'vi:0');
  const lang: Language = snapshot.startsWith('en:') ? 'en' : 'vi';
  return useCallback(
    (text: string, params?: Record<string, string | number>) => translate(lang, text, params),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot],
  );
}
