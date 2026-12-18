import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import {
  ACCEPTED_VIDEO_EXTENSIONS,
  ACCEPTED_VIDEO_TYPES,
  errorMessage,
  importYouTubeVideo,
  isAbortError,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatBytes, formatSeconds } from '../../lib/format';
import { useAnnouncer } from '../../hooks/useAnnouncer';
import { useCameraRecorder } from '../../hooks/useCameraRecorder';
import { useObjectUrl } from '../../hooks/useObjectUrl';
import { Button } from '../ui/Button';
import { Alert, Announcer, Spinner } from '../ui/Feedback';
import { inputClasses } from '../ui/Field';
import {
  CameraIcon,
  CheckIcon,
  FileVideoIcon,
  StopIcon,
  TrashIcon,
  UploadIcon,
  VideoIcon,
} from '../ui/icons';

const MB = 1024 * 1024;

function normalizeVideoFile(input: File): File | null {
  const baseType = (input.type || '').split(';')[0].toLowerCase();
  if (ACCEPTED_VIDEO_TYPES.includes(baseType)) return input;
  const name = input.name.toLowerCase();
  const guess = name.endsWith('.mp4')
    ? 'video/mp4'
    : name.endsWith('.webm')
      ? 'video/webm'
      : name.endsWith('.mov')
        ? 'video/quicktime'
        : '';
  if (guess) return new File([input], input.name, { type: guess });
  return null;
}

function validateVideoFile(input: File, maxBytes: number): { file?: File; error?: string } {
  const normalized = normalizeVideoFile(input);
  if (!normalized) {
    return { error: 'That file isn’t an MP4, WebM or MOV video. Choose a different file.' };
  }
  if (normalized.size <= 0) {
    return { error: 'That video file is empty. Choose a different file.' };
  }
  if (normalized.size > maxBytes) {
    return {
      error: `That video is ${formatBytes(normalized.size)}. The limit is ${Math.round(
        maxBytes / MB,
      )} MB. Choose a smaller file.`,
    };
  }
  return { file: normalized };
}

function FramingOverlay({ maskId, muted = false }: { maskId: string; muted?: boolean }) {
  const stroke = 'var(--color-surface)';
  const strokeOpacity = muted ? 0.45 : 0.9;
  const shade = 'var(--color-ink)';
  const shadeOpacity = muted ? 0.25 : 0.45;
  return (
    <svg
      viewBox="0 0 1280 720"
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1280" height="720">
          <rect width="1280" height="720" fill="white" />
          <ellipse cx="640" cy="225" rx="150" ry="175" fill="black" />
          <rect x="330" y="325" width="620" height="370" rx="90" fill="black" />
        </mask>
      </defs>
      <rect
        width="1280"
        height="720"
        fill={shade}
        fillOpacity={shadeOpacity}
        mask={`url(#${maskId})`}
      />
      <ellipse
        cx="640"
        cy="225"
        rx="150"
        ry="175"
        fill="none"
        stroke={stroke}
        strokeOpacity={strokeOpacity}
        strokeWidth="4"
        strokeDasharray="16 12"
      />
      <rect
        x="330"
        y="325"
        width="620"
        height="370"
        rx="90"
        fill="none"
        stroke={stroke}
        strokeOpacity={strokeOpacity}
        strokeWidth="4"
        strokeDasharray="16 12"
      />
    </svg>
  );
}

type CaptureFlowProps = {
  maxSeconds: number;
  maxYouTubeSeconds: number;
  maxBytes: number;
  file: File | null;
  onFile: (file: File | null) => void;
  disabled?: boolean;
  /** Extra content for the guidance column (for example practice options). */
  asideExtra?: ReactNode;
  /** Primary action slot rendered under the capture controls. */
  children?: ReactNode;
};

/**
 * One video workspace used for the initial check-in and for ASL replies:
 * camera preview with framing guide, recording, validated upload and preview.
 */
export function CaptureFlow({
  maxSeconds,
  maxYouTubeSeconds,
  maxBytes,
  file,
  onFile,
  disabled = false,
  asideExtra,
  children,
}: CaptureFlowProps) {
  const [clientError, setClientError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeBusy, setYoutubeBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewAgainRef = useRef<HTMLButtonElement>(null);
  const wasRecordingRef = useRef(false);
  const startedAnnouncedRef = useRef(false);
  const fiveAnnouncedRef = useRef(false);
  const youtubeAbortRef = useRef<AbortController | null>(null);
  const { announcement, announce } = useAnnouncer();
  const maskId = useId().replace(/:/g, '');
  const youtubeInputId = useId();
  const youtubeHintId = useId();
  const previewUrl = useObjectUrl(file);
  const maxMb = Math.round(maxBytes / MB);
  const youtubeLimit = Math.floor(maxYouTubeSeconds);

  const recorder = useCameraRecorder({
    maxSeconds,
    onRecorded: (recording) => {
      setClientError('');
      onFile(recording);
    },
  });
  const {
    videoRef,
    state,
    elapsed,
    error: recorderError,
    supported,
    clearError,
    startCamera,
    startRecording,
    stopRecording,
    stopCamera,
  } = recorder;

  const cameraLive = state === 'starting' || state === 'ready' || state === 'recording';
  const shownError = clientError || recorderError;
  const errorTitle = clientError ? 'Video not added' : 'Camera unavailable';

  useEffect(() => {
    setDuration(null);
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      youtubeAbortRef.current?.abort();
      youtubeAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (state === 'recording') {
      if (!startedAnnouncedRef.current) {
        startedAnnouncedRef.current = true;
        fiveAnnouncedRef.current = false;
        announce(`Recording started. You have up to ${maxSeconds} seconds.`);
      } else if (!fiveAnnouncedRef.current && maxSeconds > 6 && elapsed >= maxSeconds - 5) {
        fiveAnnouncedRef.current = true;
        announce('5 seconds left.');
      }
    } else if (startedAnnouncedRef.current) {
      startedAnnouncedRef.current = false;
      if (!recorderError) {
        announce('Recording stopped. Check your video, then translate it.');
      }
    }
  }, [state, elapsed, maxSeconds, recorderError, announce]);

  useEffect(() => {
    if (state === 'recording') {
      wasRecordingRef.current = true;
      return;
    }
    if (wasRecordingRef.current) {
      wasRecordingRef.current = false;
      if (file && previewAgainRef.current) previewAgainRef.current.focus();
    }
  }, [state, file]);

  function cancelYouTubeImport() {
    if (youtubeAbortRef.current) {
      youtubeAbortRef.current.abort();
      youtubeAbortRef.current = null;
    }
    setYoutubeBusy(false);
  }

  function acceptFile(input: File): boolean {
    cancelYouTubeImport();
    clearError();
    const result = validateVideoFile(input, maxBytes);
    if (result.error || !result.file) {
      setClientError(result.error ?? 'Choose a different video file.');
      return false;
    }
    setClientError('');
    if (cameraLive) stopCamera();
    onFile(result.file);
    return true;
  }

  async function handleYouTubeImport() {
    const url = youtubeUrl.trim();
    if (!url || youtubeBusy) return;
    clearError();
    setClientError('');
    const controller = new AbortController();
    youtubeAbortRef.current = controller;
    setYoutubeBusy(true);
    announce('Downloading a temporary copy from YouTube.');
    try {
      const imported = await importYouTubeVideo(url, controller.signal);
      if (youtubeAbortRef.current !== controller) return;
      youtubeAbortRef.current = null;
      setYoutubeBusy(false);
      setYoutubeUrl('');
      if (acceptFile(imported)) {
        announce('YouTube video added. Check your video, then translate it.');
      }
    } catch (caught) {
      if (youtubeAbortRef.current !== controller) return;
      youtubeAbortRef.current = null;
      setYoutubeBusy(false);
      if (isAbortError(caught)) return;
      setClientError(
        errorMessage(caught) || 'Could not download that YouTube video. Try a different link.',
      );
    }
  }

  function openFilePicker() {
    cancelYouTubeImport();
    clearError();
    setClientError('');
    fileInputRef.current?.click();
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (selected) acceptFile(selected);
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (cameraLive) return;
    event.preventDefault();
    setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (cameraLive) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (cameraLive) return;
    const next = event.relatedTarget as Node | null;
    if (!next || !event.currentTarget.contains(next)) setDragActive(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (cameraLive) return;
    event.preventDefault();
    setDragActive(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) acceptFile(dropped);
  }

  function handleRemove() {
    cancelYouTubeImport();
    clearError();
    setClientError('');
    setDuration(null);
    onFile(null);
  }

  function handleRecordAgain() {
    cancelYouTubeImport();
    clearError();
    setClientError('');
    void startCamera();
  }

  // With a file ready and the camera off, the primary action (translate /
  // send) sits directly under the preview so it stays above the fixed
  // interpreter bar at common desktop heights. Secondary actions follow it.
  const fileReady = !!file && !cameraLive;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(250px,1fr)] lg:items-start">
      <Announcer announcement={announcement} />
      <div className="min-w-0 space-y-4">
        <div
          className={cn(
            'relative rounded-2xl transition-shadow',
            dragActive && 'ring-4 ring-amber ring-offset-2 ring-offset-canvas',
          )}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-ink text-white">
            {cameraLive ? (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  aria-label="Live camera preview"
                  className="h-full w-full object-cover"
                />
                <FramingOverlay maskId={maskId} />

                {state === 'ready' && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-3">
                    <span className="rounded-full bg-ink/85 px-3 py-1 text-sm font-semibold text-white">
                      Camera is on · press Record when ready
                    </span>
                  </div>
                )}

                {state === 'recording' && (
                  <>
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 p-3">
                      <span className="inline-flex items-center gap-2 rounded-full bg-danger px-3 py-1.5 text-sm font-bold text-white">
                        <span
                          className="h-2.5 w-2.5 rounded-full bg-white motion-safe:animate-pulse"
                          aria-hidden="true"
                        />
                        Recording
                      </span>
                      <span
                        role="timer"
                        aria-label={`Recording time: ${Math.floor(elapsed)} seconds of ${maxSeconds}`}
                        className="rounded-full bg-ink/85 px-3 py-1.5 text-base font-bold tabular-nums text-white"
                      >
                        {formatSeconds(Math.floor(elapsed))} / {formatSeconds(maxSeconds)}
                      </span>
                    </div>
                    <div
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-2 bg-white/25"
                      aria-hidden="true"
                    >
                      <div
                        className="h-full bg-danger transition-[width] duration-200"
                        style={{ width: `${Math.min(100, (elapsed / maxSeconds) * 100)}%` }}
                      />
                    </div>
                  </>
                )}

                {state === 'starting' && (
                  <div
                    className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink p-6 text-center"
                    role="status"
                    aria-live="polite"
                  >
                    <Spinner className="h-8 w-8 text-white" />
                    <p className="text-lg font-semibold text-white">Starting camera…</p>
                    <p className="text-sm text-white/80">
                      If your browser asks for permission, choose Allow.
                    </p>
                  </div>
                )}
              </>
            ) : file && previewUrl ? (
              <video
                key={previewUrl}
                src={previewUrl}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const value = event.currentTarget.duration;
                  setDuration(Number.isFinite(value) ? value : null);
                }}
                className="h-full w-full object-contain"
                aria-label="Your video preview"
              >
                Your browser can’t play this video preview.
              </video>
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center p-4 text-center">
                <FramingOverlay maskId={maskId} muted />
                <div className="relative z-10 mx-auto max-w-sm">
                  <CameraIcon className="mx-auto h-9 w-9 text-white/85" />
                  <p className="mt-2.5 text-lg font-semibold text-white sm:text-xl">
                    Your video will show here
                  </p>
                  <p className="mt-1 text-sm leading-snug text-white/80 sm:text-[15px]">
                    Turn on the camera to check your framing, or upload a video.
                  </p>
                </div>
              </div>
            )}

            {dragActive && !cameraLive && (
              <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-4 border-dashed border-amber bg-ink/90 p-6 text-center text-lg font-bold text-white">
                Drop your video to add it
              </div>
            )}
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={`${ACCEPTED_VIDEO_TYPES.join(',')},${ACCEPTED_VIDEO_EXTENSIONS}`}
          className="hidden"
          onChange={handleFileInput}
          tabIndex={-1}
          aria-hidden="true"
        />

        {file && !cameraLive && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-secondary">
            <FileVideoIcon className="h-5 w-5 shrink-0 text-primary" />
            <span className="min-w-0 break-all font-medium text-ink">{file.name}</span>
            <span>{formatBytes(file.size)}</span>
            {duration !== null && duration > 0 && <span>{Math.round(duration)} sec</span>}
          </p>
        )}

        {shownError && (
          <Alert tone="error" live="alert" title={errorTitle}>
            {shownError}
          </Alert>
        )}

        {fileReady && children}

        {state === 'recording' ? (
          <div className="space-y-2">
            <Button
              variant="danger"
              size="kiosk"
              fullWidth
              onClick={stopRecording}
              icon={<StopIcon className="h-5 w-5" />}
            >
              Stop recording
            </Button>
            <p className="text-center text-sm text-ink-muted">
              Recording stops on its own after {maxSeconds} seconds.
            </p>
          </div>
        ) : cameraLive ? (
          <div className="space-y-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <Button
                size="kiosk"
                fullWidth
                disabled={state !== 'ready' || disabled}
                onClick={startRecording}
                icon={<VideoIcon className="h-5 w-5" />}
              >
                {state === 'starting' ? 'Starting camera…' : 'Record'}
              </Button>
              <Button
                variant="secondary"
                size="kiosk"
                fullWidth
                disabled={state === 'starting'}
                onClick={stopCamera}
              >
                Cancel camera
              </Button>
            </div>
            <p className="text-sm leading-snug text-ink-secondary">
              Check that your face and hands are inside the guide. Then press{' '}
              <strong className="font-semibold text-ink">Record</strong>.
            </p>
          </div>
        ) : file ? (
          <div
            className={cn(
              'grid gap-3',
              supported ? 'sm:grid-cols-2' : 'sm:grid-cols-1',
            )}
          >
            {supported && (
              <Button
                buttonRef={previewAgainRef}
                variant="secondary"
                size="kiosk"
                fullWidth
                disabled={disabled}
                onClick={handleRecordAgain}
                icon={<VideoIcon className="h-5 w-5" />}
              >
                Record again
              </Button>
            )}
            <Button
              variant="secondary"
              size="kiosk"
              fullWidth
              disabled={disabled}
              onClick={handleRemove}
              icon={<TrashIcon className="h-5 w-5" />}
            >
              Remove video
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className={cn('grid gap-3', supported && 'sm:grid-cols-2')}>
              {supported && (
                <Button
                  size="kiosk"
                  fullWidth
                  disabled={disabled}
                  onClick={() => {
                    cancelYouTubeImport();
                    void startCamera();
                  }}
                  icon={<CameraIcon className="h-5 w-5" />}
                >
                  Turn on camera
                </Button>
              )}
              <Button
                variant={supported ? 'secondary' : 'primary'}
                size="kiosk"
                fullWidth
                disabled={disabled}
                onClick={openFilePicker}
                icon={<UploadIcon className="h-5 w-5" />}
              >
                Upload a video
              </Button>
            </div>
            <p className="text-sm leading-snug text-ink-muted">
              Record up to {maxSeconds} seconds, or upload an MP4, WebM or MOV file up to {maxMb}{' '}
              MB. On a computer, you can also drag a file onto the video box.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleYouTubeImport();
              }}
              className="space-y-2 rounded-2xl border border-line bg-surface p-4"
            >
              <label
                htmlFor={youtubeInputId}
                className="block text-[15px] font-semibold text-ink"
              >
                Or paste a YouTube link
              </label>
              <p id={youtubeHintId} className="text-sm leading-snug text-ink-muted">
                We download a temporary copy (up to {youtubeLimit} seconds) so you can check it,
                then delete it. Only public YouTube videos work.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id={youtubeInputId}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://www.youtube.com/watch?v=…"
                  value={youtubeUrl}
                  onChange={(event) => setYoutubeUrl(event.target.value)}
                  disabled={disabled || youtubeBusy}
                  aria-describedby={youtubeHintId}
                  className={cn(inputClasses, 'min-h-12 flex-1')}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="kiosk"
                  disabled={!youtubeUrl.trim() || youtubeBusy || disabled}
                  icon={
                    youtubeBusy ? <Spinner className="h-5 w-5" /> : <VideoIcon className="h-5 w-5" />
                  }
                >
                  {youtubeBusy ? 'Downloading…' : 'Use link'}
                </Button>
              </div>
              {youtubeBusy && (
                <p role="status" className="text-sm font-medium text-ink-secondary">
                  Downloading a temporary copy from YouTube…
                </p>
              )}
            </form>
          </div>
        )}

        {!fileReady && children}
      </div>

      <aside className="space-y-4">
        <div className="rounded-2xl border border-line bg-surface p-5">
          <p className="text-base font-bold text-ink">Keep in view</p>
          <ul className="mt-3 space-y-2.5 text-[15px] leading-snug text-ink-secondary">
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span>Face and head inside the oval</span>
            </li>
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span>Hands inside the large frame</span>
            </li>
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span>Upper body visible, facing the camera</span>
            </li>
          </ul>
          <p className="mt-4 border-t border-line pt-3 text-sm leading-relaxed text-ink-muted">
            Sit a little back so your hands stay in the picture. Good light helps.
          </p>
        </div>
        {asideExtra}
      </aside>
    </div>
  );
}
