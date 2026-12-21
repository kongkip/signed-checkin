import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  errorMessage,
  generateReviewAslPlayback,
  isAbortError,
  recognizeWithProgress,
  type AppConfig,
  type RecognitionResult,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { useObjectUrl } from '../../hooks/useObjectUrl';
import { useExclusiveVideo } from '../asl/ASLProvider';
import { ASLSection } from '../asl/ASLSection';
import { ASLTrigger } from '../asl/ASLTrigger';
import { CaptureFlow } from '../capture/CaptureFlow';
import { PracticeOptions, type Scenario } from '../capture/PracticeOptions';
import { Button } from '../ui/Button';
import { Alert, Spinner } from '../ui/Feedback';
import { Field, textareaClasses } from '../ui/Field';
import { CameraIcon, RefreshIcon, SendIcon, UploadIcon, VideoIcon } from '../ui/icons';

export type TranslatePhase = 'capture' | 'processing' | 'review';

type RecognitionState =
  | { status: 'uploading'; pct: number }
  | { status: 'processing' }
  | { status: 'error'; error: string };

const MODE_COPY: Record<'mock' | 'live', string> = {
  mock: 'Practice translation — no AI was used. You can correct it before sending.',
  live: 'AI translation — please check it. You can correct it before sending.',
};

function OriginalReviewVideo({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const exclusive = useExclusiveVideo(videoRef);
  return (
    <video
      ref={videoRef}
      key={src}
      src={src}
      controls
      playsInline
      preload="metadata"
      {...exclusive}
      className="mt-2.5 aspect-video w-full rounded-xl border border-line bg-black object-contain"
      aria-label="Your original video"
    >
      Your browser can’t play this video preview.
    </video>
  );
}

type TranslateFlowProps = {
  config: AppConfig;
  submitLabel: string;
  /** Throws (or rejects) when sending fails; the message is shown inline. */
  onSend: (result: RecognitionResult, text: string) => Promise<void>;
  onPhaseChange?: (phase: TranslatePhase) => void;
  /** Short explanation shown above the capture controls. */
  intro?: string;
  /** Optional static ASL registry ID matching the intro copy. */
  introContentId?: string;
};

/**
 * Shared "video → translation → confirm" flow used for the initial check-in and
 * by ASL replies. A video is always required: there is no video-less path.
 */
export function TranslateFlow({
  config,
  onSend,
  onPhaseChange,
  intro,
  introContentId,
}: TranslateFlowProps) {
  const [file, setFile] = useState<File | null>(null);
  const [scenario, setScenario] = useState<Scenario>('appointment');
  const [recognition, setRecognition] = useState<RecognitionState | null>(null);
  const [result, setResult] = useState<RecognitionResult | null>(null);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const attemptRef = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const previewUrl = useObjectUrl(file);

  const phase: TranslatePhase = result ? 'review' : recognition ? 'processing' : 'capture';
  const maxBytes = config.max_video_mb * 1024 * 1024;

  useEffect(() => {
    onPhaseChange?.(phase);
  }, [phase, onPhaseChange]);

  useEffect(() => {
    return () => {
      attemptRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase === 'capture') return;
    if (recognition?.status === 'error') {
      errorRef.current?.focus({ preventScroll: true });
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [phase, recognition?.status]);

  async function startTranslate() {
    if (!file) return;
    setSubmitError('');
    setEditing(false);
    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRecognition({ status: 'uploading', pct: 0 });

    const form = new FormData();
    form.append('video', file);
    form.append('scenario', scenario);
    form.append('consent', 'true');

    const isCurrent = () =>
      attemptRef.current === attempt && abortRef.current === controller;

    try {
      const recognized = await recognizeWithProgress(
        form,
        {
          onUploadProgress: (pct) => {
            if (!isCurrent()) return;
            setRecognition((previous) =>
              previous && previous.status === 'uploading' ? { status: 'uploading', pct } : previous,
            );
          },
          onUploadComplete: () => {
            if (!isCurrent()) return;
            setRecognition((previous) =>
              previous && previous.status === 'uploading' ? { status: 'processing' } : previous,
            );
          },
        },
        controller.signal,
      );
      if (!isCurrent()) return;
      abortRef.current = null;
      setRecognition(null);
      setResult(recognized);
      setText(recognized.text);
      setEditing(false);
    } catch (caught) {
      if (!isCurrent()) return;
      abortRef.current = null;
      if (isAbortError(caught)) {
        setRecognition(null);
        return;
      }
      setRecognition({ status: 'error', error: errorMessage(caught) });
    }
  }

  function cancelProcessing() {
    attemptRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setRecognition(null);
  }

  function backToCapture() {
    setRecognition(null);
    setSubmitError('');
  }

  function resetToCapture() {
    attemptRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setResult(null);
    setText('');
    setEditing(false);
    setSubmitError('');
    setFile(null);
    setRecognition(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!result || busy || !text.trim()) return;
    setBusy(true);
    setSubmitError('');
    try {
      await onSend(result, text.trim());
    } catch (caught) {
      setSubmitError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'capture') {
    const liveNotReady = config.recognition_mode === 'live' && !config.live_ready;
    return (
      <div className="mx-auto w-full max-w-6xl space-y-3">
        {intro &&
          (introContentId ? (
            <ASLSection
              contentIds={[
                introContentId,
                file ? 'instruction.translate_privacy' : 'instruction.capture',
              ]}
              sectionTitle="Recording instructions"
              contextLabel="Recording instructions"
              className="max-w-3xl"
            >
              <p className="text-lg leading-relaxed text-ink-secondary">{intro}</p>
            </ASLSection>
          ) : (
            <p className="max-w-3xl text-lg leading-relaxed text-ink-secondary">{intro}</p>
          ))}
        {liveNotReady && (
          <Alert
            tone="warning"
            title={
              <span className="inline-flex flex-wrap items-center gap-2">
                Live translation isn’t ready
                <ASLTrigger
                  contentIds={['error.live_not_ready', 'error.live_not_ready_detail']}
                  sectionTitle="Live translation isn’t ready"
                  contextLabel="Live translation availability"
                  tooltipSide="bottom"
                />
              </span>
            }
          >
            <span>
              The live translation service isn’t configured on this server yet. You can still ask
              for a human ASL interpreter at any time.
            </span>
          </Alert>
        )}
        <CaptureFlow
          maxSeconds={config.max_recording_seconds}
          maxUploadSeconds={config.max_upload_seconds}
          maxYouTubeSeconds={config.max_youtube_seconds}
          maxBytes={maxBytes}
          file={file}
          onFile={(next) => {
            setFile(next);
            setSubmitError('');
          }}
          asideExtra={
            config.recognition_mode === 'mock' ? (
              <PracticeOptions scenario={scenario} onChange={setScenario} />
            ) : undefined
          }
        >
          <div className="space-y-2">
            <Button
              size="kiosk"
              fullWidth
              disabled={!file}
              onClick={() => {
                void startTranslate();
              }}
              icon={<SendIcon className="h-5 w-5" />}
            >
              Translate video
            </Button>
            {intro && introContentId ? (
              <p className="text-center text-[15px] leading-snug text-ink-secondary">
                {file
                  ? 'Nothing is sent to reception yet. You check the text first.'
                  : 'Record or upload a video to continue.'}
              </p>
            ) : (
              <ASLSection
                contentId={file ? 'instruction.translate_privacy' : 'instruction.capture'}
                sectionTitle="Recording instructions"
                contextLabel={
                  file ? 'Privacy before sending' : 'Record or upload instructions'
                }
                align="center"
                className="justify-center"
                contentClassName="text-center"
              >
                <p className="text-center text-[15px] leading-snug text-ink-secondary">
                  {file
                    ? 'Nothing is sent to reception yet. You check the text first.'
                    : 'Record or upload a video to continue.'}
                </p>
              </ASLSection>
            )}
          </div>
        </CaptureFlow>
      </div>
    );
  }

  if (phase === 'processing' && recognition) {
    const isError = recognition.status === 'error';
    const isSending = recognition.status === 'uploading';
    return (
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center py-6">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-xl font-bold leading-tight text-ink focus:outline-none sm:text-2xl"
            >
              {isError
                ? 'Translation didn’t finish'
                : isSending
                  ? 'Sending your video'
                  : 'Translating your video'}
            </h2>
            {isError && (
              <ASLTrigger
                contentIds={[
                  'error.translation_failed',
                  'error.translation_failed_detail',
                  'error.translation_failed_next',
                ]}
                sectionTitle="Translation didn’t finish"
                contextLabel="Translation error help"
                tooltipSide="bottom"
              />
            )}
          </div>

          {isError ? (
            <div className="mt-4 space-y-4">
              <div ref={errorRef} tabIndex={-1} className="focus:outline-none">
                <Alert
                  tone="error"
                  live="alert"
                  title={<span>We couldn’t translate that video.</span>}
                >
                  {recognition.error}
                </Alert>
              </div>
              <p className="text-[15px] leading-relaxed text-ink-secondary">
                Your video is still here. Try again or go back to check it. You can also ask for a
                human ASL interpreter below.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Button
                  size="kiosk"
                  fullWidth
                  onClick={() => {
                    void startTranslate();
                  }}
                  icon={<RefreshIcon className="h-5 w-5" />}
                >
                  Try again
                </Button>
                <Button variant="secondary" size="kiosk" fullWidth onClick={backToCapture}>
                  Back to video
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {isSending ? (
                <div className="space-y-2">
                  <div
                    role="progressbar"
                    aria-label="Video upload progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={recognition.pct}
                    className="h-2.5 w-full overflow-hidden rounded-full bg-sage"
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-200"
                      style={{ width: `${recognition.pct}%` }}
                    />
                  </div>
                  <p className="text-sm font-medium text-ink-secondary">
                    {recognition.pct}% sent
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div
                    role="progressbar"
                    aria-label="Translation in progress"
                    className="h-2.5 w-full overflow-hidden rounded-full bg-sage"
                  >
                    <div className="h-full w-1/2 rounded-full bg-primary motion-safe:animate-pulse-soft" />
                  </div>
                  <p
                    role="status"
                    className="flex items-center gap-2 text-sm font-medium leading-snug text-ink-secondary"
                  >
                    <Spinner className="h-4 w-4 shrink-0 text-primary" />
                    This can take a moment. Cancel to return to your video.
                  </p>
                </div>
              )}
              <Button variant="secondary" size="kiosk" fullWidth onClick={cancelProcessing}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (phase === 'review' && result) {
    const noReliableText = result.uncertain || !result.text.trim();
    const canGenerateAsl =
      !noReliableText && config.avatar_mode === 'live' && config.avatar_ready;
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <div className="grid gap-4 md:grid-cols-2 md:items-start">
          <section
            aria-labelledby="original-video-heading"
            className="rounded-2xl border border-line bg-surface p-3 shadow-sm"
          >
            <div className="flex min-h-11 items-start justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-1.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sage text-ink-secondary"
                  aria-hidden="true"
                >
                  <VideoIcon className="h-4 w-4" />
                </span>
                <h2
                  id="original-video-heading"
                  className="text-sm font-bold leading-snug text-ink"
                >
                  Original video
                </h2>
              </div>
              {file && (
                <span className="min-w-0 max-w-[50%] truncate pt-2 text-xs font-medium text-ink-muted">
                  {file.name}
                </span>
              )}
            </div>
            {previewUrl ? (
              <OriginalReviewVideo src={previewUrl} />
            ) : (
              <div className="mt-2.5 flex aspect-video w-full items-center justify-center rounded-xl border border-line bg-canvas p-4 text-sm text-ink-muted">
                Video preview unavailable.
              </div>
            )}
          </section>

          <section
            aria-labelledby="review-heading"
          className="rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5"
        >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h2
                  id="review-heading"
                  ref={headingRef}
                  tabIndex={-1}
                  className="text-xl font-bold leading-tight text-ink focus:outline-none sm:text-2xl"
                >
                  Check your message
                </h2>
                <ASLTrigger
                  contentIds={
                    noReliableText
                      ? [
                          'confirm.check_message',
                          'error.recognition_unclear',
                          'error.recognition_unclear_detail',
                          'error.recognition_unclear_next',
                        ]
                      : canGenerateAsl
  ? [
      'confirm.check_message',
      'instruction.review_compare',
      'instruction.review_asl_playback',
    ]
  : [
      'confirm.check_message',
      'instruction.review_compare',
    ]
                  }
                  sectionTitle="Check your message"
                  contextLabel={
                    noReliableText
                      ? 'Check your message and unclear recognition help'
                      : 'Check your message'
                  }
                  tooltipSide="bottom"
                />
              </div>
              <p
                className={cn(
                  'inline-flex rounded-full border px-3 py-1 text-sm font-semibold',
                  result.mode === 'mock'
                    ? 'border-line bg-sage-soft text-ink-secondary'
                    : 'border-primary/25 bg-primary-soft text-primary',
                )}
              >
                {MODE_COPY[result.mode]}
              </p>
            </div>

            {noReliableText ? (
              <div className="mt-4 space-y-4">
                <Alert
                  tone="warning"
                  title={<span>We’re not sure what you signed.</span>}
                >
                  <span>
                    The translation didn’t come back clearly, so nothing can be sent yet. Record
                    again with your face and hands inside the guide, or ask for a human ASL
                    interpreter below.
                  </span>
                </Alert>
                <Button
                  size="kiosk"
                  fullWidth
                  onClick={resetToCapture}
                  icon={<CameraIcon className="h-5 w-5" />}
                >
                  Record again
                </Button>
                <p className="text-center text-sm leading-snug text-ink-muted">
                  You can also use a different video or ask for an interpreter.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                {editing ? (
                  <div className="space-y-2">
                    <Field
                      htmlFor="translation-text"
                      label="Edit your message"
                      hint="Edit any words that are wrong. This is exactly what reception will see."
                    >
                      <textarea
                        id="translation-text"
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        maxLength={2000}
                        rows={5}
                        disabled={busy}
                        autoFocus
                        className={cn(
                          textareaClasses,
                          'min-h-36 border-line bg-canvas text-lg leading-relaxed',
                        )}
                      />
                    </Field>
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={busy}
                      onClick={() => setEditing(false)}
                    >
                      Done editing
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl border-2 border-line bg-canvas p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                        Translation preview
                      </p>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => setEditing(true)}
                      >
                        Edit text
                      </Button>
                    </div>
                    <p className="mt-2 whitespace-pre-line break-words text-lg font-semibold leading-snug text-ink sm:text-xl">
                      {text}
                    </p>
                  </div>
                )}

                {canGenerateAsl && (
                  <div className="flex items-center gap-3 rounded-xl bg-sage-soft p-3">
                    <ASLTrigger
                      key={result.recognition_id}
                      sectionTitle="ASL translation"
                      contextLabel="Play recognized text in ASL"
                      requestSource={async (signal) => {
                        const blob = await generateReviewAslPlayback(
                          result.recognition_id,
                          result.recognition_token,
                          signal,
                        );

                        return {
                          url: URL.createObjectURL(blob),
                          revoke: true,
                          caption: result.text,
                          title: 'ASL translation',
                          label: `ASL translation of recognized text: ${result.text}`,
                          badge: 'AI-generated · Unreviewed',
                          badgeTone: 'info',
                        };
                      }}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">
                        {text === result.text
                          ? 'ASL playback'
                          : 'ASL playback of original translation'}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-ink-muted">
                        AI-generated signing does not verify your
                        translation.
                      </p>
                      {text !== result.text && (
                        <p className="mt-1 text-xs text-ink-secondary">
                          Playback does not include your edits.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {submitError && (
                  <Alert
                    tone="error"
                    live="alert"
                    title={
                      <span className="inline-flex flex-wrap items-center gap-2">
                        Couldn’t send your message
                        <ASLTrigger
                          contentId="error.send_failed"
                          sectionTitle="Couldn’t send your message"
                          contextLabel="Send failed error"
                        />
                      </span>
                    }
                  >
                    {submitError}
                  </Alert>
                )}

                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <Button
                    type="submit"
                    size="kiosk"
                    fullWidth
                    disabled={!text.trim() || busy}
                    icon={busy ? <Spinner className="h-5 w-5" /> : <SendIcon className="h-5 w-5" />}
                  >
                    {busy ? 'Sending…' : 'Yes, confirm and send'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="kiosk"
                    disabled={busy}
                    onClick={resetToCapture}
                    icon={<CameraIcon className="h-5 w-5" />}
                  >
                    Record again
                  </Button>
                </div>
                <ASLSection
                  contentIds={['confirm.send', 'instruction.review_confirm']}
                  sectionTitle="Confirm and send"
                  contextLabel="Confirm and send your message"
                >
                  <p className="flex items-start gap-2 text-sm leading-snug text-ink-muted">
                    <UploadIcon className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Nothing is sent to reception until you press{' '}
                      <strong className="font-semibold text-ink">Yes, confirm and send</strong>.
                    </span>
                  </p>
                </ASLSection>
              </form>
            )}
          </section>
        </div>
      </div>
    );
  }

  return null;
}
