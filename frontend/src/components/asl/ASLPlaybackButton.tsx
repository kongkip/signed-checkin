import { useEffect, useId, useRef } from 'react';
import type { AslContentEntry } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Spinner } from '../ui/Feedback';
import { PlayIcon, XIcon } from '../ui/icons';
import {
  useASL,
  useASLSurface,
  type ASLPlaybackSelection,
  type ASLPlaybackSource,
} from './ASLProvider';

export type { ASLBadgeTone } from './ASLPlayer';
export type { ASLPlaybackSource } from './ASLProvider';

type ASLPlaybackButtonProps = {
  /** Stable ID from the central static ASL content registry. */
  contentId?: string;
  /** Dynamic on-demand playback source (for example review playback). */
  requestSource?: (signal: AbortSignal) => Promise<ASLPlaybackSource>;
  /** Visible button label; defaults based on the language preference. */
  label?: string;
  /** Heading shown in the shared player while the source is loading. */
  title?: string;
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
 * Compact ASL playback trigger. Selecting it updates the shared, context-aware
 * player managed by ASLProvider instead of expanding the surrounding layout.
 */
export function ASLPlaybackButton({
  contentId,
  requestSource,
  label,
  title,
  className,
  wrapperClassName,
  autoPlay = true,
}: ASLPlaybackButtonProps) {
  const {
    preference,
    getEntry,
    active,
    openPlayback,
    closePlayback,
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

  const entry = contentId ? getEntry(contentId) : null;
  const isStatic = !!contentId;
  const staticAvailable = !isStatic || !!entry?.available;
  if (!requestSource && (!staticAvailable || !entry)) return null;

  const isActive = active?.selection.id === selectionId;
  const isLoading = isActive && active.status === 'loading';

  function buildSelection(): ASLPlaybackSelection {
    if (isStatic && entry) {
      const presentation = aslEntryPresentation(entry);
      return {
        id: selectionId,
        surface,
        title: title ?? 'ASL playback',
        caption: entry.source_text,
        label: `ASL video: ${entry.source_text}`,
        badge: presentation.badge,
        badgeTone: presentation.badgeTone,
        url: `/api/asl/content/${encodeURIComponent(entry.id)}/video/`,
        autoPlay,
      };
    }
    return {
      id: selectionId,
      surface,
      title: title ?? 'ASL playback',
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
          title: title ?? 'ASL playback',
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
    if (isActive) {
      closePlayback();
      return;
    }
    openPlayback({ ...buildSelection(), anchor: triggerRef.current ?? undefined });
  }

  const visibleLabel = label ?? (preference === 'english-first' ? 'ASL' : 'Play in ASL');
  const accessibleCaption = isStatic
    ? entry?.source_text ?? 'ASL video'
    : 'ASL playback of the recognized text';
  const buttonLabel = isActive
    ? isLoading
      ? 'Preparing ASL…'
      : 'Hide ASL'
    : visibleLabel;
  const accessibleLabel = isActive
    ? isLoading
      ? `${buttonLabel} (${accessibleCaption})`
      : `${buttonLabel}: ${accessibleCaption}`
    : `${visibleLabel}: ${accessibleCaption}`;

  const toneClass = isActive
    ? 'border-primary bg-primary text-white hover:bg-primary-hover'
    : preference === 'asl-first'
      ? 'border-primary/50 bg-primary-soft text-primary hover:border-primary hover:bg-primary hover:text-white'
      : preference === 'bilingual'
        ? 'border-line-strong bg-surface text-primary hover:bg-primary-soft'
        : 'border-line bg-transparent text-ink-secondary hover:bg-sage-soft';

  return (
    <span className={cn('inline-flex max-w-full', wrapperClassName)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleClick}
        aria-expanded={isActive}
        aria-busy={isLoading || undefined}
        aria-label={accessibleLabel}
        className={cn(
          'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold leading-tight transition-colors duration-150',
          toneClass,
          className,
        )}
      >
        {isLoading ? (
          <Spinner className="h-4 w-4" />
        ) : isActive ? (
          <XIcon className="h-4 w-4" />
        ) : (
          <PlayIcon className="h-4 w-4" />
        )}
        <span>{buttonLabel}</span>
      </button>
    </span>
  );
}
