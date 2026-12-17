export type Segment = {
  id: string;
  start: number | null;
  end: number | null;
  text: string;
};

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

export type AppConfig = {
  recognition_mode: 'mock' | 'live';
  live_ready: boolean;
  avatar_mode: 'mock' | 'live';
  avatar_ready: boolean;
  max_video_mb: number;
  max_recording_seconds: number;
  retention_days: number;
  patient_session_hours: number;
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

export const REPLIES = [
  'We are arranging an ASL interpreter.',
  'Interpreter expected in 10 minutes.',
  'Please come to reception.',
  'Interpreter availability is not yet confirmed.',
];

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
    let message = `Request failed (${response.status})`;
    if (data && typeof data === 'object' && 'error' in data) {
      const value = (data as { error?: unknown }).error;
      if (typeof value === 'string' && value) message = value;
    } else if (data && typeof data === 'object' && 'detail' in data) {
      const value = (data as { detail?: unknown }).detail;
      if (typeof value === 'string' && value) message = value;
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data as T;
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
