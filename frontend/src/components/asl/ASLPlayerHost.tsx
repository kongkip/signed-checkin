import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getASLPlacement } from './aslPlacement';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { XIcon } from '../ui/icons';
import { ASLBadge, ASL_FRAME_CLASS, ASLPlayer } from './ASLPlayer';
import { useASL } from './ASLProvider';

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


/** One non-modal, portalled player for every screen, including native dialogs. */
export function ASLFloatingPlayerHost() {
  const { active, closePlayback } = useASL();
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' });
  const selectionId = active?.selection.id;
  const anchor = active?.selection.anchor;
  // Native dialogs are in the browser top layer; a portal to body alone would
  // be behind them. A portal into the owning modal stays within its focus scope.
  const modal = anchor?.closest<HTMLElement>('dialog[open], [role="dialog"][aria-modal="true"]');
  const target = modal ?? (typeof document !== 'undefined' ? document.body : null);

  useLayoutEffect(() => {
    if (!selectionId || !target) return;
    const panel = panelRef.current;
    if (!panel) return;
    // Manual popover escapes ancestor clipping and stacking contexts, while
    // remaining non-modal. The fixed portal is the fallback for older browsers.
    panel.setAttribute('popover', 'manual');
    try {
      if (typeof panel.showPopover === 'function') panel.showPopover();
      else panel.removeAttribute('popover');
    } catch {
      panel.removeAttribute('popover');
    }

    let frame = 0;
    const update = () => {
      if (anchor && (!anchor.isConnected || anchor.getClientRects().length === 0)) {
        closePlayback();
        return;
      }
      const viewport = window.visualViewport;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const offsetLeft = viewport?.offsetLeft ?? 0;
      const offsetTop = viewport?.offsetTop ?? 0;
      const rootStyle = getComputedStyle(document.documentElement);
      const footerHeight = modal ? 0 : Number.parseFloat(rootStyle.getPropertyValue('--interpreter-bar-h')) || 0;
      const headerHeight = modal ? 0 : Number.parseFloat(rootStyle.getPropertyValue('--patient-header-h')) || 0;
      const result = getASLPlacement({
        viewportWidth, viewportHeight, offsetLeft, offsetTop,
        headerHeight, footerHeight,
        anchor: anchor?.getBoundingClientRect(),
        panelHeight: panel.getBoundingClientRect().height || 320,
      });
      setPosition({ ...result, visibility: 'visible' });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(panel);
    if (anchor) observer?.observe(anchor);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      try {
        if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) panel.hidePopover();
      } catch { /* Older browsers use the fixed-position fallback. */ }
    };
  }, [selectionId, anchor, target, modal, closePlayback]);

  useEffect(() => {
    if (!selectionId) return;
    panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let the browser exit native video fullscreen first.
      if (document.fullscreenElement) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closePlayback();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectionId, closePlayback]);

  if (!active || !target) return null;
  return createPortal(
    <div
      ref={panelRef}
      id="asl-floating-player"
      role="dialog"
      aria-label="ASL playback"
      aria-modal={false}
      style={{ position: 'fixed', inset: 'auto', margin: 0, boxSizing: 'border-box', ...position }}
      className="z-[100] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-3 shadow-xl text-ink"
    >
      <ASLPlayerContent variant="overlay" />
    </div>,
    target,
  );
}

/** Legacy compatibility: ASLProvider now owns the single floating player. */
export function ASLSidePanel(_props: { surface?: string; variant?: 'page' | 'sheet' } = {}) {
  return null;
}

export function ASLPlayerOverlay(_props: { surface?: string; variant?: 'page' | 'sheet' | 'dialog' } = {}) {
  return null;
}

/** Keep review controls mounted without replacing them with an expanding player. */
export function ASLInlinePlayer({ children }: { children: ReactNode; surface?: string }) {
  return <>{children}</>;
}

/** Preserve the existing workspace dimensions without allocating a sidebar. */
export function ASLWorkspace({
  children,
  className,
}: {
  children: ReactNode;
  surface?: string;
  mode?: 'auto' | 'review';
  variant?: 'page' | 'sheet' | 'dialog';
  forceOverlay?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('relative flex min-h-0 min-w-0 flex-1', className)}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
