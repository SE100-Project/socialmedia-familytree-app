import { AlertCircle, CircleCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { HelpTip } from './HelpTip';

export type FormFieldProps = {
  label: string;
  htmlFor?: string;
  errorId?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  help?: { label: string; text: ReactNode };
  success?: ReactNode;
  children: ReactNode;
};

export function FormField({
  label,
  htmlFor,
  errorId,
  required,
  hint,
  error,
  help,
  success,
  children,
}: FormFieldProps) {
  const labelNode = (
    <label htmlFor={htmlFor} className="ui-field-label">
      {label}
      {required && (
        <span aria-hidden="true" className="ui-field-required">
          {' '}
          *
        </span>
      )}
    </label>
  );

  return (
    <div className="ui-field">
      {help ? (
        <div className="htip-label-row">
          {labelNode}
          <HelpTip label={help.label}>{help.text}</HelpTip>
        </div>
      ) : (
        labelNode
      )}
      {children}
      {error ? (
        <small id={errorId} role="alert" className="ui-field-error">
          <AlertCircle size={14} aria-hidden="true" className="ui-field-error-icon" />
          <span>{error}</span>
        </small>
      ) : success ? (
        <small className="htip-field-success">
          <CircleCheck size={14} aria-hidden="true" className="htip-field-success-icon" />
          <span>{success}</span>
        </small>
      ) : hint ? (
        <small className="ui-field-hint">{hint}</small>
      ) : null}
    </div>
  );
}
