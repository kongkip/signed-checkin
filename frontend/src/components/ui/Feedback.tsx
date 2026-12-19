import type { ReactNode, RefObject } from 'react';
import { cn } from '../../lib/cn';
import type { Announcement } from '../../hooks/useAnnouncer';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  CircleIcon,
  InfoIcon,
  CheckCircleIcon,
} from './icons';

/* ---------------------------------- Alert --------------------------------- */

export type AlertTone = 'info' | 'warning' | 'error' | 'success';

const ALERT_TONES: Record<
  AlertTone,
  { wrap: string; icon: ReactNode }
> = {
  info: {
    wrap: 'border-primary/25 bg-primary-soft text-ink',
    icon: <InfoIcon className="h-5 w-5 text-primary" />,
  },
  warning: {
    wrap: 'border-amber/40 bg-amber-soft text-ink',
    icon: <AlertTriangleIcon className="h-5 w-5 text-amber" />,
  },
  error: {
    wrap: 'border-danger/40 bg-danger-soft text-ink',
    icon: <AlertTriangleIcon className="h-5 w-5 text-danger" />,
  },
  success: {
    wrap: 'border-success/30 bg-success-soft text-ink',
    icon: <CheckCircleIcon className="h-5 w-5 text-success" />,
  },
};

type AlertProps = {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  /** 'alert' is assertive; 'status' is polite. Omit for static text. */
  live?: 'alert' | 'status';
  action?: ReactNode;
  className?: string;
  iconOverride?: ReactNode;
};

export function Alert({
  tone = 'info',
  title,
  children,
  live,
  action,
  className,
  iconOverride,
}: AlertProps) {
  const config = ALERT_TONES[tone];
  return (
    <div
      role={live}
      className={cn('flex items-start gap-3 rounded-xl border px-4 py-3.5', config.wrap, className)}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {iconOverride ?? config.icon}
      </span>
      <div className="min-w-0 flex-1 space-y-1 text-[15px] leading-relaxed">
        {title && <div className="font-semibold text-ink">{title}</div>}
        {children && <div className="text-ink-secondary">{children}</div>}
        {action && <div className="pt-2">{action}</div>}
      </div>
    </div>
  );
}

/* ------------------------------- StatusChip ------------------------------- */

export type ChipTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const CHIP_TONES: Record<ChipTone, string> = {
  neutral: 'border-line bg-sage-soft text-ink-secondary',
  info: 'border-primary/25 bg-primary-soft text-primary',
  success: 'border-success/30 bg-success-soft text-success-ink',
  warning: 'border-amber/40 bg-amber-soft text-amber-ink',
  danger: 'border-danger/30 bg-danger-soft text-danger-ink',
};

export function StatusChip({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: ChipTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] font-semibold leading-none',
        CHIP_TONES[tone],
        className,
      )}
    >
      {icon && (
        <span className="shrink-0" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}

/* ------------------------------ Loading states ----------------------------- */

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent',
        className,
      )}
      aria-hidden="true"
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-lg bg-sage', className)} />;
}

/* ------------------------------ Empty / Error ------------------------------ */

export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong/60 bg-surface px-6 py-10 text-center',
        className,
      )}
    >
      {icon && (
        <span className="mb-3 text-ink-muted" aria-hidden="true">
          {icon}
        </span>
      )}
      <p className="text-lg font-semibold text-ink">{title}</p>
      {children && <div className="mt-1.5 max-w-md text-[15px] leading-relaxed text-ink-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  children,
  action,
  className,
  titleRef,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  titleRef?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-xl flex-col items-center rounded-2xl border border-danger/30 bg-surface px-6 py-10 text-center',
        className,
      )}
    >
      <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-danger-soft text-danger" aria-hidden="true">
        <AlertTriangleIcon className="h-7 w-7" />
      </span>
      <h2
        ref={titleRef}
        tabIndex={-1}
        className="text-2xl font-bold leading-tight text-ink focus:outline-none"
      >
        {title}
      </h2>
      {children && <div className="mt-2 max-w-md text-base leading-relaxed text-ink-secondary">{children}</div>}
      {action && <div className="mt-6 flex w-full flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">{action}</div>}
    </div>
  );
}

/* -------------------------------- Disclosure ------------------------------- */

export function Disclosure({
  summary,
  children,
  className,
  defaultOpen = false,
  summaryClassName,
}: {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  summaryClassName?: string;
}) {
  return (
    <details
      open={defaultOpen}
      className={cn('group rounded-xl border border-line bg-surface', className)}
    >
      <summary
        className={cn(
          'flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-[15px] font-semibold text-ink hover:bg-sage-soft [&::-webkit-details-marker]:hidden',
          summaryClassName,
        )}
      >
        <span className="min-w-0">{summary}</span>
        <ChevronDownIcon className="h-5 w-5 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180" />
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}

/* --------------------------------- Stepper -------------------------------- */

export function Stepper({
  steps,
  current,
  label = 'Progress',
}: {
  steps: string[];
  current: number;
  label?: string;
}) {
  return (
    <ol aria-label={label} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm font-semibold">
      {steps.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'upcoming';
        return (
          <li key={step} className="flex items-center gap-2">
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold',
                state === 'done' && 'border-primary bg-primary text-white',
                state === 'current' && 'border-primary bg-surface text-primary',
                state === 'upcoming' && 'border-line-strong/60 bg-surface text-ink-muted',
              )}
              aria-hidden="true"
            >
              {state === 'done' ? '✓' : index + 1}
            </span>
            <span
              aria-current={state === 'current' ? 'step' : undefined}
              className={cn(
                state === 'current' && 'text-ink',
                state === 'done' && 'text-ink-secondary',
                state === 'upcoming' && 'text-ink-muted',
              )}
            >
              {step}
              {state === 'done' && <span className="sr-only"> (done)</span>}
            </span>
            {index < steps.length - 1 && (
              <span className="mx-1 hidden h-px w-6 bg-line-strong/50 sm:inline-block" aria-hidden="true" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------- Announcer ------------------------------- */

export function Announcer({ announcement }: { announcement: Announcement }) {
  return (
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {announcement.text ? <span key={announcement.nonce}>{announcement.text}</span> : null}
    </p>
  );
}

/* ---------------------------- Pending-state glyph ------------------------- */

export function PendingGlyph() {
  return (
    <span className="flex h-6 w-6 items-center justify-center text-ink-muted" aria-hidden="true">
      <CircleIcon className="h-5 w-5" />
    </span>
  );
}
