import { useSyncExternalStore } from 'react';

export const FONT_SIZE_STORAGE_KEY = 'gp_font_size';

export type FontSize = 'normal' | 'large';

let memoryFontSize: FontSize | null = null;
let storageWriteFailed = false;
const listeners = new Set<() => void>();

function parseFontSize(value: string | null | undefined): FontSize {
  return value === 'large' ? 'large' : 'normal';
}

function applyDocumentFontSize(size: FontSize): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('font-size-large', size === 'large');
  }
}

export function getFontSize(): FontSize {
  if (storageWriteFailed && memoryFontSize !== null) {
    return memoryFontSize;
  }
  try {
    const raw = window.localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    const parsed = parseFontSize(raw);
    memoryFontSize = parsed;
    return parsed;
  } catch {
    return memoryFontSize ?? 'normal';
  }
}

export function setFontSize(next: FontSize): void {
  const normalized = parseFontSize(next);
  memoryFontSize = normalized;
  try {
    window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, normalized);
    storageWriteFailed = false;
  } catch {
    storageWriteFailed = true;
  }
  applyDocumentFontSize(normalized);
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeFontSize(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initFontSize(): void {
  applyDocumentFontSize(getFontSize());
}

export function useFontSize(): FontSize {
  return useSyncExternalStore(subscribeFontSize, getFontSize, () => 'normal');
}
