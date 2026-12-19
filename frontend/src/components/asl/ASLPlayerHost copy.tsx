import { useEffect, useId, useRef, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { VideoIcon, XIcon } from '../ui/icons';
import { ASLBadge, ASL_FRAME_CLASS, ASLPlayer } from './ASLPlayer';
import { useASL, useASLSurface } from './ASLProvider';

type PlayerHostVariant = 'panel' | 'overlay' | 'slot';

/** Shared player surface rendered by exactly one workspace for the active item. */
export function ASLPlayerContent({ variant = 'panel' }: { variant?: PlayerHostVariant }) {
  const { active, closePlayback, retryPlayback } = useASL();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (variant === 'slot') headingRef.current?.focus({ preventScroll: true });
    // Move focus into the inline review slot only when its playback mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant]);

  if (!active) return null;

  const { selection, status, error, source } = active;
  const title = source?.title ?? selection.title;
  const badge = source?.badge ?? selection.badge;
  const badgeTone = source?.badgeTone ?? selection.badgeTone;
  const label = source?.label ?? selection.label;
  const caption = source?.caption ?? selection.caption;

  return (
    <div className="flex w-full min-w-0 flex-col gap-2.5">
      <div className="flex min-h-11 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-1.5">
          <h2
            ref={headingRef}
            id={headingId}
            tabIndex={variant === 'slot' ? -1 : undefined}
            className="text-sm font-bold leading-snug text-ink focus:outline-none"
          >
            {title}
          </h2>
          {badge && <ASLBadge label={badge} tone={badgeTone} />}
        </div>
        <button
          type="button"
          onClick={closePlayback}
          aria-label={`Hide ASL video: ${caption}`}
          className={cn(
            'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-sage-soft',
            variant === 'slot' && '-mr-1',
          )}
        >
          <XIcon className="h-5 w-5" />
        </button>
      </div>

      {status === 'loading' && (
        <div
          role="status"
          className={cn(
            ASL_FRAME_CLASS,
            'flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center text-ink-secondary',
          )}
        >
          <Spinner className="h-5 w-5 text-primary" />
          <span className="text-xs font-medium leading-snug">Preparing ASL video…</span>
        </div>
      )}

      {status === 'error' && (
        <div
          className={cn(
            ASL_FRAME_CLASS,
            'flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center',
          )}
        >
          <p className="text-xs leading-snug text-ink-secondary">
            {error || 'The ASL video isn’t available right now.'} The written text is still shown.
          </p>
          <Button variant="secondary" size="sm" onClick={retryPlayback}>
            Try again
          </Button>
        </div>
      )}

      {status === 'ready' && source?.url && (
        <ASLPlayer
          key={`${selection.id}:${source.url}`}
          src={source.url}
          label={label}
          caption={caption}
          patientToken={source.patientToken}
          refreshKey={source.refreshKey}
          autoPlay={selection.autoPlay}
          fallbackMessage="The ASL video isn’t available right now. The written text is still shown."
        />
      )}

      {status === 'ready' && !source?.url && (
        <div
          className={cn(
            ASL_FRAME_CLASS,
            'flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center',
          )}
        >
          <p className="text-xs leading-snug text-ink-secondary">
            The ASL video isn’t available right now. The written text is still shown.
          </p>
          <Button variant="secondary" size="sm" onClick={retryPlayback}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

function ASLPlayerEmpty() {
  const { catalog, catalogLoading } = useASL();
  const hasAvailable = !!catalog?.entries.some((entry) => entry.available);
  const message = catalogLoading
    ? 'Checking available ASL videos…'
    : hasAvailable
      ? 'Choose “Play in ASL” next to a message to watch it here.'
      : 'ASL videos aren’t available right now. The written text is still shown.';

  return (
    <div className="flex w-full min-w-0 flex-col gap-2.5">
      <div className="flex min-h-11 items-center gap-2">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-white"
          aria-hidden="true"
        >
          <VideoIcon className="h-4 w-4" />
        </span>
        <h2 className="text-sm font-bold leading-snug text-ink">ASL player</h2>
      </div>
      <div
        className={cn(
          ASL_FRAME_CLASS,
          'flex flex-col items-center justify-center border-dashed border-line-strong/50 bg-canvas p-3 text-center',
        )}
      >
        <VideoIcon className="h-7 w-7 text-ink-muted" aria-hidden="true" />
        <p className="mt-2 text-xs font-semibold leading-snug text-ink-secondary">{message}</p>
      </div>
    </div>
  );
}

export function ASLSidePanel({
  surface,
  variant = 'page',
}: {
  surface?: string;
  variant?: 'page' | 'sheet';
}) {
  const { active } = useASL();
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  const hasActive = active?.selection.surface === targetSurface;

  return (
    <aside
      id={`asl-player-${targetSurface}`}
      aria-label="ASL player"
      className={cn(
        'flex shrink-0 flex-col border-l border-line bg-surface',
        variant === 'sheet' ? 'w-64 xl:w-[19rem]' : 'w-64 lg:w-72 xl:w-[21rem]',
      )}
    >
      <div
        className={cn(
          'flex min-h-0 flex-col overflow-y-auto p-4',
          variant === 'page'
            ? 'sticky top-0 max-h-[calc(100dvh-var(--patient-header-h,4.5rem)-var(--interpreter-bar-h,0px))]'
            : 'h-full',
        )}
      >
        {hasActive ? <ASLPlayerContent variant="panel" /> : <ASLPlayerEmpty />}
      </div>
    </aside>
  );
}

export function ASLPlayerOverlay({
  surface,
  variant = 'page',
}: {
  surface?: string;
  variant?: 'page' | 'sheet' | 'dialog';
}) {
  const { active, closePlayback } = useASL();
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  const hasActive = active?.selection.surface === targetSurface;

  useEffect(() => {
    if (!hasActive) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closePlayback();
    };
    // Capture so Escape dismisses the overlay without also cancelling the
    // enclosing native <dialog> when playback is open inside a modal.
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [hasActive, closePlayback]);

  if (!hasActive) return null;

  return (
    <div
      id={`asl-player-${targetSurface}`}
      role="region"
      aria-label="ASL player"
      style={
        variant === 'page'
          ? {
              width: 'min(21rem, calc(100vw - 1.5rem))',
              top: 'calc(var(--patient-header-h, 4.5rem) + 0.75rem)',
              maxHeight:
                'calc(100dvh - var(--patient-header-h, 4.5rem) - var(--interpreter-bar-h, 0px) - 1.5rem)',
            }
          : variant === 'sheet'
            ? {
                width: 'min(21rem, calc(100% - 1.5rem))',
                maxHeight: 'calc(100% - 1.5rem)',
              }
            : { maxHeight: 'calc(100% - 1.5rem)' }
      }
      className={cn(
        'pointer-events-auto z-50 rounded-2xl border border-line bg-surface p-3 shadow-xl motion-safe:animate-fade-in',
        variant === 'page' && 'fixed right-3 overflow-y-auto sm:right-4',
        variant === 'sheet' && 'absolute right-3 top-3 z-30 overflow-y-auto',
        variant === 'dialog' && 'absolute inset-x-3 top-3 z-30 overflow-y-auto',
      )}
    >
      <ASLPlayerContent variant="overlay" />
    </div>
  );
}

/** Renders the active player inline inside the current workspace (review slot). */
export function ASLInlinePlayer({
  children,
  surface,
}: {
  children: ReactNode;
  surface?: string;
}) {
  const { active } = useASL();
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  const hosting = active?.selection.surface === targetSurface;

  // Keep the parked trigger mounted while the slot hosts playback so its
  // dynamic source and object URL are not torn down by an effect cleanup.
  return (
    <>
      <div
        hidden={hosting}
        aria-hidden={hosting || undefined}
        className={hosting ? 'hidden' : 'contents'}
      >
        {children}
      </div>
      {hosting && <ASLPlayerContent variant="slot" />}
    </>
  );
}

/**
 * Context-aware ASL workspace. On desktop and landscape tablets in ASL-first
 * and bilingual modes it reserves a stable right-hand panel; on smaller screens
 * and in English-first mode it uses a dismissible overlay. Screens that host
 * the player inline (review) suppress the reserved panel and only use the
 * overlay for secondary ASL controls.
 */
export function ASLWorkspace({
  children,
  surface,
  mode = 'auto',
  variant = 'page',
  forceOverlay = false,
  className,
}: {
  children: ReactNode;
  surface?: string;
  mode?: 'auto' | 'review';
  variant?: 'page' | 'sheet' | 'dialog';
  forceOverlay?: boolean;
  className?: string;
}) {
  const { widePanel } = useASL();
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  const reservePanel = !forceOverlay && widePanel && mode !== 'review' && variant !== 'dialog';

  // Keep the children wrapper structurally identical whether the workspace
  // reserves a side panel or renders an overlay. Switching modes or
  // preferences must not remount the active patient flow and lose its state.
  return (
    <div className={cn('relative flex min-h-0 flex-1', className)}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      {reservePanel ? (
        <ASLSidePanel surface={targetSurface} variant={variant === 'sheet' ? 'sheet' : 'page'} />
      ) : (
        <ASLPlayerOverlay surface={targetSurface} variant={variant} />
      )}
    </div>
  );
}
