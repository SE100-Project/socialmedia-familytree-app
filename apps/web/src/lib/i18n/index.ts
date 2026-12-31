import { useCallback, useSyncExternalStore } from 'react';
import { en } from './en';

export const LANGUAGE_STORAGE_KEY = 'gp_lang_pref';

export type Language = 'vi' | 'en';

const VI_OVERRIDES: Record<string, string> = {
  'Thành viên dòng họ': 'Thành viên',
};

let memoryLanguage: Language | null = null;
let storageWriteFailed = false;
const listeners = new Set<() => void>();

function parseLanguage(value: string | null | undefined): Language {
  return value === 'en' ? 'en' : 'vi';
}

function applyDocumentLanguage(lang: Language): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

export function translate(
  lang: Language,
  text: string,
  params?: Record<string, string | number>,
): string {
  let result = lang === 'en' ? (en[text] ?? text) : (VI_OVERRIDES[text] ?? text);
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
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initLanguage(): void {
  applyDocumentLanguage(getLanguage());
}

export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, () => 'vi');
}

export function useT(): (text: string, params?: Record<string, string | number>) => string {
  const lang = useLanguage();
  return useCallback(
    (text: string, params?: Record<string, string | number>) => translate(lang, text, params),
    [lang],
  );
}
