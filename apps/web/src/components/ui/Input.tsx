import { forwardRef, type InputHTMLAttributes } from 'react';

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  hasError?: boolean;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { hasError = false, className, ...props },
  ref,
) {
  const classes = ['ui-input', hasError ? 'ui-input--error' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return <input ref={ref} {...props} className={classes} />;
});
