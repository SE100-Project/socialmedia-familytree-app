import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';

export type FormFieldProps = {
  label: string;
  htmlFor?: string;
  errorId?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
};

export function FormField({
  label,
  htmlFor,
  errorId,
  required,
  hint,
  error,
  children,
}: FormFieldProps) {
  return (
    <div className="ui-field">
      <label htmlFor={htmlFor} className="ui-field-label">
        {label}
        {required && (
          <span aria-hidden="true" className="ui-field-required">
            {' '}
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <small id={errorId} role="alert" className="ui-field-error">
          <AlertCircle size={14} aria-hidden="true" className="ui-field-error-icon" />
          <span>{error}</span>
        </small>
      ) : hint ? (
        <small className="ui-field-hint">{hint}</small>
      ) : null}
    </div>
  );
}
