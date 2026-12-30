import {
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { useLanguage } from '../../lib/i18n';
import { amountInWords } from './fund-format';
import './funds.css';

const DEFAULT_MAX_DIGITS = 12;

function groupDigitString(digits: string, separator: string): string {
  if (!digits) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

function countDigitsBefore(raw: string, caret: number): number {
  let count = 0;
  const end = Math.min(Math.max(0, caret), raw.length);
  for (let i = 0; i < end; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 48 && code <= 57) count += 1;
  }
  return count;
}

function caretIndexForDigitCount(formatted: string, digitCount: number): number {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    const code = formatted.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      seen += 1;
      if (seen === digitCount) return i + 1;
    }
  }
  return formatted.length;
}

export interface MoneyInputPreset {
  label: string;
  value: string;
}

export interface MoneyInputProps {
  id?: string;
  value: string;
  onChange: (digits: string) => void;
  onBlur?: () => void;
  hasError?: boolean;
  disabled?: boolean;
  placeholder?: string;
  'aria-describedby'?: string;
  'aria-label'?: string;
  showWords?: boolean;
  presets?: MoneyInputPreset[];
  presetsLabel?: string;
  maxDigits?: number;
}

export function MoneyInput({
  id,
  value,
  onChange,
  onBlur,
  hasError,
  disabled,
  placeholder,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
  showWords = true,
  presets,
  presetsLabel,
  maxDigits = DEFAULT_MAX_DIGITS,
}: MoneyInputProps) {
  const language = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingCaretDigitsRef = useRef<number | null>(null);

  const separator = language === 'en' ? ',' : '.';
  const unit = language === 'en' ? 'VND' : 'đ';

  const cleanDigits = value.replace(/\D/g, '').slice(0, maxDigits);
  const formatted = groupDigitString(cleanDigits, separator);

  useLayoutEffect(() => {
    const targetDigits = pendingCaretDigitsRef.current;
    if (targetDigits === null) return;
    pendingCaretDigitsRef.current = null;
    const el = inputRef.current;
    if (!el || document.activeElement !== el) return;
    const pos = caretIndexForDigitCount(formatted, targetDigits);
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      /* ignore selection errors on unsupported environments */
    }
  }, [formatted]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const selStart = event.target.selectionStart ?? raw.length;
    const digitsBefore = countDigitsBefore(raw, selStart);
    const extracted = raw.replace(/\D/g, '').slice(0, maxDigits);
    const normalized = extracted.replace(/^0+(?=\d)/, '');
    const strippedZeros = extracted.length - normalized.length;
    const nextCaretDigits = Math.max(
      0,
      Math.min(digitsBefore - strippedZeros, normalized.length),
    );
    pendingCaretDigitsRef.current = nextCaretDigits;
    onChange(normalized);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Backspace' || disabled) return;
    const el = event.currentTarget;
    const selStart = el.selectionStart;
    const selEnd = el.selectionEnd;
    if (selStart === null || selEnd === null || selStart !== selEnd || selStart <= 0) return;

    if (formatted[selStart - 1] === separator) {
      event.preventDefault();
      const digitsBefore = countDigitsBefore(formatted, selStart);
      if (digitsBefore <= 0) return;
      const removeIndex = digitsBefore - 1;
      const nextRaw = cleanDigits.slice(0, removeIndex) + cleanDigits.slice(removeIndex + 1);
      const normalized = nextRaw.replace(/^0+(?=\d)/, '');
      const strippedZeros = nextRaw.length - normalized.length;
      pendingCaretDigitsRef.current = Math.max(
        0,
        Math.min(removeIndex - strippedZeros, normalized.length),
      );
      onChange(normalized);
    }
  }

  const parsedNumber = /^\d+$/.test(cleanDigits) ? Number(cleanDigits) : 0;
  const words =
    showWords && language === 'vi' && parsedNumber > 0 ? amountInWords(parsedNumber) : '';

  return (
    <>
      <div className="fd-money-input-wrap">
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className={`ui-input fd-money-input${language === 'en' ? ' fd-money-input--en' : ''}${hasError ? ' has-error' : ''}`}
          value={formatted}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={hasError ? true : undefined}
          aria-describedby={ariaDescribedBy}
          aria-label={ariaLabel}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={onBlur}
        />
        <span className="fd-money-unit" aria-hidden="true">
          {unit}
        </span>
      </div>

      {words && <span className="fd-money-words">{words}</span>}

      {presets && presets.length > 0 && (
        <div className="fd-preset-row" aria-label={presetsLabel}>
          {presets.map((preset) => (
            <button
              key={preset.value}
              type="button"
              disabled={disabled}
              className={`fd-preset-chip${cleanDigits === preset.value ? ' is-active' : ''}`}
              onClick={() => onChange(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
