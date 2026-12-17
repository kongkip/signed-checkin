import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  api,
  clearPatientSession,
  loadPatientSession,
  REPLIES,
  savePatientSession,
  type AppConfig,
  type CreatedTicket,
  type RecognitionResult,
  type StaffMe,
  type Ticket,
  type TicketFeedback,
  type TicketMessage,
} from './api';

type Tab = 'patient' | 'staff';
type PatientStep = 0 | 1 | 2 | 3;
type Scenario = 'appointment' | 'referral' | 'unclear';
type Rating = '' | 'good' | 'bad';

const DEFAULT_CONFIG: AppConfig = {
  recognition_mode: 'mock',
  live_ready: true,
  avatar_mode: 'mock',
  avatar_ready: false,
  max_video_mb: 30,
  max_recording_seconds: 15,
  retention_days: 7,
  patient_session_hours: 24,
};

const ACCEPTED_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorStatus(error: unknown): number | undefined {
  return error instanceof Error ? (error as Error & { status?: number }).status : undefined;
}

function stripPatientSecret(created: CreatedTicket): Ticket {
  const { patient_token: _token, patient_token_expires: _expires, ...ticket } = created;
  return ticket;
}

function modeLabel(mode: Ticket['mode']): string {
  if (mode === 'live') return 'Live AI translation';
  if (mode === 'mock') return 'Simulated translation';
  return 'Human interpreter requested';
}

function feedbackStatusLabel(item: TicketFeedback): string {
  if (item.sent_to_provider) return 'Sent to Sign-Speak';
  if (item.provider_status === 'failed') return 'Saved locally; provider did not accept';
  if (item.provider_status === 'local_only') return 'Saved locally (mock mode)';
  return item.provider_status || 'Saved locally';
}

function FeedbackList({ items }: { items: TicketFeedback[] }) {
  if (items.length === 0) return null;
  return (
    <div className="feedback-summary">
      <h4>Feedback</h4>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.rating === 'good' ? 'Accurate' : 'Needs correction'}</strong>
            {' · '}
            {feedbackStatusLabel(item)}
            {item.correction && <span> · Correction: {item.correction}</span>}
            {item.comment && <span> · Note: {item.comment}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Capture({
  maxSeconds,
  maxBytes,
  onFile,
}: {
  maxSeconds: number;
  maxBytes: number;
  onFile: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timeoutRef = useRef<number | undefined>(undefined);
  const tickRef = useRef<number | undefined>(undefined);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');

  const supported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia;

  function clearTimers() {
    window.clearTimeout(timeoutRef.current);
    window.clearInterval(tickRef.current);
  }

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  useEffect(() => {
    return () => {
      clearTimers();
      const recorder = recorderRef.current;
      if (recorder && recorder.state === 'recording') {
        recorder.onstop = null;
        recorder.stop();
      }
      stopTracks();
    };
  }, []);

  function normalizeFile(input: File): File | null {
    const baseType = (input.type || '').split(';')[0].toLowerCase();
    if (ACCEPTED_TYPES.includes(baseType)) return input;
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

  function acceptFile(input: File) {
    setError('');
    const normalized = normalizeFile(input);
    if (!normalized) {
      setError('Choose an MP4, WebM or MOV video.');
      return;
    }
    if (normalized.size <= 0) {
      setError('That video file is empty.');
      return;
    }
    if (normalized.size > maxBytes) {
      setError(`Video exceeds ${Math.round(maxBytes / (1024 * 1024))} MB.`);
      return;
    }
    onFile(normalized);
  }

  function stopRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }

  async function startRecording() {
    setError('');
    if (!supported) {
      setError('Camera recording is not supported in this browser. Upload a video instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // Some browsers require a user gesture; recording still proceeds.
        }
      }
      const candidates = [
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const mimeType = candidates.find((item) => MediaRecorder.isTypeSupported(item)) || '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearTimers();
        stopTracks();
        setRecording(false);
        setElapsed(0);
        setError('Recording failed. Please try again or upload a video.');
      };
      recorder.onstop = () => {
        clearTimers();
        stopTracks();
        setRecording(false);
        setElapsed(0);
        const rawType = (recorder.mimeType || mimeType || 'video/webm').split(';')[0].toLowerCase();
        const finalType =
          rawType === 'video/mp4'
            ? 'video/mp4'
            : rawType === 'video/quicktime'
              ? 'video/quicktime'
              : 'video/webm';
        const blob = new Blob(chunksRef.current, { type: finalType });
        chunksRef.current = [];
        if (!blob.size) {
          setError('Recording was empty. Please try again.');
          return;
        }
        const extension =
          finalType === 'video/mp4' ? 'mp4' : finalType === 'video/quicktime' ? 'mov' : 'webm';
        onFile(new File([blob], `recording.${extension}`, { type: finalType }));
      };

      recorder.start(1000);
      setRecording(true);
      setElapsed(0);
      const startedAt = Date.now();
      tickRef.current = window.setInterval(() => {
        setElapsed(Math.min(maxSeconds, Math.floor((Date.now() - startedAt) / 1000)));
      }, 250);
      timeoutRef.current = window.setTimeout(stopRecording, maxSeconds * 1000);
    } catch (caught) {
      clearTimers();
      stopTracks();
      setRecording(false);
      const name = caught instanceof DOMException ? caught.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('Camera permission was denied. Allow camera access or upload a video instead.');
      } else if (name === 'NotFoundError') {
        setError('No camera was found. Upload a video instead.');
      } else {
        setError('Camera unavailable. Upload a video instead.');
      }
    }
  }

  return (
    <div className="capture-panel">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className={recording ? 'camera-live' : 'hidden'}
        aria-label="Live camera preview"
      />
      {recording && (
        <p className="recording-status" role="status" aria-live="polite">
          Recording {elapsed}s of {maxSeconds}s max. Keep face, hands and upper body in view.
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className={recording ? 'danger-button' : ''}
          onClick={recording ? stopRecording : startRecording}
          disabled={!supported && !recording}
        >
          {recording ? 'Stop recording' : `Record ASL (up to ${maxSeconds} seconds)`}
        </button>
        <label className="upload-button">
          <span>{recording ? 'Upload disabled while recording' : 'Upload existing video'}</span>
          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
            disabled={recording}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) acceptFile(selected);
            }}
          />
        </label>
      </div>
      {!supported && (
        <p className="hint">Camera recording is unavailable in this browser; upload a video instead.</p>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function FeedbackForm({
  ticket,
  patientToken,
  onUpdated,
}: {
  ticket: Ticket;
  patientToken: string;
  onUpdated: () => Promise<void>;
}) {
  const live = ticket.mode === 'live';
  const [segmentId, setSegmentId] = useState(() => ticket.segments[0]?.id ?? '');
  const [rating, setRating] = useState<Rating>('');
  const [correction, setCorrection] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!ticket.feedback_available) return null;
  if (live && ticket.segments.length === 0) {
    return (
      <div className="feedback-card">
        <h3>Feedback</h3>
        <p className="hint">No recognized segments were returned, so provider feedback is unavailable.</p>
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!rating) {
      setError('Choose whether the translation was accurate.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await api<TicketFeedback>(`queue/${ticket.id}/feedback/`, {
        method: 'POST',
        patientToken,
        body: {
          segment_id: live ? segmentId : '',
          rating,
          correction,
          comment,
        },
      });
      setNotice(response.message ?? 'Feedback saved.');
      setRating('');
      setCorrection('');
      setComment('');
      await onUpdated();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="feedback-card">
      <h3>Was the translation accurate?</h3>
      <p className="hint">
        {live
          ? 'Your explicit feedback is sent to Sign-Speak for the recognized segment. Do not include real patient details.'
          : 'Mock mode saves feedback locally only. It is not sent to a provider.'}
      </p>
      <form onSubmit={submit}>
        {live && (
          <label>
            Recognized segment
            <select value={segmentId} onChange={(event) => setSegmentId(event.target.value)}>
              {ticket.segments.map((segment) => (
                <option key={segment.id} value={segment.id}>
                  {segment.text || '(empty segment)'}
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset className="choice-group">
          <legend>Accuracy</legend>
          <label className="choice">
            <input
              type="radio"
              name="rating"
              value="good"
              checked={rating === 'good'}
              onChange={() => setRating('good')}
            />
            <span>Accurate</span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="rating"
              value="bad"
              checked={rating === 'bad'}
              onChange={() => setRating('bad')}
            />
            <span>Needs correction</span>
          </label>
        </fieldset>
        <label>
          Optional correction — what should it say?
          <textarea
            value={correction}
            onChange={(event) => setCorrection(event.target.value)}
            maxLength={2000}
            rows={3}
          />
        </label>
        <label>
          Optional note (for example, hands left the frame)
          <textarea
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            maxLength={2000}
            rows={2}
          />
        </label>
        <button type="submit" disabled={busy || !rating}>
          {busy ? 'Saving feedback…' : 'Send feedback'}
        </button>
      </form>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      <FeedbackList items={ticket.feedback} />
    </div>
  );
}

function ReplyAvatar({
  ticket,
  patientToken,
  sessionExpired,
}: {
  ticket: Ticket;
  patientToken: string;
  sessionExpired: boolean;
}) {
  const avatar = ticket.avatar;
  const status = avatar?.status ?? 'none';
  const videoUrl = avatar?.video_url ?? null;
  const generatedAt = avatar?.generated_at ?? '';
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setBlobUrl('');
    setError('');
    if (status !== 'ready' || !videoUrl || sessionExpired) {
      setLoading(false);
      return;
    }
    let active = true;
    let objectUrl = '';
    setLoading(true);
    fetch(videoUrl, {
      headers: patientToken ? { 'X-Patient-Token': patientToken } : {},
      credentials: 'same-origin',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Avatar video request failed');
        const blob = await response.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError('Could not load the ASL video. The text reply is still shown.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [status, videoUrl, generatedAt, patientToken, sessionExpired]);

  if (status === 'pending') {
    return (
      <p className="hint" role="status">
        Preparing the ASL avatar reply video… The text reply is still shown below.
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <p className="hint" role="status">
        ASL avatar video is unavailable right now. The text reply below is still shown.
      </p>
    );
  }
  if (status === 'disabled') {
    return (
      <p className="hint">
        ASL avatar replies are disabled in mock mode; the text reply below is shown.
      </p>
    );
  }
  if (status !== 'ready' || !videoUrl) return null;

  return (
    <div className="avatar-reply-card" role="region" aria-label="Reception reply in ASL">
      <h3>Reception reply in ASL</h3>
      {loading && (
        <p className="hint" role="status">
          Loading ASL avatar video…
        </p>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {blobUrl && (
        <video
          key={blobUrl}
          className="avatar-video"
          src={blobUrl}
          controls
          autoPlay
          muted
          playsInline
          aria-label={`ASL avatar signing: ${avatar?.caption || ticket.reply}`}
        >
          Your browser cannot play the ASL avatar video. The text reply is shown below.
        </video>
      )}
      <p className="hint">
        AI-generated signing avatar. Avatar signing quality is unverified; the text reply below
        remains the fallback.
      </p>
    </div>
  );
}

function formatMessageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function messageLabel(message: TicketMessage, viewer: 'patient' | 'staff'): string {
  if (message.sender === 'staff') return 'Reception';
  const who = viewer === 'patient' ? 'You' : 'Patient';
  if (message.source === 'escalation') return `${who} · human interpreter requested`;
  if (message.source === 'asl') {
    return `${who} · ASL reply (${message.mode === 'live' ? 'live AI translation' : 'simulated translation'})`;
  }
  return `${who} · typed reply`;
}

function MessageThread({
  messages,
  viewer,
}: {
  messages: TicketMessage[] | undefined;
  viewer: 'patient' | 'staff';
}) {
  const items = messages ?? [];
  if (items.length === 0) return null;
  return (
    <div className="message-thread">
      <h3>{viewer === 'patient' ? 'Conversation with reception' : 'Conversation history'}</h3>
      <ol>
        {items.map((message) => {
          const time = formatMessageTime(message.created_at);
          return (
            <li
              key={message.id}
              className={`message-item message-${message.sender}${
                message.source === 'escalation' ? ' message-escalation' : ''
              }`}
            >
              <p className="message-meta">
                <strong>{messageLabel(message, viewer)}</strong>
                {time && <span> · {time}</span>}
              </p>
              <p className="message-text">{message.text}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PatientReplyComposer({
  ticket,
  patientToken,
  config,
  sessionExpired,
  onUpdated,
}: {
  ticket: Ticket;
  patientToken: string;
  config: AppConfig;
  sessionExpired: boolean;
  onUpdated: (fresh: Ticket) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showAsl, setShowAsl] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [scenario, setScenario] = useState<Scenario>('appointment');
  const [result, setResult] = useState<RecognitionResult | null>(null);
  const [replyText, setReplyText] = useState('');
  const maxBytes = config.max_video_mb * 1024 * 1024;

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function postMessage(payload: object, successMessage: string): Promise<boolean> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const fresh = await api<Ticket>(`queue/${ticket.id}/messages/`, {
        method: 'POST',
        patientToken,
        body: payload,
      });
      onUpdated(fresh);
      setNotice(successMessage);
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendTyped(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) {
      setError('Type a reply before sending.');
      return;
    }
    const sent = await postMessage({ source: 'typed', text }, 'Reply sent to reception.');
    if (sent) setText('');
  }

  async function translateReply() {
    if (config.recognition_mode === 'live' && !file) {
      setError('Record or upload a video before translating.');
      return;
    }
    setRecognizing(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      if (file) form.append('video', file);
      form.append('scenario', scenario);
      form.append('consent', 'true');
      const recognized = await api<RecognitionResult>('recognize/', {
        method: 'POST',
        body: form,
      });
      setResult(recognized);
      setReplyText(recognized.text);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRecognizing(false);
    }
  }

  async function sendAsl() {
    if (!result) return;
    const sent = await postMessage(
      {
        source: 'asl',
        text: replyText,
        confirmed: true,
        recognition_id: result.recognition_id,
        recognition_token: result.recognition_token,
      },
      'ASL reply sent to reception.',
    );
    if (sent) {
      setResult(null);
      setReplyText('');
      setFile(null);
      setShowAsl(false);
    }
  }

  async function escalate() {
    await postMessage({ source: 'escalation' }, 'Reception has been asked for a human ASL interpreter.');
  }

  const disabled = busy || sessionExpired;

  return (
    <div className="reply-card">
      <h3>Reply to reception</h3>
      <p className="hint">
        Use synthetic details only. Replies appear in the reception queue and are not sent to the
        ASL avatar service.
      </p>
      {sessionExpired && (
        <p className="warning" role="alert">
          Your patient session expired. You cannot send another reply; start a new check-in.
        </p>
      )}
      {notice && (
        <p className="notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}

      <form onSubmit={sendTyped}>
        <label>
          Type a reply
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={2000}
            rows={3}
            disabled={disabled}
          />
        </label>
        <button type="submit" disabled={disabled || !text.trim()}>
          {busy ? 'Sending…' : 'Send reply'}
        </button>
      </form>

      <button
        type="button"
        className="secondary-button"
        aria-expanded={showAsl}
        aria-controls={`asl-reply-${ticket.id}`}
        onClick={() => setShowAsl((value) => !value)}
      >
        {showAsl ? 'Hide ASL reply' : 'Reply with ASL video'}
      </button>

      {showAsl && (
        <div className="asl-reply-panel" id={`asl-reply-${ticket.id}`}>
          {config.recognition_mode === 'live' && !config.live_ready && (
            <p className="warning" role="alert">
              Live mode is enabled but the server API key is not configured. Recognition will fail;
              you can still type a reply or request a human interpreter.
            </p>
          )}
          {!result && (
            <>
              <p className="hint">
                {config.recognition_mode === 'live'
                  ? 'Live mode: the reply video is sent to Sign-Speak for recognition. Accuracy is unverified; review the text before sending.'
                  : 'Mock mode: no video leaves this device and no real recognition runs. Choose a simulated scenario below, then review the text before sending.'}
              </p>
              <Capture
                maxSeconds={config.max_recording_seconds}
                maxBytes={maxBytes}
                onFile={(selected) => {
                  setFile(selected);
                  setResult(null);
                  setError('');
                }}
              />
              {previewUrl && file && (
                <div className="preview-panel">
                  <video
                    key={previewUrl}
                    src={previewUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="camera-preview"
                  >
                    Your browser cannot play this video preview.
                  </video>
                  <p className="file-meta">
                    {file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB
                  </p>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setFile(null)}
                  >
                    Remove video
                  </button>
                </div>
              )}
              {config.recognition_mode === 'mock' && (
                <label>
                  Mock scenario
                  <select
                    value={scenario}
                    onChange={(event) => setScenario(event.target.value as Scenario)}
                  >
                    <option value="appointment">Appointment</option>
                    <option value="referral">Changed referral</option>
                    <option value="unclear">Uncertain result</option>
                  </select>
                </label>
              )}
              <button
                type="button"
                disabled={disabled || recognizing}
                onClick={translateReply}
              >
                {recognizing
                  ? 'Translating…'
                  : config.recognition_mode === 'live'
                    ? 'Translate ASL reply'
                    : 'Run mock translation'}
              </button>
            </>
          )}
          {result && (
            <div className="asl-review-panel">
              <p className="mode-line">
                <span className="badge">
                  {result.mode === 'mock' ? 'Simulated translation' : 'Live AI translation'}
                </span>{' '}
                Accuracy unverified.
              </p>
              {result.confidence !== null && (
                <p className="hint">
                  Provider-reported relative score: {result.confidence.toFixed(2)} (a relative
                  score, not a probability).
                </p>
              )}
              {result.uncertain && (
                <p className="warning" role="alert">
                  No reliable text was returned. Try again, type a reply, or request a human
                  interpreter.
                </p>
              )}
              <label>
                Review or correct your reply
                <textarea
                  value={replyText}
                  onChange={(event) => setReplyText(event.target.value)}
                  maxLength={2000}
                  rows={4}
                  disabled={disabled}
                />
              </label>
              <div className="button-row">
                <button
                  type="button"
                  disabled={disabled || !replyText.trim() || result.uncertain}
                  onClick={sendAsl}
                >
                  {busy ? 'Sending…' : 'Send ASL reply'}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={disabled || busy}
                  onClick={() => {
                    setResult(null);
                    setReplyText('');
                    setError('');
                  }}
                >
                  Try another video
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <button type="button" className="human" disabled={disabled} onClick={escalate}>
        Request a human ASL interpreter now
      </button>
    </div>
  );
}

function PatientKiosk({ config }: { config: AppConfig }) {
  const [restored] = useState(() => loadPatientSession());
  const [step, setStep] = useState<PatientStep>(restored ? 3 : 0);
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [scenario, setScenario] = useState<Scenario>('appointment');
  const [result, setResult] = useState<RecognitionResult | null>(null);
  const [text, setText] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(restored?.ticket ?? null);
  const [patientToken, setPatientToken] = useState(restored?.patientToken ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);

  const maxBytes = config.max_video_mb * 1024 * 1024;

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (step !== 3 || !ticket || !patientToken || sessionExpired) return;
    let active = true;
    const ticketId = ticket.id;

    async function refresh() {
      try {
        const fresh = await api<Ticket>(`queue/${ticketId}/`, { patientToken });
        if (!active) return;
        setTicket(fresh);
        savePatientSession({ ticketId, patientToken, ticket: fresh });
      } catch (caught) {
        if (!active) return;
        if (errorStatus(caught) === 403) {
          setSessionExpired(true);
          clearPatientSession();
        } else {
          setError('Could not refresh reception status. Your request is still saved.');
        }
      }
    }

    refresh();
    const id = window.setInterval(refresh, 2500);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [step, ticket?.id, patientToken, sessionExpired]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function applyTicket(fresh: Ticket) {
    setTicket(fresh);
    savePatientSession({ ticketId: fresh.id, patientToken, ticket: fresh });
  }

  async function refreshTicket() {
    if (!ticket || !patientToken) return;
    const fresh = await api<Ticket>(`queue/${ticket.id}/`, { patientToken });
    applyTicket(fresh);
  }

  function translateRecording() {
    return run(async () => {
      if (config.recognition_mode === 'live' && !file) {
        setError('Record or upload a video before translating.');
        return;
      }
      const form = new FormData();
      if (file) form.append('video', file);
      form.append('scenario', scenario);
      form.append('consent', 'true');
      const recognized = await api<RecognitionResult>('recognize/', {
        method: 'POST',
        body: form,
      });
      setResult(recognized);
      setText(recognized.text);
      setStep(2);
    });
  }

  function submit(confirmed: boolean) {
    return run(async () => {
      if (!consent) {
        setError('Please review and agree to the demo notice first.');
        return;
      }
      if (confirmed && !result) {
        setError('Translate a video before confirming text.');
        return;
      }
      const body = confirmed
        ? {
            code,
            confirmed: true,
            text,
            consent: true,
            recognition_id: result?.recognition_id,
            recognition_token: result?.recognition_token,
          }
        : { code, confirmed: false, text: '', consent: true };
      const created = await api<CreatedTicket>('queue/', { method: 'POST', body });
      const ticketData = stripPatientSecret(created);
      setTicket(ticketData);
      setPatientToken(created.patient_token);
      savePatientSession({
        ticketId: ticketData.id,
        patientToken: created.patient_token,
        ticket: ticketData,
      });
      setSessionExpired(false);
      setFile(null);
      setStep(3);
    });
  }

  function resetCheckIn() {
    clearPatientSession();
    setStep(0);
    setCode('');
    setConsent(false);
    setFile(null);
    setPreviewUrl('');
    setScenario('appointment');
    setResult(null);
    setText('');
    setTicket(null);
    setPatientToken('');
    setError('');
    setSessionExpired(false);
  }

  return (
    <section aria-label="Patient kiosk">
      <div aria-live="assertive">
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </div>

      {step === 0 && (
        <>
          <p className="step-label">STEP 1 OF 3 · WELCOME</p>
          <h2>Welcome to the clinic</h2>
          <p>
            Use this kiosk for synthetic administrative check-in examples only. Do not enter real
            patient information or use for medical or emergency requests.
          </p>
          <label>
            Appointment code (optional)
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              maxLength={80}
              autoComplete="off"
            />
          </label>
          <label className="consent-label">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>
              I understand this is a local demo and agree to share this synthetic request with
              reception.
            </span>
          </label>
          <p className="hint">
            A human ASL interpreter can be requested at any step. Nothing is sent automatically
            until you choose to send it.
          </p>
          <button type="button" onClick={() => setStep(1)} disabled={!consent}>
            Continue with ASL
          </button>
        </>
      )}

      {step === 1 && (
        <>
          <p className="step-label">STEP 2 OF 3 · CAPTURE</p>
          <h2>Sign your request</h2>
          <p>Keep your face, hands and upper body visible. Use fictional administrative requests only.</p>
          {config.recognition_mode === 'live' && !config.live_ready && (
            <p className="warning" role="alert">
              Live mode is enabled but the server API key is not configured. Recognition will fail;
              you can still request a human interpreter directly.
            </p>
          )}
          {config.recognition_mode === 'live' ? (
            <p className="hint">
              Live mode: this synthetic video is sent to Sign-Speak for ASL recognition. Accuracy is
              unverified; review the text before sending.
            </p>
          ) : (
            <p className="hint">
              Mock mode: no video leaves this device and no real recognition runs. Choose a simulated
              scenario below, or record/upload to test the video flow.
            </p>
          )}
          <Capture
            maxSeconds={config.max_recording_seconds}
            maxBytes={maxBytes}
            onFile={(selected) => {
              setFile(selected);
              setError('');
            }}
          />
          {previewUrl && file && (
            <div className="preview-panel">
              <video
                key={previewUrl}
                src={previewUrl}
                controls
                playsInline
                preload="metadata"
                className="camera-preview"
              >
                Your browser cannot play this video preview.
              </video>
              <p className="file-meta">
                {file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB
              </p>
              <button type="button" className="secondary-button" onClick={() => setFile(null)}>
                Remove video
              </button>
            </div>
          )}
          {config.recognition_mode === 'mock' && (
            <label>
              Mock scenario
              <select
                value={scenario}
                onChange={(event) => setScenario(event.target.value as Scenario)}
              >
                <option value="appointment">Appointment</option>
                <option value="referral">Changed referral</option>
                <option value="unclear">Uncertain result</option>
              </select>
            </label>
          )}
          <button type="button" disabled={busy} onClick={translateRecording}>
            {busy ? 'Translating…' : config.recognition_mode === 'live' ? 'Translate video' : 'Run mock translation'}
          </button>
        </>
      )}

      {step === 2 && result && (
        <>
          <p className="step-label">STEP 3 OF 3 · REVIEW</p>
          <h2>Is this what you meant?</h2>
          <p className="mode-line">
            <span className="badge">{result.mode === 'mock' ? 'Simulated translation' : 'Live AI translation'}</span>{' '}
            Accuracy unverified.
          </p>
          {result.confidence !== null && (
            <p className="hint">
              Provider-reported relative score: {result.confidence.toFixed(2)} (a relative score, not
              a probability).
            </p>
          )}
          {result.uncertain && (
            <p className="warning" role="alert">
              No reliable text was returned. Try again or request a human interpreter below.
            </p>
          )}
          <label>
            Review or correct the text
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={2000}
              rows={4}
            />
          </label>
          <div className="button-row">
            <button
              type="button"
              disabled={busy || !text.trim() || result.uncertain}
              onClick={() => submit(true)}
            >
              Confirm and send
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => {
                setResult(null);
                setError('');
                setStep(1);
              }}
            >
              Try again
            </button>
          </div>
        </>
      )}

      {step === 3 && ticket && (
        <>
          <p className="step-label">REQUEST SENT</p>
          <h2>Your request is with reception</h2>
          <p>
            Reference: <strong>{ticket.id.slice(0, 8)}</strong>
          </p>
          <ReplyAvatar ticket={ticket} patientToken={patientToken} sessionExpired={sessionExpired} />
          <p className="notice" role="status" aria-live="polite">
            {ticket.reply}
          </p>
          <p className="hint">
            Status: {ticket.status}. An interpreter has been requested, not connected. A human will
            follow up through reception.
          </p>
          {sessionExpired && (
            <p className="warning" role="alert">
              Your patient session expired. Status refresh is paused, and replies are disabled;
              start a new check-in to send another request.
            </p>
          )}
          <MessageThread messages={ticket.messages} viewer="patient" />
          <PatientReplyComposer
            ticket={ticket}
            patientToken={patientToken}
            config={config}
            sessionExpired={sessionExpired}
            onUpdated={applyTicket}
          />
          <h3>What you sent</h3>
          <p className="ticket-text">{ticket.text}</p>
          <p className="hint">
            {ticket.confirmed ? 'Patient-confirmed text' : 'No AI translation shared'} ·{' '}
            {modeLabel(ticket.mode)}
          </p>
          {!sessionExpired && (
            <FeedbackForm ticket={ticket} patientToken={patientToken} onUpdated={refreshTicket} />
          )}
          <button type="button" className="secondary-button" onClick={resetCheckIn}>
            New check-in
          </button>
        </>
      )}

      {step !== 3 && (
        <button
          type="button"
          className="human"
          disabled={busy || !consent}
          onClick={() => submit(false)}
        >
          {busy ? 'Sending…' : 'Request a human ASL interpreter directly'}
        </button>
      )}
      {step !== 3 && !consent && (
        <p className="hint">Agree to the demo notice above to continue or request a human interpreter.</p>
      )}
    </section>
  );
}

function LoginForm({ onLogin }: { onLogin: (username: string, password: string) => Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onLogin(username, password);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Staff sign in">
      <p className="step-label">STAFF ACCESS</p>
      <h2>Reception sign in</h2>
      <p className="hint">
        Staff accounts are seeded locally from STAFF_USERNAME and STAFF_PASSWORD. Reception requests
        are not visible without a staff session.
      </p>
      <form onSubmit={submit}>
        <label>
          Username
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function avatarStatusLabel(ticket: Ticket): string {
  const status = ticket.avatar?.status ?? 'none';
  if (status === 'ready') return 'video ready';
  if (status === 'pending') return 'preparing video';
  if (status === 'failed') return 'unavailable; patient sees the text reply';
  if (status === 'disabled') return 'disabled in mock mode; patient sees the text reply';
  return '';
}

function TicketCard({
  ticket,
  onReply,
}: {
  ticket: Ticket;
  onReply: (ticketId: string, reply: string) => Promise<void>;
}) {
  const [reply, setReply] = useState(REPLIES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectId = `reply-${ticket.id}`;

  async function sendReply() {
    setBusy(true);
    setError('');
    try {
      await onReply(ticket.id, reply);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="ticket-card" aria-labelledby={`ticket-title-${ticket.id}`}>
      <p className="ticket-meta">
        <span className="badge">{ticket.status}</span>
        <span>Ref {ticket.id.slice(0, 8)}</span>
        <span className="badge secondary">{modeLabel(ticket.mode)}</span>
      </p>
      <h3 id={`ticket-title-${ticket.id}`}>{ticket.code || 'Anonymous visitor'}</h3>
      <strong>{ticket.confirmed ? 'Patient-confirmed text' : 'ASL interpreter requested'}</strong>
      <p className={ticket.confirmed ? 'ticket-text' : 'notice'}>{ticket.text}</p>
      {ticket.confirmed && ticket.original_text && ticket.original_text !== ticket.text && (
        <p className="hint">Original translation: {ticket.original_text}</p>
      )}
      <p className="hint">
        {ticket.confirmed ? 'Confirmed by the patient before sending.' : 'No AI translation shared.'}
      </p>
      <MessageThread messages={ticket.messages} viewer="staff" />
      <FeedbackList items={ticket.feedback} />
      <div className="field-group">
        <label htmlFor={selectId}>Reply to patient</label>
        <select id={selectId} value={reply} onChange={(event) => setReply(event.target.value)}>
          {REPLIES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <button type="button" disabled={busy} onClick={sendReply}>
          {busy ? 'Sending…' : 'Send update'}
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <p className="notice" aria-live="polite">
        Current reply: {ticket.reply}
      </p>
      {ticket.avatar && ticket.avatar.status !== 'none' && (
        <p className="hint">ASL reply: {avatarStatusLabel(ticket)}</p>
      )}
    </article>
  );
}

function StaffPanel() {
  const [authChecked, setAuthChecked] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [queue, setQueue] = useState<Ticket[]>([]);
  const [pollError, setPollError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    api<StaffMe>('auth/me/')
      .then((me) => {
        if (!active) return;
        if (me.authenticated && me.staff && me.username) setUsername(me.username);
        setAuthChecked(true);
      })
      .catch(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!username) return;
    let active = true;

    async function refresh() {
      try {
        const items = await api<Ticket[]>('queue/');
        if (!active) return;
        setQueue(items);
        setPollError('');
      } catch (caught) {
        if (!active) return;
        if (errorStatus(caught) === 403) {
          setUsername(null);
          setQueue([]);
          setPollError('Staff session expired. Please sign in again.');
        } else {
          setPollError('Could not refresh reception requests.');
        }
      }
    }

    refresh();
    const id = window.setInterval(refresh, 2500);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [username]);

  async function login(name: string, password: string) {
    const response = await api<{ username: string }>('auth/login/', {
      method: 'POST',
      body: { username: name, password },
    });
    setPollError('');
    setUsername(response.username);
  }

  async function logout() {
    setLoggingOut(true);
    try {
      await api('auth/logout/', { method: 'POST' });
    } finally {
      setUsername(null);
      setQueue([]);
      setLoggingOut(false);
    }
  }

  async function sendReply(ticketId: string, reply: string) {
    await api<Ticket>(`queue/${ticketId}/`, { method: 'PATCH', body: { reply } });
    const items = await api<Ticket[]>('queue/');
    setQueue(items);
  }

  if (!authChecked) {
    return (
      <section>
        <p role="status">Checking staff session…</p>
      </section>
    );
  }

  if (!username) {
    return (
      <>
        {pollError && (
          <p className="warning" role="alert">
            {pollError}
          </p>
        )}
        <LoginForm onLogin={login} />
      </>
    );
  }

  return (
    <section aria-label="Reception requests">
      <div className="section-header">
        <div>
          <p className="step-label">STAFF</p>
          <h2>Reception requests</h2>
          <p className="hint">
            Signed in as {username} · {queue.length} recent request{queue.length === 1 ? '' : 's'}
          </p>
        </div>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={loggingOut}
          onClick={logout}
        >
          {loggingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {pollError && (
        <p className="warning" role="alert">
          {pollError}
        </p>
      )}
      {queue.length === 0 ? (
        <p className="hint">No requests yet. Check-ins appear here automatically.</p>
      ) : (
        queue.map((ticket) => (
          <TicketCard key={ticket.id} ticket={ticket} onReply={sendReply} />
        ))
      )}
    </section>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('patient');
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);

  useEffect(() => {
    let active = true;
    api<AppConfig>('config/')
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch(() => {
        // Keep safe defaults; mock mode still works without config.
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main>
      <header>
        <p className="eyebrow">ACCESSIBLE RECEPTION · DEVELOPMENT DEMO</p>
        <div className="header-row">
          <h1>Signed Check-In</h1>
          <span className="badge mode-badge">
            {config.recognition_mode === 'mock' ? 'Mock mode' : 'Live mode'}
          </span>
        </div>
        <p>ASL administrative intake. Human interpreters first.</p>
      </header>

      <nav aria-label="Workspace">
        <button
          type="button"
          className={tab === 'patient' ? 'active' : ''}
          aria-pressed={tab === 'patient'}
          onClick={() => setTab('patient')}
        >
          Patient kiosk
        </button>
        <button
          type="button"
          className={tab === 'staff' ? 'active' : ''}
          aria-pressed={tab === 'staff'}
          onClick={() => setTab('staff')}
        >
          Reception
        </button>
      </nav>

      {tab === 'patient' ? <PatientKiosk config={config} /> : <StaffPanel />}

      <footer>
        Prototype only · Synthetic data only · No medical or emergency use · Not clinical
        interpretation · Retention default {config.retention_days} days.
      </footer>
    </main>
  );
}
