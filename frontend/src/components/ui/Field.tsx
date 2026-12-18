import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export const inputClasses =
  'block w-full min-h-12 rounded-xl border-2 border-line-strong bg-surface px-3.5 py-3 text-base text-ink placeholder:text-ink-muted transition-colors hover:border-ink-secondary focus:border-primary disabled:cursor-not-allowed disabled:border-line disabled:bg-canvas disabled:text-ink-muted aria-[invalid=true]:border-danger';

export const textareaClasses = cn(inputClasses, 'min-h-28 resize-y leading-relaxed');

export const selectClasses = cn(inputClasses, 'appearance-none pr-10');

type FieldProps = {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
  labelClassName?: string;
  hintId?: string;
  errorId?: string;
};

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
  labelClassName,
  hintId,
  errorId,
}: FieldProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label
        htmlFor={htmlFor}
        className={cn('block text-[15px] font-semibold leading-snug text-ink', labelClassName)}
      >
        {label}
      </label>
      {hint && (
        <p id={hintId} className="text-sm leading-snug text-ink-muted">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={errorId} className="text-sm font-medium leading-snug text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
