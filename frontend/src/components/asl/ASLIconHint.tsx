import { ASLIcon } from './ASLIcon';
import { useASL } from './ASLProvider';

/**
 * One-time onboarding hint that introduces the two-hand icon as the playback
 * trigger and points to the player's close control for dismissal.
 */
export function ASLIconHint({ className }: { className?: string }) {
  const { showIconHint, dismissIconHint } = useASL();
  if (!showIconHint) return null;
  return (
    <div
      role="note"
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-primary-soft px-3 py-2 text-sm leading-snug text-ink-secondary ${className ?? ''}`}
    >
      <span
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface"
        aria-hidden="true"
      >
        <ASLIcon className="h-7 w-7" />
      </span>
      <p className="min-w-0 flex-1">
        The two-hand icon plays a short ASL video for that section. Use the close button in the
        player when you are finished.
      </p>
      <button
        type="button"
        onClick={dismissIconHint}
        aria-label="Dismiss ASL icon tip"
        className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-primary hover:bg-sage-soft"
      >
        Got it
      </button>
    </div>
  );
}
