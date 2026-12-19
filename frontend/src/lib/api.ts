export type Segment = {
  id: string;
  start: number | null;
  end: number | null;
  text: string;
};

export type Stage =
  | 'awaiting'
  | 'in_review'
  | 'interpreter_requested'
  | 'interpreter_arranged'
  | 'interpreter_connected'
  | 'completed';

export type TicketFeedback = {
  id: string;
  segment_id: string;
  rating: 'good' | 'bad';
  correction: string;
  comment: string;
  sent_to_provider: boolean;
  provider_status: string;
  provider_feedback_id: string;
  created_at: string;
  message?: string;
};

export type TicketAvatar = {
  status: 'none' | 'pending' | 'ready' | 'failed' | 'disabled';
  available: boolean;
  video_url: string | null;
  caption: string;
  generated_at: string | null;
  duration_sec: number | null;
  error: string;
};

export type TicketMessage = {
  id: string;
  sender: 'patient' | 'staff';
  source: 'typed' | 'asl' | 'escalation' | 'staff_reply';
  text: string;
  mode: '' | 'typed' | 'mock' | 'live' | 'human';
  confirmed: boolean;
  created_at: string;
};

export type Ticket = {
  id: string;
  code: string;
  text: string;
  confirmed: boolean;
  status: string;
  stage?: Stage;
  stage_updated_at?: string | null;
  reply: string;
  created: string;
  mode: 'mock' | 'live' | 'human';
  original_text: string;
  uncertain: boolean;
  segments: Segment[];
  feedback_available: boolean;
  provider_feedback_available: boolean;
  feedback: TicketFeedback[];
  messages?: TicketMessage[];
  avatar: TicketAvatar;
};

export type CreatedTicket = Ticket & {
  patient_token: string;
  patient_token_expires: string | null;
};

export type RecognitionResult = {
  recognition_id: string;
  recognition_token: string;
  text: string;
  mode: 'mock' | 'live';
  uncertain: boolean;
  segments: Segment[];
  confidence: number | null;
  provider_feedback_available: boolean;
};

export type AslPreference = 'asl-first' | 'bilingual' | 'english-first';

export type AslReviewStatus = 'unreviewed' | 'reviewed';

export type AslOrigin = 'generated' | 'reviewed_avatar' | 'human_recorded';

export type AslContentEntry = {
  id: string;
  category: 'welcome' | 'instruction' | 'confirmation' | 'status' | 'error' | 'interpreter' | string;
  source_text: string;
  video_path: string;
  review_status: AslReviewStatus;
  origin: AslOrigin;
  available: boolean;
  outdated: boolean;
  duration_sec: number | null;
  mime_type: string;
  updated_at: string | null;
};

export type AslCatalog = {
  default_preference: AslPreference;
  preferences: AslPreference[];
  avatar_mode: 'mock' | 'live';
  avatar_ready: boolean;
  review_notice: string;
  entries: AslContentEntry[];
};

export const ASL_PREFERENCES: AslPreference[] = ['asl-first', 'bilingual', 'english-first'];

export const ASL_PREFERENCE_LABELS: Record<AslPreference, string> = {
  'asl-first': 'ASL first',
  bilingual: 'Bilingual',
  'english-first': 'English first',
};

export type AppConfig = {
  recognition_mode: 'mock' | 'live';
  live_ready: boolean;
  avatar_mode: 'mock' | 'live';
  avatar_ready: boolean;
  max_video_mb: number;
  max_recording_seconds: number;
  max_youtube_seconds: number;
  retention_days: number;
  patient_session_hours: number;
  asl_default_preference?: AslPreference;
};

export type StaffMe = {
  authenticated: boolean;
  staff: boolean;
  username?: string;
};

export type StoredPatientSession = {
  ticketId: string;
  patientToken: string;
  ticket: Ticket;
};

export type ReplyStage = Stage;

export const REPLIES = [
  'We are arranging an ASL interpreter.',
  'Interpreter expected in 10 minutes.',
  'Please come to reception.',
  'Interpreter availability is not yet confirmed.',
] as const;

export const ACCEPTED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
export const ACCEPTED_VIDEO_EXTENSIONS = '.mp4,.webm,.mov';

const SESSION_KEY = 'signed-checkin-patient-session-v1';

function getCookie(name: string): string {
  const prefix = name + '=';
  const row = document.cookie.split('; ').find((item) => item.startsWith(prefix));
  if (!row) return '';
  try {
    return decodeURIComponent(row.slice(prefix.length));
  } catch {
    return '';
  }
}

let csrfRequest: Promise<void> | null = null;

export async function ensureCsrf(): Promise<void> {
  if (getCookie('csrftoken')) return;
  if (!csrfRequest) {
    csrfRequest = fetch('/api/auth/csrf/', { credentials: 'same-origin' })
      .then((response) => {
        if (!response.ok) throw new Error('Could not initialize a secure session.');
      })
      .finally(() => {
        csrfRequest = null;
      });
  }
  await csrfRequest;
}

type ApiOptions = {
  method?: string;
  body?: object | FormData;
  patientToken?: string;
  signal?: AbortSignal;
};

function errorFromResponse(status: number, data: unknown): Error & { status?: number } {
  let message = `Request failed (${status})`;
  if (data && typeof data === 'object' && 'error' in data) {
    const value = (data as { error?: unknown }).error;
    if (typeof value === 'string' && value) message = value;
  } else if (data && typeof data === 'object' && 'detail' in data) {
    const value = (data as { detail?: unknown }).detail;
    if (typeof value === 'string' && value) message = value;
  }
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

export function errorStatus(error: unknown): number | undefined {
  return error instanceof Error ? (error as Error & { status?: number }).status : undefined;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: string })?.name === 'AbortError'
  );
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {};
  if (method !== 'GET' && method !== 'HEAD') {
    await ensureCsrf();
    const token = getCookie('csrftoken');
    if (token) headers['X-CSRFToken'] = token;
  }
  if (options.patientToken) headers['X-Patient-Token'] = options.patientToken;

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await fetch('/api/' + path, {
    method,
    headers,
    body,
    credentials: 'same-origin',
    signal: options.signal,
  });

  const raw = await response.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw errorFromResponse(response.status, data);
  }
  return data as T;
}

export type UploadHandlers = {
  /** Real byte progress for the request body only (never used for recognition). */
  onUploadProgress?: (percent: number) => void;
  /** Fires once the browser has finished sending the request body. */
  onUploadComplete?: () => void;
};

/**
 * Same POST /api/recognize/ contract as api(), but uses XMLHttpRequest so the
 * UI can distinguish "sending the video" from "waiting for the translation"
 * and can abort the request when the patient cancels.
 */
export async function recognizeWithProgress(
  form: FormData,
  handlers: UploadHandlers = {},
  signal?: AbortSignal,
): Promise<RecognitionResult> {
  await ensureCsrf();
  return new Promise<RecognitionResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/recognize/');
    xhr.withCredentials = true;
    xhr.timeout = 240000;
    const token = getCookie('csrftoken');
    if (token) xhr.setRequestHeader('X-CSRFToken', token);

    let uploadReported = false;
    const finishUpload = () => {
      if (uploadReported) return;
      uploadReported = true;
      handlers.onUploadComplete?.();
    };

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        handlers.onUploadProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.upload.onload = finishUpload;

    xhr.onload = () => {
      cleanup();
      let data: unknown = null;
      if (xhr.responseText) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as RecognitionResult);
        return;
      }
      finishUpload();
      reject(errorFromResponse(xhr.status, data));
    };
    xhr.onerror = () => {
      cleanup();
      const error = new Error('Could not reach the server. Check your connection and try again.') as Error & {
        status?: number;
      };
      error.status = 0;
      reject(error);
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('The translation took too long. Please try again or get an ASL interpreter.'));
    };

    xhr.send(form);
  });
}

/**
 * Ask the backend to download a public YouTube video into temporary storage
 * and return it as a regular File for preview and the existing recognize flow.
 * The server deletes its temporary copy as soon as the response finishes.
 */
export async function importYouTubeVideo(url: string, signal?: AbortSignal): Promise<File> {
  await ensureCsrf();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getCookie('csrftoken');
  if (token) headers['X-CSRFToken'] = token;

  const response = await fetch('/api/video/youtube/', {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
    credentials: 'same-origin',
    signal,
  });

  if (!response.ok) {
    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    throw errorFromResponse(response.status, data);
  }

  const contentType = (response.headers.get('Content-Type') || 'video/mp4').split(';')[0].trim();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match =
    /filename="([^"]+)"/i.exec(disposition) || /filename=([^;]+)/i.exec(disposition);
  const filename = match?.[1]?.trim() || 'youtube-video.mp4';
  const blob = await response.blob();
  if (blob.size <= 0) {
    throw new Error('The downloaded YouTube video was empty. Try a different link.');
  }
  return new File([blob], filename, { type: contentType || 'video/mp4' });
}

export async function fetchAslCatalog(signal?: AbortSignal): Promise<AslCatalog> {
  return api<AslCatalog>('asl/content/', { signal });
}

/**
 * Optional ASL playback of a recognized message during translation review.
 * The video is generated on demand from the recognized text only; it does not
 * verify or independently assess the translation. The backend response is
 * binary, so errors are parsed as JSON and the bytes are returned as a Blob.
 */
export async function generateReviewAslPlayback(
  recognitionId: string,
  recognitionToken: string,
  signal?: AbortSignal,
): Promise<Blob> {
  await ensureCsrf();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getCookie('csrftoken');
  if (token) headers['X-CSRFToken'] = token;
  const response = await fetch('/api/asl/review/', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      recognition_id: recognitionId,
      recognition_token: recognitionToken,
    }),
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok) {
    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    throw errorFromResponse(response.status, data);
  }
  const blob = await response.blob();
  if (blob.size <= 0) {
    throw new Error('ASL playback was empty. The recognized text is still shown for your review.');
  }
  return blob;
}

export function savePatientSession(session: StoredPatientSession): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage can be unavailable in private modes; the in-memory session still works.
  }
}

export function loadPatientSession(): StoredPatientSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPatientSession>;
    if (
      typeof parsed.ticketId === 'string' &&
      typeof parsed.patientToken === 'string' &&
      parsed.ticket &&
      typeof parsed.ticket === 'object'
    ) {
      return parsed as StoredPatientSession;
    }
  } catch {
    // Ignore malformed storage.
  }
  return null;
}

export function clearPatientSession(): void {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage failures.
  }
}

const ASL_PREFERENCE_KEY = 'signed-checkin-asl-preference-v1';

export function loadAslPreference(): AslPreference {
  try {
    const stored = window.localStorage.getItem(ASL_PREFERENCE_KEY);
    if (stored && (ASL_PREFERENCES as string[]).includes(stored)) {
      return stored as AslPreference;
    }
  } catch {
    // Local storage may be unavailable; the memory preference still works.
  }
  return 'asl-first';
}

export function saveAslPreference(preference: AslPreference): void {
  try {
    window.localStorage.setItem(ASL_PREFERENCE_KEY, preference);
  } catch {
    // Ignore storage failures.
  }
}
