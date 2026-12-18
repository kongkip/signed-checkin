import { useEffect, useRef } from 'react';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { HandIcon } from '../ui/icons';

/**
 * Always-available human escalation bar pinned to the bottom of the kiosk
 * during capture, processing, review and waiting. Never hidden or disabled
 * because recognition fails or a translation is unclear.
 */
export function InterpreterBar({
  label,
  busy,
  disabled,
  error,
  onAction,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  error?: string;
  onAction: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);

  // Publish the bar height so other fixed-height kiosk layouts can reserve
  // room for it (it grows when an inline error is shown or on narrow screens).
  useEffect(() => {
    const element = barRef.current;
    if (!element) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty(
        '--interpreter-bar-h',
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--interpreter-bar-h');
    };
  }, []);

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Human interpreter help"
      className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-amber bg-amber-soft/95 shadow-[0_-4px_20px_rgb(22_33_31/0.14)] backdrop-blur supports-[backdrop-filter]:bg-amber-soft/90"
    >
      <div className="mx-auto w-full max-w-6xl px-4 py-3.5 sm:px-6 lg:px-8">
        {error && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink"
          >
            {error}
          </p>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber text-white"
              aria-hidden="true"
            >
              <HandIcon className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[15px] font-bold leading-snug text-amber-ink">
                Need a person instead?
              </p>
              <p className="text-sm leading-snug text-amber-ink">
                You can ask for a human ASL interpreter at any time.
              </p>
            </div>
          </div>
          <Button
            variant="humanSolid"
            size="kiosk"
            onClick={onAction}
            disabled={busy || disabled}
            icon={busy ? <Spinner className="h-5 w-5" /> : <HandIcon className="h-5 w-5" />}
            className="shrink-0"
          >
            {busy ? 'Asking reception…' : label}
          </Button>
        </div>
      </div>
    </div>
  );
}
