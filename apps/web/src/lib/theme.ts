export const THEME_STORAGE_KEY = 'gp_theme_pref';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

type ThemeListener = (preference: ThemePreference, resolved: ResolvedTheme) => void;

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

let fallbackPreference: ThemePreference = 'light';
const listeners = new Set<ThemeListener>();

export function parseThemePreference(value: string | null | undefined): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value;
  }
  return 'light';
}

export function getThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    const parsed = parseThemePreference(raw);
    fallbackPreference = parsed;
    return parsed;
  } catch {
    return fallbackPreference;
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? getSystemTheme() : preference;
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolved);
  }
  return resolved;
}

function notifyListeners(preference: ThemePreference, resolved: ResolvedTheme): void {
  for (const listener of listeners) {
    listener(preference, resolved);
  }
}

export function setThemePreference(next: ThemePreference): ResolvedTheme {
  const normalized = parseThemePreference(next);
  fallbackPreference = normalized;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn localStorage; vẫn áp dụng cho phiên hiện tại.
  }
  const resolved = applyTheme(normalized);
  notifyListeners(normalized, resolved);
  return resolved;
}

export function subscribeThemeChange(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initTheme(): () => void {
  const initialPref = getThemePreference();
  applyTheme(initialPref);

  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }

  let mediaQuery: MediaQueryList | null = null;
  try {
    mediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
  } catch {
    return () => {};
  }
  if (!mediaQuery) return () => {};

  const handleSystemChange = () => {
    const current = getThemePreference();
    if (current === 'system') {
      const resolved = applyTheme('system');
      notifyListeners('system', resolved);
    }
  };

  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', handleSystemChange);
    return () => {
      mediaQuery?.removeEventListener('change', handleSystemChange);
    };
  }

  if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(handleSystemChange);
    return () => {
      mediaQuery?.removeListener(handleSystemChange);
    };
  }

  return () => {};
}
