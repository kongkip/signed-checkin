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
import { useExclusiveVideo } from '../asl/ASLProvider';
import { ASLTrigger } from '../asl/ASLTrigger';
import { Button } from '../ui/Button';
import { Alert, Announcer, Disclosure, Spinner } from '../ui/Feedback';
import { inputClasses } from '../ui/Field';
import { VideoTrim } from './VideoTrim';
import {
  CameraIcon,
  FileVideoIcon,
  HandIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  UploadIcon,
  UserIcon,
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

function FramingOverlay({ maskId }: { maskId: string }) {
  const stroke = 'var(--color-surface)';
  const strokeOpacity = 0.9;
  const shade = 'var(--color-ink)';
  const shadeOpacity = 0.45;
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
          <ellipse cx="640" cy="215" rx="165" ry="180" fill="black" />
          <rect x="190" y="280" width="900" height="420" rx="110" fill="black" />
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
        cy="215"
        rx="165"
        ry="180"
        fill="none"
        stroke={stroke}
        strokeOpacity={strokeOpacity}
        strokeWidth="4"
        strokeDasharray="16 12"
      />
      <rect
        x="190"
        y="280"
        width="900"
        height="420"
        rx="110"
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
  maxUploadSeconds?: number | null;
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
  maxUploadSeconds,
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
  const [trimTarget, setTrimTarget] = useState<File | null>(null);
  const [trimmed, setTrimmed] = useState<{ original: File; result: File } | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeBusy, setYoutubeBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewAgainRef = useRef<HTMLButtonElement>(null);
  const trimButtonRef = useRef<HTMLButtonElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const exclusivePreview = useExclusiveVideo(previewVideoRef);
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
      setTrimmed(null);
      onFile(recording);
    },
  });
  const {
    videoRef,
    state,
    countdown,
    elapsed,
    error: recorderError,
    supported,
    clearError,
    startCamera,
    startRecording,
    stopRecording,
    stopCamera,
  } = recorder;

  const cameraLive = state !== 'idle';
  const trimming = file !== null && trimTarget === file;
  const original = trimmed?.result === file ? trimmed.original : null;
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
    setTrimmed(null);
    setTrimTarget(null);
    onFile(result.file);
    return true;
  }

  async function handleYouTubeImport() {
    const url = youtubeUrl.trim();
    if (!url || youtubeBusy || trimming) return;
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
    if (trimming) return;
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) acceptFile(dropped);
  }

  function handleRemove() {
    cancelYouTubeImport();
    clearError();
    setClientError('');
    setDuration(null);
    setTrimmed(null);
    onFile(null);
  }

  function handleRecordAgain() {
    cancelYouTubeImport();
    clearError();
    setClientError('');
    void startCamera();
  }

  function closeTrim() {
    setTrimTarget(null);
    window.requestAnimationFrame(() => trimButtonRef.current?.focus());
  }

  function applyTrim(result: File) {
    if (!file || !acceptFile(result)) return;
    setTrimmed({ original: original ?? file, result });
    closeTrim();
    announce('Trim applied. Check your video, then translate it.');
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(250px,1fr)] lg:items-start lg:gap-5">
      <Announcer announcement={announcement} />
      <div className="min-w-0 space-y-3">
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
          <div
            data-asl-avoid="true"
            className="relative aspect-video w-full overflow-hidden rounded-2xl bg-ink text-white"
          >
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

                {state === 'countdown' && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-3">
                    <div role="status" aria-atomic="true" className="rounded-full bg-ink/85 px-4 py-1.5 text-white">
                      Recording starts in <strong className="text-2xl tabular-nums">{countdown}</strong>
                    </div>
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
                        Recording · sign now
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
                ref={previewVideoRef}
                key={previewUrl}
                src={previewUrl}
                controls
                playsInline
                preload="metadata"
                {...exclusivePreview}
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
          <Alert
            tone="error"
            live="alert"
            title={
              <span className="inline-flex flex-wrap items-center gap-2">
                {errorTitle}
                <ASLTrigger
                  contentId={clientError ? 'error.video_not_added' : 'error.camera_unavailable'}
                  sectionTitle={errorTitle}
                  contextLabel={`${errorTitle} error`}
                />
              </span>
            }
          >
            {shownError}
          </Alert>
        )}

        {state === 'recording' ? (
          <div className="space-y-1.5">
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
              Recording also stops after {maxSeconds} seconds. You can trim the end in the preview.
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
            <p className="text-center text-sm leading-snug text-ink-secondary">
              {state === 'countdown'
                ? 'Wait for the recording indicator before signing.'
                : 'Press Record when you’re ready for the three-second countdown.'}
            </p>
          </div>
        ) : file && trimming ? (
          <VideoTrim file={file} videoRef={previewVideoRef} onApply={applyTrim} onCancel={closeTrim} />
        ) : file ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                buttonRef={trimButtonRef}
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                  cancelYouTubeImport();
                  setTrimTarget(file);
                }}
              >
                Trim end
              </Button>
              {original && (
                <Button
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => {
                    if (!acceptFile(original)) return;
                    closeTrim();
                    announce('Original video restored.');
                  }}
                >
                  Restore original
                </Button>
              )}
            </div>
            {children}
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
                  Retake video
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
              Record up to {maxSeconds} seconds, or upload an MP4, WebM or MOV up to {maxMb} MB
              {maxUploadSeconds ? ` and ${maxUploadSeconds} seconds` : ''}.
              You can also drag a file onto the video box.
            </p>
          </div>
        )}

      </div>

      <aside className="space-y-3">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm font-bold text-ink">Keep in view</p>
          <ul className="mt-2.5 grid grid-cols-3 gap-2">
            {[
              { label: 'Face visible', icon: <UserIcon className="h-4 w-4" /> },
              { label: 'Hands in view', icon: <HandIcon className="h-4 w-4" /> },
              { label: 'Good lighting', icon: <SparklesIcon className="h-4 w-4" /> },
            ].map((cue) => (
              <li
                key={cue.label}
                className="flex flex-col items-center gap-1.5 rounded-xl bg-sage-soft px-2 py-2.5 text-center"
              >
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-primary"
                  aria-hidden="true"
                >
                  {cue.icon}
                </span>
                <span className="text-xs font-semibold leading-tight text-ink-secondary">
                  {cue.label}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {asideExtra}

        {youtubeLimit > 0 && (
          <Disclosure summary="Import from YouTube">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleYouTubeImport();
              }}
              className="space-y-2"
            >
              <label htmlFor={youtubeInputId} className="block text-sm font-semibold text-ink">
                YouTube link
              </label>
              <p id={youtubeHintId} className="text-sm leading-snug text-ink-muted">
                Public videos only, up to {youtubeLimit} seconds. We delete the temporary copy after
                you check it.
              </p>
              <input
                id={youtubeInputId}
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://www.youtube.com/watch?v=…"
                value={youtubeUrl}
                onChange={(event) => setYoutubeUrl(event.target.value)}
                disabled={disabled || youtubeBusy || cameraLive || trimming}
                aria-describedby={youtubeHintId}
                className={cn(inputClasses, 'min-h-11')}
              />
              <Button
                type="submit"
                variant="secondary"
                size="md"
                fullWidth
                disabled={!youtubeUrl.trim() || youtubeBusy || disabled || cameraLive || trimming}
                icon={
                  youtubeBusy ? <Spinner className="h-4 w-4" /> : <VideoIcon className="h-4 w-4" />
                }
              >
                {youtubeBusy ? 'Downloading…' : 'Use link'}
              </Button>
              {youtubeBusy && (
                <p role="status" className="text-sm font-medium text-ink-secondary">
                  Downloading a temporary copy from YouTube…
                </p>
              )}
            </form>
          </Disclosure>
        )}
      </aside>
    </div>
  );
}
