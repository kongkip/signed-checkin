import { useEffect, useRef, useState } from 'react';
import { isAbortError } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Button, IconButton } from '../ui/Button';
import { Spinner } from '../ui/Feedback';
import {
  CheckCircleIcon,
  PauseIcon,
  PlayIcon,
  ReplayIcon,
  ShrinkIcon,
  SparklesIcon,
  ExpandIcon,
} from '../ui/icons';
import { useExclusiveVideo } from './ASLProvider';

export const ASL_MEDIA_CLASS = 'relative aspect-video w-full overflow-hidden bg-black';

export const ASL_FRAME_CLASS = cn(ASL_MEDIA_CLASS, 'rounded-xl border border-line');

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
  /** Progress label for a grouped signed section, for example "Part 1 of 3". */
  partLabel?: string;
  /** Called when this video finishes (used to advance a grouped section). */
  onEnded?: () => void;
};

/**
 * Accessible fixed-frame ASL video surface. Loading, playback and error states
 * occupy the same stage plus reserved control row, and every video uses
 * object-contain so the signer is never cropped. Playback controls sit below
 * the video so they never cover the signer's face or hands. Registers with
 * ASLProvider so only one video can play at a time.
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
  partLabel,
  onEnded,
}: ASLPlayerProps) {
  const protectedVideo = patientToken !== undefined;
  const [loadState, setLoadState] = useState<LoadState>(protectedVideo ? 'loading' : 'ready');
  const [objectUrl, setObjectUrl] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const target = stageRef.current;
    if (!target) return;
    const update = () => setFullscreen(document.fullscreenElement === target);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  const resolvedSrc = protectedVideo ? objectUrl : src;

  function retry() {
    setLoadState(protectedVideo ? 'loading' : 'ready');
    setAttempt((value) => value + 1);
  }

  async function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (video.ended) {
        try {
          video.currentTime = 0;
        } catch {
          // Metadata may not be ready yet.
        }
      }
      try {
        await video.play();
      } catch {
        // Autoplay or decoding can be blocked; the play control stays available.
      }
    } else {
      video.pause();
    }
  }

  function replay() {
    const video = videoRef.current;
    if (!video) return;
    try {
      video.currentTime = 0;
    } catch {
      // Metadata may not be ready yet.
    }
    void video.play().catch(() => {
      // The play control remains available if playback is blocked.
    });
  }

  async function toggleFullscreen() {
    const target = stageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => void })
      | null;
    if (!target) return;
    try {
      if (document.fullscreenElement === target) {
        await document.exitFullscreen?.();
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      } else {
        // iOS Safari exposes fullscreen on the video element instead of a
        // container; native video fullscreen supplies its own exit control.
        const video = videoRef.current as
          | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
          | null;
        video?.webkitEnterFullscreen?.();
      }
    } catch {
      // Fullscreen can be unavailable in embedded browsers.
    }
  }

  const controlsReady = loadState === 'ready' && !!resolvedSrc;

  return (
    <div
      ref={stageRef}
      className={cn(
        'asl-stage flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface',
        className,
      )}
      role="group"
      aria-label={label}
    >
      <div className={cn(ASL_MEDIA_CLASS, 'asl-stage-media')}>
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
            playsInline
            preload="metadata"
            autoPlay={autoPlay}
            aria-label={label}
            title={caption}
            onClick={() => {
              void togglePlay();
            }}
            onPlay={() => {
              setPlaying(true);
              exclusiveHandlers.onPlay();
            }}
            onPause={() => {
              setPlaying(false);
              exclusiveHandlers.onPause();
            }}
            onEnded={() => {
              setPlaying(false);
              exclusiveHandlers.onEnded();
              onEnded?.();
            }}
            onError={() => {
              setPlaying(false);
              setLoadState('error');
            }}
            className={cn('h-full w-full cursor-pointer bg-black object-contain', videoClassName)}
          >
            Your browser can’t play this video. {caption ?? 'The written text is still shown.'}
          </video>
        )}
      </div>

      {/* Reserved row keeps the player height stable across loading, error and ready states. */}
      <div
        className="asl-controls flex min-h-12 shrink-0 items-center gap-1 px-2 py-1"
        role={controlsReady ? 'group' : undefined}
        aria-label={controlsReady ? 'Playback controls' : undefined}
        aria-hidden={controlsReady ? undefined : true}
      >
        {controlsReady && (
          <>
            <IconButton
              label={playing ? 'Pause ASL video' : 'Play ASL video'}
              title={playing ? 'Pause ASL video' : 'Play ASL video'}
              onClick={() => {
                void togglePlay();
              }}
              className="text-primary hover:bg-primary-soft"
            >
              {playing ? (
                <PauseIcon className="h-5 w-5" />
              ) : (
                <PlayIcon className="h-5 w-5" />
              )}
            </IconButton>
            <IconButton
              label="Replay ASL video"
              title="Replay ASL video"
              onClick={replay}
              className="text-primary hover:bg-primary-soft"
            >
              <ReplayIcon className="h-5 w-5" />
            </IconButton>
            <IconButton
              label={fullscreen ? 'Exit fullscreen' : 'Fullscreen ASL video'}
              title={fullscreen ? 'Exit fullscreen' : 'Fullscreen ASL video'}
              onClick={() => {
                void toggleFullscreen();
              }}
              className="text-primary hover:bg-primary-soft"
            >
              {fullscreen ? (
                <ShrinkIcon className="h-5 w-5" />
              ) : (
                <ExpandIcon className="h-5 w-5" />
              )}
            </IconButton>
            {partLabel && (
              <span
                className="ml-auto min-w-0 truncate text-xs font-medium text-ink-muted"
                aria-live="polite"
              >
                {partLabel}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}
