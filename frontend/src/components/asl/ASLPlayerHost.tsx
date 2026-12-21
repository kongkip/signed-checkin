import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { XIcon } from '../ui/icons';
import { ASLBadge, ASL_MEDIA_CLASS, ASLPlayer } from './ASLPlayer';
import { getASLPlacement } from './aslPlacement';
import { useASL, useASLSurface } from './ASLProvider';

type PlayerHostVariant = 'panel' | 'overlay' | 'slot';

function PlayerPlaceholder({
  children,
  status,
}: {
  children: ReactNode;
  status?: boolean;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div
        role={status ? 'status' : undefined}
        className={cn(
          ASL_MEDIA_CLASS,
          'flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center text-ink-secondary',
        )}
      >
        {children}
      </div>
      <div
        className="asl-controls flex min-h-12 shrink-0 items-center gap-1 px-2 py-1"
        aria-hidden="true"
      >
        <span className="block h-11 shrink-0" />
      </div>
    </div>
  );
}

/** Shared player surface rendered by exactly one workspace for the active item. */
export function ASLPlayerContent({ variant = 'panel' }: { variant?: PlayerHostVariant }) {
  const { active, closePlayback, retryPlayback, playbackNonce } = useASL();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const activeKey = active ? `${active.selection.id}:${playbackNonce}` : '';
  const [partState, setPartState] = useState({ key: activeKey, index: 0 });
  // Derive zero synchronously when the selection or replay nonce changes so a
  // grouped section never briefly autoplays its old part before resetting.
  const partIndex = partState.key === activeKey ? partState.index : 0;

  useEffect(() => {
    if (partState.key !== activeKey) setPartState({ key: activeKey, index: 0 });
  }, [activeKey, partState.key]);

  useEffect(() => {
    if (variant === 'slot' || variant === 'overlay') {
      headingRef.current?.focus({ preventScroll: true });
    }
    // Move focus into an inline review slot or dismissible overlay only when
    // its playback mounts; the persistent side panel never steals focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant]);

  useEffect(() => {
    if (!active || variant === 'overlay') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let the browser exit native video fullscreen before closing playback.
      if (document.fullscreenElement) return;
      event.preventDefault();
      event.stopPropagation();
      closePlayback();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [active, variant, closePlayback]);

  if (!active) return null;

  const { selection, status, error, source } = active;
  const parts = selection.parts?.length
    ? selection.parts
    : source?.url
      ? [source]
      : [];
  const safeIndex = Math.min(partIndex, Math.max(parts.length - 1, 0));
  const part = parts[safeIndex] ?? source;
  const title = selection.title;
  const badge = part?.badge ?? source?.badge ?? selection.badge;
  const badgeTone = part?.badgeTone ?? source?.badgeTone ?? selection.badgeTone;
  const label = part?.label ?? source?.label ?? selection.label;
  const caption = part?.caption ?? source?.caption ?? selection.caption;
  const hasMultipleParts = parts.length > 1;

  function handleEnded() {
    if (safeIndex < parts.length - 1) {
      setPartState({ key: activeKey, index: safeIndex + 1 });
    }
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-2.5">
      <div className="flex min-h-11 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-1.5">
          <h2
            ref={headingRef}
            id={headingId}
            tabIndex={variant === 'panel' ? undefined : -1}
            className="text-sm font-bold leading-snug text-ink focus:outline-none"
          >
            {title}
          </h2>
          {badge && <ASLBadge label={badge} tone={badgeTone} />}
        </div>
        <button
          type="button"
          onClick={closePlayback}
          aria-label={`Close ASL video: ${caption}`}
          title="Close ASL video"
          className={cn(
            'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-sage-soft',
            variant === 'slot' && '-mr-1',
          )}
        >
          <XIcon className="h-5 w-5" />
        </button>
      </div>

      {status === 'loading' && (
        <PlayerPlaceholder status>
          <Spinner className="h-5 w-5 text-primary" />
          <span className="text-xs font-medium leading-snug">Preparing ASL video…</span>
        </PlayerPlaceholder>
      )}

      {status === 'error' && (
        <PlayerPlaceholder>
          <p className="text-xs leading-snug text-ink-secondary">
            {error || 'The ASL video isn’t available right now.'} The written text is still shown.
          </p>
          <Button variant="secondary" size="sm" onClick={retryPlayback}>
            Try again
          </Button>
        </PlayerPlaceholder>
      )}

      {status === 'ready' && part?.url && (
        <ASLPlayer
          key={`${selection.id}:${part.url}:${safeIndex}:${playbackNonce}`}
          src={part.url}
          label={label}
          caption={caption}
          patientToken={part.patientToken}
          refreshKey={part.refreshKey}
          autoPlay={safeIndex === 0 ? (selection.autoPlay ?? true) : true}
          partLabel={hasMultipleParts ? `Part ${safeIndex + 1} of ${parts.length}` : undefined}
          onEnded={handleEnded}
          fallbackMessage="The ASL video isn’t available right now. The written text is still shown."
        />
      )}

      {status === 'ready' && !part?.url && (
        <PlayerPlaceholder>
          <p className="text-xs leading-snug text-ink-secondary">
            The ASL video isn’t available right now. The written text is still shown.
          </p>
          <Button variant="secondary" size="sm" onClick={retryPlayback}>
            Try again
          </Button>
        </PlayerPlaceholder>
      )}
    </div>
  );
}

const DEFAULT_PAGE_OVERLAY_STYLE: CSSProperties = {
  width: 'min(21rem, calc(100vw - 1.5rem))',
  top: 'calc(var(--patient-header-h, 4.5rem) + 0.75rem)',
  maxHeight:
    'calc(100dvh - var(--patient-header-h, 4.5rem) - var(--interpreter-bar-h, 0px) - 1.5rem)',
};

/**
 * Positions the floating player near its trigger while keeping it inside the
 * available viewport or dialog/sheet bounds and clear of visible controls,
 * previews and the pinned interpreter bar.
 */
function usePageOverlayStyle(
  active: ReturnType<typeof useASL>['active'],
  hasActive: boolean,
  variant: 'page' | 'sheet' | 'dialog',
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>(DEFAULT_PAGE_OVERLAY_STYLE);

  useLayoutEffect(() => {
    if (!hasActive) return;
    let frame = 0;
    const update = () => {
      const panel = panelRef.current;
      if (!panel) return;
      const isPage = variant === 'page';
      const rootStyle = getComputedStyle(document.documentElement);
      const viewport = window.visualViewport;
      const parent = panel.offsetParent instanceof HTMLElement ? panel.offsetParent : null;
      const parentRect = parent?.getBoundingClientRect();
      const container = isPage
        ? {
            left: viewport?.offsetLeft ?? 0,
            top: viewport?.offsetTop ?? 0,
            width: viewport?.width ?? window.innerWidth,
            height: viewport?.height ?? window.innerHeight,
          }
        : parentRect
          ? {
              left: parentRect.left,
              top: parentRect.top,
              width: parentRect.width,
              height: parentRect.height,
            }
          : {
              left: 0,
              top: 0,
              width: window.innerWidth,
              height: window.innerHeight,
            };
      const headerHeight = isPage
        ? Number.parseFloat(rootStyle.getPropertyValue('--patient-header-h')) || 0
        : 0;
      const footerHeight = isPage
        ? Number.parseFloat(rootStyle.getPropertyValue('--interpreter-bar-h')) || 0
        : 0;
      const anchor = active?.selection.anchor;
      const scope = panel.closest('dialog') ?? document.querySelector('main') ?? document;
      // Keep the player clear of controls, media previews and the underlying
      // workspace. Primary actions and previews stay protected even when space
      // is constrained; secondary fields, links and triggers yield first.
      const elements = Array.from(
        scope.querySelectorAll<HTMLElement>(
          'button, input, textarea, select, a, [role="button"], video, [data-asl-avoid="true"]',
        ),
      ).filter((element) => {
        if (element === anchor) return false;
        if (element.closest('[aria-label="ASL player"]')) return false;
        if (element.hidden || element.getClientRects().length === 0) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const avoid = elements.map((element) => element.getBoundingClientRect());
      const primaryAvoid = elements
        .filter((element) =>
          element.matches(
            'button:not([data-asl-trigger]), [role="button"]:not([data-asl-trigger]), video, [data-asl-avoid="true"]',
          ),
        )
        .map((element) => element.getBoundingClientRect());
      const panelRect = panel.getBoundingClientRect();
      const frameRect = panel.querySelector('.aspect-video')?.getBoundingClientRect();
      const result = getASLPlacement({
        viewportWidth: container.width,
        viewportHeight: container.height,
        offsetLeft: container.left,
        offsetTop: container.top,
        headerHeight,
        footerHeight,
        anchor: anchor?.isConnected ? anchor.getBoundingClientRect() : undefined,
        avoid,
        primaryAvoid,
        panelHeight: panelRect.height || 320,
        metrics:
          frameRect && frameRect.width > 0
            ? {
                width: panelRect.width,
                height: panelRect.height,
                frameWidth: frameRect.width,
                frameHeight: frameRect.height,
              }
            : undefined,
      });
      const left = Math.round(
        isPage ? result.left : result.left - container.left,
      );
      const top = Math.round(
        isPage ? result.top : result.top - container.top,
      );
      const width = Math.round(result.width);
      const maxHeight = Math.round(result.maxHeight);

      setStyle((previous) => {
        if (
          previous.width === width &&
          previous.maxHeight === maxHeight &&
          previous.left === left &&
          previous.top === top
        ) {
          return previous;
        }

        return {
          width,
          maxHeight,
          left,
          top,
          right: 'auto',
          bottom: 'auto',
        };
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    schedule();
    const observer =
      typeof ResizeObserver !== 'undefined' && panelRef.current
        ? new ResizeObserver(schedule)
        : null;
    if (panelRef.current) observer?.observe(panelRef.current);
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
    };
  }, [active, hasActive, variant]);

  return { panelRef, style };
}

export function ASLPlayerOverlay({
  surface,
  variant = 'page',
  centered = false,
}: {
  surface?: string;
  variant?: 'page' | 'sheet' | 'dialog';
  centered?: boolean;
}) {
  const { active, closePlayback } = useASL();
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  const hasActive = active?.selection.surface === targetSurface;
  const { panelRef, style: pageStyle } = usePageOverlayStyle(active, hasActive && !centered, variant);

  useEffect(() => {
    if (!hasActive) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let the browser exit native video fullscreen before closing playback.
      if (document.fullscreenElement) return;
      event.preventDefault();
      event.stopPropagation();
      closePlayback();
    };
    const handleOutsideClick = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (panelRef.current?.contains(target)) return;
      // Trigger clicks switch or replay the selection through their own handler.
      if (target.closest('[data-asl-trigger]')) return;
      closePlayback();
    };
    // Capture so Escape dismisses the overlay without also cancelling the
    // enclosing native <dialog> when playback is open inside a modal.
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('pointerdown', handleOutsideClick, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('pointerdown', handleOutsideClick, true);
    };
  }, [hasActive, closePlayback, panelRef]);

  if (!hasActive) return null;

  return (
    <div
      ref={panelRef}
      id={`asl-player-${targetSurface}`}
      role="region"
      aria-label="ASL player"
      style={centered ? undefined : pageStyle}
      className={cn(
        'pointer-events-auto z-50 overflow-y-auto rounded-2xl border border-line bg-surface p-3 shadow-xl motion-safe:animate-fade-in',
        variant === 'page' ? 'fixed' : 'absolute',
        centered && 'inset-0 m-auto h-fit max-h-[calc(100%_-_1.5rem)] w-[calc(100%_-_1.5rem)] max-w-sm',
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
 * Shared ASL workspace. All language modes use the same page structure and the
 * same contextual floating player, so opening playback never reserves layout
 * space or changes column widths, margins or page height.
 */
export function ASLWorkspace({
  children,
  surface,
  variant = 'page',
  centered = false,
  className,
}: {
  children: ReactNode;
  surface?: string;
  /** Kept for call-site compatibility; the player always floats over the workspace. */
  mode?: 'auto' | 'review';
  variant?: 'page' | 'sheet' | 'dialog';
  forceOverlay?: boolean;
  centered?: boolean;
  className?: string;
}) {
  const defaultSurface = useASLSurface();
  const targetSurface = surface ?? defaultSurface;
  return (
    <div className={cn('relative flex min-h-0 flex-1', className)}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      <ASLPlayerOverlay surface={targetSurface} variant={variant} centered={centered} />
    </div>
  );
}
