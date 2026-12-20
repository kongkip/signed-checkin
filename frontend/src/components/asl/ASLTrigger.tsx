import { useEffect, useId, useRef } from 'react';
import type { AslContentEntry } from '../../lib/api';
import { cn } from '../../lib/cn';
import { ASLIcon } from './ASLIcon';
import {
  useASL,
  useASLSurface,
  type ASLPlaybackSelection,
  type ASLPlaybackSource,
} from './ASLProvider';

export type { ASLBadgeTone } from './ASLPlayer';
export type { ASLPlaybackSource } from './ASLProvider';

export type ASLTriggerProps = {
  /** Stable ID from the central static ASL content registry. */
  contentId?: string;
  /** Several related registry IDs played as one signed section. */
  contentIds?: string[];
  /** Dynamic on-demand playback source (for example review playback). */
  requestSource?: (signal: AbortSignal) => Promise<ASLPlaybackSource>;
  /** Heading shown in the shared player. */
  sectionTitle?: string;
  /** Context for the tooltip and accessible name, for example "Reception reply". */
  contextLabel?: string;
  /** Legacy fallback for contextLabel. */
  label?: string;
  tooltipSide?: 'top' | 'bottom';
  className?: string;
  wrapperClassName?: string;
  autoPlay?: boolean;
};

export function aslEntryPresentation(entry: AslContentEntry): {
  badge: string;
  badgeTone: 'info' | 'success';
} {
  const human = entry.origin === 'human_recorded';
  const reviewed = entry.review_status === 'reviewed';
  if (reviewed) {
    return {
      badge: human ? 'Human-recorded · Reviewed' : 'Reviewed ASL avatar',
      badgeTone: 'success',
    };
  }
  if (human) {
    return { badge: 'Human-recorded · Unreviewed', badgeTone: 'info' };
  }
  return { badge: 'AI-generated · Unreviewed', badgeTone: 'info' };
}

/**
 * Shared icon-only ASL playback trigger. It always uses the supplied two-hand
 * PNG (28px inside a 44x44 minimum target) and updates the single global
 * floating player instead of expanding the surrounding layout. Dismissal lives
 * on the player's existing close control; activating an active trigger replays.
 */
export function ASLTrigger({
  contentId,
  contentIds,
  requestSource,
  sectionTitle,
  contextLabel,
  label,
  tooltipSide = 'top',
  className,
  wrapperClassName,
  autoPlay = true,
}: ASLTriggerProps) {
  const {
    preference,
    getEntry,
    active,
    openPlayback,
    closePlaybackIf,
    forgetCachedPlayback,
  } = useASL();
  const surface = useASLSurface();
  const selectionId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dynamic = !!requestSource;

  useEffect(() => {
    return () => {
      closePlaybackIf(selectionId);
      if (dynamic) forgetCachedPlayback(selectionId);
    };
  }, [selectionId, dynamic, closePlaybackIf, forgetCachedPlayback]);

  const requestedIds = (contentIds && contentIds.length > 0
    ? contentIds
    : contentId
      ? [contentId]
      : []
  ).filter((id, index, all) => !!id && all.indexOf(id) === index);

  const entries = requestedIds
    .map((id) => getEntry(id))
    .filter((entry): entry is AslContentEntry => !!entry && entry.available);
  const isStatic = requestedIds.length > 0;
  if (!requestSource && (!isStatic || entries.length === 0)) return null;

  const isActive = active?.selection.id === selectionId;
  const isLoading = isActive && active.status === 'loading';

  function buildSelection(): ASLPlaybackSelection {
    if (isStatic) {
      const parts: ASLPlaybackSource[] = entries.map((entry) => {
        const presentation = aslEntryPresentation(entry);
        return {
          url: `/api/asl/content/${encodeURIComponent(entry.id)}/video/`,
          caption: entry.source_text,
          label: `ASL video: ${entry.source_text}`,
          title: sectionTitle ?? 'ASL playback',
          badge: presentation.badge,
          badgeTone: presentation.badgeTone,
        };
      });
      const first = parts[0];
      return {
        id: selectionId,
        surface,
        title: sectionTitle ?? 'ASL playback',
        caption: first.caption ?? '',
        label: first.label ?? 'ASL video',
        badge: first.badge ?? 'AI-generated · Unreviewed',
        badgeTone: first.badgeTone ?? 'info',
        url: first.url,
        autoPlay,
        parts: parts.length > 1 ? parts : undefined,
      };
    }
    return {
      id: selectionId,
      surface,
      title: sectionTitle ?? 'ASL playback',
      caption: 'ASL playback of the recognized text',
      label: 'ASL video of the recognized text',
      badge: 'AI-generated · Unreviewed',
      badgeTone: 'info',
      autoPlay,
      cacheKey: selectionId,
      resolve: async (signal) => {
        if (!requestSource) throw new Error('No ASL playback source.');
        const source = await requestSource(signal);
        if (signal.aborted) {
          if (source.revoke) URL.revokeObjectURL(source.url);
          throw new DOMException('Aborted', 'AbortError');
        }
        return {
          url: source.url,
          caption: source.caption,
          label: source.label,
          title: sectionTitle ?? 'ASL playback',
          badge: source.badge ?? 'AI-generated · Unreviewed',
          badgeTone: source.badgeTone ?? 'info',
          patientToken: source.patientToken,
          refreshKey: source.refreshKey,
          revoke: source.revoke,
        };
      },
    };
  }

  function handleClick() {
    if (isLoading) return;
    // Opening an already-active trigger bumps the shared playback nonce, which
    // replays from the start without closing via the trigger itself.
    openPlayback({ ...buildSelection(), anchor: triggerRef.current ?? undefined });
  }

  const firstCaption = isStatic ? entries[0]?.source_text : undefined;
  const contextText =
    contextLabel ??
    label ??
    sectionTitle ??
    firstCaption ??
    (dynamic ? 'this ASL video' : 'this section');
  const accessibleLabel = isActive
    ? isLoading
      ? `Preparing ASL video: ${contextText}`
      : `Now playing in ASL: ${contextText}. Activate to replay.`
    : `Play in ASL: ${contextText}`;

  const tooltipPosition =
    tooltipSide === 'bottom'
      ? 'left-1/2 top-full mt-2 -translate-x-1/2'
      : 'bottom-full left-1/2 mb-2 -translate-x-1/2';

  return (
    <span className={cn('group relative inline-flex shrink-0 align-middle', wrapperClassName)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleClick}
        aria-label={accessibleLabel}
        aria-expanded={isActive}
        aria-busy={isLoading || undefined}
        data-asl-trigger="true"
        data-asl-preference={preference}
        data-playing={isActive ? 'true' : undefined}
        className={cn(
          'relative inline-flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl bg-transparent transition-colors duration-150 select-none hover:bg-sage-soft',
          className,
        )}
      >
        <ASLIcon className="asl-trigger-icon h-7 w-7 object-contain" />
      </button>
      <span
        role="tooltip"
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute z-50 max-w-[min(16rem,70vw)] whitespace-normal rounded-lg bg-ink px-2.5 py-1.5 text-center text-xs font-medium leading-snug text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100',
          tooltipPosition,
        )}
      >
        Play in ASL
      </span>
    </span>
  );
}
