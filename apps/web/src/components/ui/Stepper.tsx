import { Check } from 'lucide-react';
import './stepper.css';

export interface StepperProps {
  steps: string[];
  current: number;
  ariaLabel: string;
  className?: string;
}

export function Stepper({ steps, current, ariaLabel, className }: StepperProps) {
  const classes = ['stp-list', className ?? ''].filter(Boolean).join(' ');

  return (
    <ol className={classes} aria-label={ariaLabel}>
      {steps.map((label, index) => {
        const isDone = index < current;
        const isCurrent = index === current;
        const stateClass = isDone ? 'is-done' : isCurrent ? 'is-current' : '';

        return (
          <li
            key={index}
            className={['stp-step', stateClass].filter(Boolean).join(' ')}
            aria-current={isCurrent ? 'step' : undefined}
          >
            <span className="stp-item">
              <span className="stp-dot" aria-hidden="true">
                {isDone ? <Check size={16} strokeWidth={2.5} /> : index + 1}
              </span>
              <span className="stp-label">{label}</span>
            </span>
            {index < steps.length - 1 && <span className="stp-line" aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}
