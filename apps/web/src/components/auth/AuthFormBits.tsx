import { Eye, EyeOff } from 'lucide-react';
import {
  ClipboardEvent,
  forwardRef,
  KeyboardEvent,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useT } from '../../lib/i18n';
import { Input, type InputProps } from '../ui';
import './auth-form-bits.css';

export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(
  function PasswordInput(props, ref) {
    const t = useT();
    const [visible, setVisible] = useState(false);

    return (
      <div className="pw-field">
        <Input ref={ref} {...props} type={visible ? 'text' : 'password'} />
        <button
          type="button"
          className="pw-toggle"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={t(visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu')}
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
      </div>
    );
  },
);

export interface OtpCodeInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  hasError?: boolean;
  describedBy?: string;
  disabled?: boolean;
  length?: number;
}

export const OtpCodeInput = forwardRef<HTMLInputElement, OtpCodeInputProps>(
  function OtpCodeInput(
    { id, value, onChange, hasError = false, describedBy, disabled = false, length = 6 },
    ref,
  ) {
    const t = useT();
    const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

    useImperativeHandle(ref, () => inputRefs.current[0] as HTMLInputElement);

    const digits = Array.from({ length }, (_, idx) => value[idx] ?? '');

    function setDigitAt(index: number, raw: string) {
      const cleaned = raw.replace(/\D/g, '');
      if (!cleaned) {
        const next = digits.slice();
        next[index] = '';
        onChange(next.join(''));
        return;
      }

      // Hỗ trợ autofill hoặc gõ nhiều ký tự liên tiếp
      if (cleaned.length > 1) {
        const next = digits.slice();
        const start = cleaned.length >= length ? 0 : index;
        for (let offset = 0; offset < cleaned.length && start + offset < length; offset++) {
          next[start + offset] = cleaned[offset];
        }
        onChange(next.join('').slice(0, length));
        const focusIdx = Math.min(length - 1, start + cleaned.length - 1);
        inputRefs.current[focusIdx]?.focus();
        return;
      }

      const next = digits.slice();
      next[index] = cleaned;
      onChange(next.join(''));
      if (index < length - 1) {
        inputRefs.current[index + 1]?.focus();
      }
    }

    function onKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
      if (e.key === 'Backspace') {
        if (digits[index]) {
          e.preventDefault();
          setDigitAt(index, '');
        } else if (index > 0) {
          e.preventDefault();
          const next = digits.slice();
          next[index - 1] = '';
          onChange(next.join(''));
          inputRefs.current[index - 1]?.focus();
        }
      } else if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault();
        inputRefs.current[index - 1]?.focus();
      } else if (e.key === 'ArrowRight' && index < length - 1) {
        e.preventDefault();
        inputRefs.current[index + 1]?.focus();
      }
    }

    function onPaste(index: number, e: ClipboardEvent<HTMLInputElement>) {
      const pasted = e.clipboardData.getData('text').replace(/\D/g, '');
      if (!pasted) return;
      e.preventDefault();
      setDigitAt(index, pasted);
    }

    return (
      <div className="code-grid" role="group" aria-label={t('Mã xác minh 6 chữ số')}>
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={(el) => {
              inputRefs.current[index] = el;
            }}
            id={index === 0 ? id : undefined}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            maxLength={index === 0 ? length : 1}
            disabled={disabled}
            value={digit}
            aria-label={t('Chữ số thứ {index} trong {total} số', {
              index: index + 1,
              total: length,
            })}
            aria-invalid={hasError || undefined}
            aria-describedby={describedBy}
            className={`code-box${hasError ? ' is-error' : ''}${digit ? ' is-filled' : ''}`}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDigitAt(index, e.target.value)}
            onKeyDown={(e) => onKeyDown(index, e)}
            onPaste={(e) => onPaste(index, e)}
          />
        ))}
      </div>
    );
  },
);
