import { useEffect, useRef, useState } from 'react';
import { isAbortError } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import { CheckCircleIcon, SparklesIcon } from '../ui/icons';
import { useExclusiveVideo } from './ASLProvider';

export const ASL_FRAME_CLASS =
  'relative aspect-video w-full overflow-hidden rounded-xl border border-line';

export type ASLBadgeTone = 'info' | 'success';

/** Compact provenance label used by the shared player and review placeholder. */
export function ASLBadge({
  label,
  tone = 'info',
  className,
}: {
  label: string;
  tone?: ASLBadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight',
        tone === 'success'
          ? 'border-success/30 bg-success-soft text-success-ink'
          : 'border-primary/25 bg-primary-soft text-primary',
        className,
      )}
    >
      {tone === 'success' ? (
        <CheckCircleIcon className="h-3 w-3" aria-hidden="true" />
      ) : (
        <SparklesIcon className="h-3 w-3" aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

type LoadState = 'loading' | 'ready' | 'error';

export type ASLPlayerProps = {
  /** Direct video URL, or an authorized endpoint when patientToken is supplied. */
  src: string;
  /** Accessible video label, including the message being signed. */
  label: string;
  /** Written copy represented by the video; used for screen readers. */
  caption?: string;
  /** When set, fetch the video with this patient token into a local blob URL. */
  patientToken?: string;
  /** Changing this key refetches a protected video. */
  refreshKey?: string;
  autoPlay?: boolean;
  className?: string;
  videoClassName?: string;
  fallbackMessage?: string;
  loadingLabel?: string;
  retryLabel?: string;
};

/**
 * Accessible fixed-frame ASL video surface. Loading, playback and error states
 * all occupy the same aspect-video frame, and every video uses object-contain
 * so the signer is never cropped. Registers with ASLProvider so only one video
 * can play at a time.
 */
export function ASLPlayer({
  src,
  label,
  caption,
  patientToken,
  refreshKey = '',
  autoPlay = false,
  className,
  videoClassName,
  fallbackMessage = 'The ASL video isn’t available right now.',
  loadingLabel = 'Loading ASL video…',
  retryLabel = 'Try again',
}: ASLPlayerProps) {
  const protectedVideo = patientToken !== undefined;
  const [loadState, setLoadState] = useState<LoadState>(protectedVideo ? 'loading' : 'ready');
  const [objectUrl, setObjectUrl] = useState('');
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const exclusiveHandlers = useExclusiveVideo(videoRef);

  useEffect(() => {
    if (!protectedVideo) {
      setLoadState('ready');
      setObjectUrl('');
      return;
    }
    let active = true;
    const controller = new AbortController();
    let nextObjectUrl = '';
    setLoadState('loading');
    setObjectUrl('');
    fetch(src, {
      headers: patientToken ? { 'X-Patient-Token': patientToken } : undefined,
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('ASL video unavailable');
        const blob = await response.blob();
        if (!active) return;
        if (blob.size <= 0) throw new Error('ASL video unavailable');
        nextObjectUrl = URL.createObjectURL(blob);
        setObjectUrl(nextObjectUrl);
        setLoadState('ready');
      })
      .catch((caught) => {
        if (!active || isAbortError(caught)) return;
        setLoadState('error');
      });
    return () => {
      active = false;
      controller.abort();
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
    };
  }, [protectedVideo, src, patientToken, refreshKey, attempt]);

  useEffect(() => {
    if (!protectedVideo) setLoadState('ready');
  }, [src, protectedVideo]);

  const resolvedSrc = protectedVideo ? objectUrl : src;

  function retry() {
    setLoadState(protectedVideo ? 'loading' : 'ready');
    setAttempt((value) => value + 1);
  }

  return (
    <div
      className={cn(ASL_FRAME_CLASS, 'bg-black', className)}
      role="group"
      aria-label={label}
    >
      {loadState === 'loading' && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center text-ink-secondary"
        >
          <Spinner className="h-5 w-5 text-primary" />
          <span className="text-xs font-medium leading-snug">{loadingLabel}</span>
        </div>
      )}

      {loadState === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas p-3 text-center">
          <p className="text-xs leading-snug text-ink-secondary">{fallbackMessage}</p>
          <Button variant="secondary" size="sm" onClick={retry}>
            {retryLabel}
          </Button>
        </div>
      )}

      {loadState === 'ready' && resolvedSrc && (
        <video
          key={`${resolvedSrc}-${attempt}`}
          ref={videoRef}
          src={resolvedSrc}
          controls
          playsInline
          preload="metadata"
          autoPlay={autoPlay}
          aria-label={label}
          title={caption}
          onPlay={exclusiveHandlers.onPlay}
          onPause={exclusiveHandlers.onPause}
          onEnded={exclusiveHandlers.onEnded}
          onError={() => setLoadState('error')}
          className={cn('h-full w-full bg-black object-contain', videoClassName)}
        >
          Your browser can’t play this video. {caption ?? 'The written text is still shown.'}
        </video>
      )}
    </div>
  );
}
