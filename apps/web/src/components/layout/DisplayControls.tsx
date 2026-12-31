import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { setFontSize, useFontSize, type FontSize } from '../../lib/font-size';
import { setLanguage, useLanguage, useT, type Language } from '../../lib/i18n';
import {
  getThemePreference,
  setThemePreference,
  subscribeThemeChange,
  type ThemePreference,
} from '../../lib/theme';
import './display-controls.css';

export interface DisplayControlProps {
  inMenu?: boolean;
}

function handleSegmentedArrows<T>(
  e: KeyboardEvent<HTMLButtonElement>,
  index: number,
  values: readonly T[],
  onChange: (next: T) => void,
  refs: RefObject<Array<HTMLButtonElement | null>>,
  inMenu?: boolean,
) {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (index + delta + values.length) % values.length;
    onChange(values[nextIndex]);
    refs.current[nextIndex]?.focus();
    return;
  }
  if (!inMenu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (index + delta + values.length) % values.length;
    onChange(values[nextIndex]);
    refs.current[nextIndex]?.focus();
  }
}

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Sáng', Icon: Sun },
  { value: 'dark', label: 'Tối', Icon: Moon },
  { value: 'system', label: 'Theo máy', Icon: Monitor },
];

const THEME_VALUES: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function ThemeControl({ inMenu = false }: DisplayControlProps) {
  const t = useT();
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    return subscribeThemeChange((pref) => setThemePref(pref));
  }, []);

  function selectTheme(next: ThemePreference) {
    setThemePref(next);
    setThemePreference(next);
  }

  return (
    <div
      className={`dc-track dc-track--full${inMenu ? ' dc-track--in-menu' : ''}`}
      role={inMenu ? 'group' : 'radiogroup'}
      aria-label={t('Giao diện')}
    >
      {THEME_OPTIONS.map(({ value, label, Icon }, index) => {
        const active = themePref === value;
        return (
          <button
            key={value}
            ref={(el) => {
              btnRefs.current[index] = el;
            }}
            type="button"
            role={inMenu ? 'menuitemradio' : 'radio'}
            aria-checked={active}
            tabIndex={inMenu ? -1 : active ? 0 : -1}
            className={`dc-seg-btn${active ? ' is-active' : ''}`}
            onClick={() => selectTheme(value)}
            onKeyDown={(e) =>
              handleSegmentedArrows(e, index, THEME_VALUES, selectTheme, btnRefs, inMenu)
            }
          >
            <Icon size={18} aria-hidden="true" />
            <span>{t(label)}</span>
          </button>
        );
      })}
    </div>
  );
}

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: Language; label: string }> = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'English' },
];

const LANGUAGE_VALUES: readonly Language[] = ['vi', 'en'];

export function LanguageControl({ inMenu = false }: DisplayControlProps) {
  const t = useT();
  const language = useLanguage();
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div
      className={`dc-track${inMenu ? ' dc-track--in-menu' : ''}`}
      role={inMenu ? 'group' : 'radiogroup'}
      aria-label={t('Ngôn ngữ')}
    >
      {LANGUAGE_OPTIONS.map(({ value, label }, index) => {
        const active = language === value;
        return (
          <button
            key={value}
            ref={(el) => {
              btnRefs.current[index] = el;
            }}
            type="button"
            role={inMenu ? 'menuitemradio' : 'radio'}
            aria-checked={active}
            tabIndex={inMenu ? -1 : active ? 0 : -1}
            className={`dc-seg-btn${active ? ' is-active' : ''}`}
            onClick={() => setLanguage(value)}
            onKeyDown={(e) =>
              handleSegmentedArrows(e, index, LANGUAGE_VALUES, setLanguage, btnRefs, inMenu)
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

const FONT_SIZE_OPTIONS: ReadonlyArray<{ value: FontSize; label: string }> = [
  { value: 'normal', label: 'Vừa' },
  { value: 'large', label: 'Lớn' },
];

const FONT_SIZE_VALUES: readonly FontSize[] = ['normal', 'large'];

export function FontSizeControl({ inMenu = false }: DisplayControlProps) {
  const t = useT();
  const fontSize = useFontSize();
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div
      className="dc-size-pills"
      role={inMenu ? 'group' : 'radiogroup'}
      aria-label={t('Cỡ chữ')}
    >
      {FONT_SIZE_OPTIONS.map(({ value, label }, index) => {
        const active = fontSize === value;
        return (
          <button
            key={value}
            ref={(el) => {
              btnRefs.current[index] = el;
            }}
            type="button"
            role={inMenu ? 'menuitemradio' : 'radio'}
            aria-checked={active}
            tabIndex={inMenu ? -1 : active ? 0 : -1}
            className={`dc-size-pill${active ? ' is-active' : ''}`}
            onClick={() => setFontSize(value)}
            onKeyDown={(e) =>
              handleSegmentedArrows(e, index, FONT_SIZE_VALUES, setFontSize, btnRefs, inMenu)
            }
          >
            {t(label)}
          </button>
        );
      })}
    </div>
  );
}
