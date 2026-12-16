import { Eye, EyeOff, Trees } from 'lucide-react';
import { forwardRef, useState } from 'react';
import { Input, type InputProps } from '../ui';

export function AuthBrandHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="auth-brand-header">
      <span className="app-brand-crest" aria-hidden="true">
        <Trees size={20} strokeWidth={2.2} />
      </span>
      <div style={{ minWidth: 0 }}>
        <h1 className="auth-title">{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
    </div>
  );
}

export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(
  function PasswordInput(props, ref) {
    const [visible, setVisible] = useState(false);

    return (
      <div className="password-field">
        <Input
          ref={ref}
          {...props}
          type={visible ? 'text' : 'password'}
          style={{ paddingRight: 68, ...props.style }}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          <span>{visible ? 'Ẩn' : 'Hiện'}</span>
        </button>
      </div>
    );
  },
);
