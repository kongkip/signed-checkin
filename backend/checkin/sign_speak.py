"""Sign-Speak API adapter.

Contract checked against https://docs.sign-speak.com/ (December 17, 2026):
- GET /models lists models available to the account.
- POST /files takes multipart ``purpose`` before ``file`` (max 10 GB).
- File status: processing -> ready, or rejected.
- POST /sign/translations returns 202 with status queued, requires Idempotency-Key.
- Translation status: queued, in_progress, completed, failed, canceled.
- Completed translation has text, segments and optional provider confidence.
- POST /feedback posts segment_id + rating (good|bad) + optional correction/comment.
- POST /sign/generations returns 202 with a queued signing-avatar generation
  and requires Idempotency-Key; poll GET /sign/generations/{id} until completed.
- Completed generation output has a short-lived presigned video URL, file_id
  and expires_at; re-request the resource for a fresh URL.

Mock mode never calls Sign-Speak and never invents segment IDs, confidence or
avatar videos.
"""

import logging
import os
import time
import uuid
from urllib.parse import quote, urlparse

import requests

log = logging.getLogger(__name__)

BASE = 'https://api.sign-speak.com/v1'
SAMPLES = {
    'appointment': 'I have an appointment this afternoon. I need an ASL interpreter.',
    'referral': 'My referral has changed. I need to speak with reception.',
    'unclear': '',
}
ALLOWED_SCENARIOS = tuple(SAMPLES.keys())
AVATAR_MODEL_DEFAULT = 'slg.3.md'
AVATAR_ID_DEFAULT = 'default-female'
POLL_SECONDS = float(os.getenv('SIGN_SPEAK_POLL_SECONDS', '2'))
RECOGNITION_POLL_SECONDS = float(os.getenv('SIGN_SPEAK_POLL_SECONDS', '1'))
TIMEOUT_SECONDS = float(os.getenv('SIGN_SPEAK_TIMEOUT_SECONDS', '90'))


class SignSpeakError(RuntimeError):
    """Safe, structured error from the provider or adapter."""

    def __init__(self, message, *, status=None, code=None, request_id=None):
        super().__init__(message)
        self.status = status
        self.code = code or 'provider_error'
        self.request_id = request_id


def provider_mode():
    """Return 'mock' only when explicitly configured; otherwise treat as live."""
    return 'mock' if os.getenv('RECOGNITION_MODE', 'mock').strip().lower() == 'mock' else 'live'


def provider_avatar_mode():
    """Avatar generation is opt-in so mock recognition never calls Sign-Speak."""
    value = os.getenv('AVATAR_MODE', 'mock').strip().lower()
    return 'live' if value == 'live' else 'mock'


def _api_key():
    key = os.getenv('SIGN_SPEAK_API_KEY', '').strip()
    if not key:
        raise SignSpeakError('Sign-Speak API key is not configured', code='missing_api_key')
    return key


def _provider_error(response):
    code = None
    message = None
    request_id = response.headers.get('request-id')
    try:
        body = response.json()
        if isinstance(body, dict):
            error = body.get('error') or {}
            if isinstance(error, dict):
                code = error.get('code')
                message = error.get('message')
            request_id = body.get('request_id') or request_id
    except ValueError:
        pass
    return SignSpeakError(
        message or 'Sign-Speak request failed',
        status=response.status_code,
        code=code or f'http_{response.status_code}',
        request_id=request_id,
    )


def _request_json(session, method, path, *, timeout=20, retry=False, **kwargs):
    """Call the provider and return parsed JSON, raising SignSpeakError."""
    attempts = 3 if retry else 1
    for attempt in range(attempts):
        response = session.request(method, BASE + path, timeout=timeout, **kwargs)
        if response.ok:
            try:
                return response.json()
            except ValueError as exc:
                raise SignSpeakError('Sign-Speak returned invalid JSON', code='invalid_response') from exc
        error = _provider_error(response)
        retryable = response.status_code in (429, 500, 503) and error.code != 'quota_exceeded'
        if retry and retryable and attempt < attempts - 1:
            try:
                delay = float(response.headers.get('Retry-After', ''))
            except ValueError:
                delay = float(2 ** attempt)
            time.sleep(max(0.0, min(delay, 10.0)))
            continue
        raise error
    raise SignSpeakError('Sign-Speak request failed', code='retry_exhausted')


def list_models(modality=None):
    """List models available to the configured API key."""
    headers = {'Authorization': 'Bearer ' + _api_key()}
    params = {'modality': modality} if modality else None
    with requests.Session() as session:
        data = _request_json(session, 'GET', '/models', headers=headers, params=params, retry=True)
    models = data.get('data') if isinstance(data, dict) else None
    return models if isinstance(models, list) else []


def _wait(session, path, good, pending, seconds, *, poll_seconds=POLL_SECONDS):
    end = time.monotonic() + seconds
    while True:
        data = _request_json(session, 'GET', path, retry=True)
        status = data.get('status')
        if status == good:
            return data
        if status not in pending:
            provider_error = data.get('error') if isinstance(data.get('error'), dict) else {}
            raise SignSpeakError(
                'Provider job did not succeed',
                code=provider_error.get('code') or str(status or 'failed'),
            )
        if time.monotonic() >= end:
            raise TimeoutError('Provider job timed out')
        time.sleep(poll_seconds)


def _clean_segments(raw_segments):
    """Keep only provider-returned segment fields with a real segment id."""
    segments = []
    if not isinstance(raw_segments, list):
        return segments
    for item in raw_segments:
        if not isinstance(item, dict):
            continue
        segment_id = item.get('id')
        text = item.get('text')
        if not isinstance(segment_id, str) or not segment_id.strip() or not isinstance(text, str):
            continue
        segments.append({
            'id': segment_id[:120],
            'start': item.get('start') if isinstance(item.get('start'), (int, float)) else None,
            'end': item.get('end') if isinstance(item.get('end'), (int, float)) else None,
            'text': text[:2000],
        }) 
    return segments


def _clean_confidence(value):
    """Return provider confidence only when it is a real number in [0, 1]."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    if 0.0 <= value <= 1.0:
        return value
    return None


def translate(file, scenario, *, force_live=False):
    """Translate a synthetic video, or return a mock sample without a provider call."""
    if not force_live and provider_mode() == 'mock':
        text = SAMPLES.get(scenario, '')
        return {
            'text': text,
            'mode': 'mock',
            'uncertain': scenario == 'unclear' or not bool(text.strip()),
            'segments': [],
            'confidence': None,
            'job_id': '',
            'model': 'mock',
        }

    key = _api_key()
    model = os.getenv('SIGN_SPEAK_MODEL', '').strip()
    if not model:
        raise SignSpeakError('SIGN_SPEAK_MODEL is not configured', code='missing_model')

    if file is not None:
        try:
            file.seek(0)
        except Exception:
            pass

    with requests.Session() as session:
        session.headers.update({'Authorization': 'Bearer ' + key})

        try:
            # Multipart field order matters: purpose must be encoded before file.
            upload = _request_json(
                session,
                'POST',
                '/files',
                data={'purpose': 'input'},
                files={'file': (
                    getattr(file, 'name', None) or 'video',
                    file,
                    getattr(file, 'content_type', None) or 'application/octet-stream',
                )},
            )
        except requests.RequestException as exc:
            raise SignSpeakError('Could not reach Sign-Speak', code='network_error') from exc

        file_id = upload.get('id')
        if not isinstance(file_id, str) or not file_id:
            raise SignSpeakError('Sign-Speak upload response had no file id', code='invalid_response')
        try:
            if upload.get('status') != 'ready':
                _wait(
                    session,
                    '/files/' + file_id,
                    'ready',
                    {'processing'},
                    TIMEOUT_SECONDS,
                    poll_seconds=RECOGNITION_POLL_SECONDS,
                )

            idempotency_key = str(uuid.uuid4())
            job = _request_json(
                session,
                'POST',
                '/sign/translations',
                json={
                    'model': model,
                    'input': {'file_id': file_id},
                    'response_format': 'json',
                },
                headers={'Idempotency-Key': idempotency_key},
            )
            job_id = job.get('id')
            if not isinstance(job_id, str) or not job_id:
                raise SignSpeakError('Sign-Speak translation response had no id', code='invalid_response')

            if job.get('status') != 'completed':
                result = _wait(
                    session,
                    '/sign/translations/' + job_id,
                    'completed',
                    {'queued', 'in_progress'},
                    TIMEOUT_SECONDS,
                    poll_seconds=RECOGNITION_POLL_SECONDS,
                )
            else:
                result = job

            raw_text = result.get('text')
            text = raw_text if isinstance(raw_text, str) else ''
            segments = _clean_segments(result.get('segments'))
            return {
                'text': text,
                'mode': 'live',
                'uncertain': not bool(text.strip()),
                'segments': segments,
                'confidence': _clean_confidence(result.get('confidence')),
                'job_id': job_id[:120],
                'model': str(result.get('model') or model)[:120],
            }
        except requests.RequestException as exc:
            raise SignSpeakError('Could not reach Sign-Speak', code='network_error') from exc
        finally:
            # Best-effort deletion. Provider documentation notes deleted bytes may
            # remain in backups/abuse records for up to 14 days; not a guarantee.
            try:
                session.delete(BASE + '/files/' + file_id, timeout=10)
            except requests.RequestException:
                pass


def _generation_output(result, fallback_model, fallback_avatar):
    output = result.get('output')
    if not isinstance(output, dict):
        raise SignSpeakError('Sign-Speak generation response had no output', code='invalid_response')
    url = output.get('url')
    file_id = output.get('file_id')
    if (
        not isinstance(url, str)
        or not url.startswith('https://')
        or not isinstance(file_id, str)
        or not file_id
    ):
        raise SignSpeakError('Sign-Speak generation response had an invalid output', code='invalid_response')
    mime_type = output.get('mime_type')
    if mime_type is None:
        mime_type = 'video/mp4'
    if not isinstance(mime_type, str) or not mime_type.startswith('video/'):
        raise SignSpeakError('Sign-Speak returned a non-video generation output', code='invalid_response')
    expires_at = output.get('expires_at')
    if isinstance(expires_at, bool) or not isinstance(expires_at, (int, float)):
        expires_at = 0
    duration = output.get('duration_sec')
    if isinstance(duration, bool) or not isinstance(duration, (int, float)):
        duration = None
    return {
        'mode': 'live',
        'url': url,
        'file_id': file_id[:120],
        'expires_at': int(expires_at),
        'mime_type': mime_type[:80],
        'duration_sec': float(duration) if duration is not None else None,
        'model': str(result.get('model') or fallback_model)[:120],
        'avatar': str(result.get('avatar') or fallback_avatar)[:120],
    }


def avatar_config():
    """Configured avatar model and id used for signing-avatar replies."""
    model = os.getenv('SIGN_SPEAK_AVATAR_MODEL', AVATAR_MODEL_DEFAULT).strip() or AVATAR_MODEL_DEFAULT
    avatar_id = os.getenv('SIGN_SPEAK_AVATAR_ID', AVATAR_ID_DEFAULT).strip() or AVATAR_ID_DEFAULT
    return model, avatar_id


def generate_avatar(text, *, force_live=False):
    """Generate an ASL avatar video for a short reply via Sign-Speak SLG."""
    if not force_live and provider_avatar_mode() == 'mock':
        return {
            'mode': 'mock',
            'available': False,
            'text': text,
            'job_id': '',
            'model': 'mock',
            'avatar': '',
            'segments': [],
        }

    api_key = _api_key()
    clean_text = (text or '').strip()
    if not clean_text:
        raise SignSpeakError('Avatar text is required', code='empty_text')
    model, avatar_id = avatar_config()

    with requests.Session() as session:
        session.headers.update({'Authorization': 'Bearer ' + api_key})
        try:
            job = _request_json(
                session,
                'POST',
                '/sign/generations',
                json={
                    'model': model,
                    'input': {'text': clean_text[:10000]},
                    'avatar': avatar_id,
                },
                headers={'Idempotency-Key': str(uuid.uuid4())},
                retry=True,
            )
            job_id = job.get('id')
            if not isinstance(job_id, str) or not job_id:
                raise SignSpeakError('Sign-Speak generation response had no id', code='invalid_response')
            if job.get('status') != 'completed':
                result = _wait(
                    session,
                    '/sign/generations/' + quote(job_id, safe=''),
                    'completed',
                    {'queued', 'in_progress'},
                    TIMEOUT_SECONDS,
                )
            else:
                result = job
        except requests.RequestException as exc:
            raise SignSpeakError('Could not reach Sign-Speak', code='network_error') from exc

    payload = _generation_output(result, model, avatar_id)
    payload.update({
        'text': clean_text[:10000],
        'job_id': job_id[:120],
        'segments': _clean_segments(result.get('segments')),
    })
    return payload


def get_generation(generation_id):
    """Fetch one generation resource so short-lived output URLs can be refreshed."""
    headers = {'Authorization': 'Bearer ' + _api_key()}
    with requests.Session() as session:
        try:
            data = _request_json(
                session,
                'GET',
                '/sign/generations/' + quote(str(generation_id), safe=''),
                headers=headers,
                retry=True,
            )
        except requests.RequestException as exc:
            raise SignSpeakError('Could not reach Sign-Speak', code='network_error') from exc
    if not isinstance(data, dict):
        raise SignSpeakError('Sign-Speak returned an unexpected generation response', code='invalid_response')
    return data


def refresh_avatar_url(generation_id):
    """Request fresh output metadata for an existing completed generation."""
    data = get_generation(generation_id)
    if data.get('status') != 'completed':
        error = data.get('error') if isinstance(data.get('error'), dict) else {}
        raise SignSpeakError(
            'Generation is not completed',
            code=error.get('code') or str(data.get('status') or 'failed'),
        )
    return _generation_output(data, data.get('model') or '', data.get('avatar') or '')


def open_avatar_stream(url, range_header=None):
    """Open a streaming GET for a provider-generated avatar video URL."""
    parsed = urlparse(url)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise SignSpeakError('Invalid avatar video URL', code='invalid_response')
    headers = {}
    if range_header:
        headers['Range'] = str(range_header)[:120]
    try:
        return requests.get(url, headers=headers, stream=True, timeout=(10, 30))
    except requests.RequestException as exc:
        raise SignSpeakError('Could not fetch avatar video', code='network_error') from exc


def submit_feedback(segment_id, rating, correction='', comment=''):
    """Send explicit per-segment feedback to Sign-Speak POST /feedback."""
    headers = {'Authorization': 'Bearer ' + _api_key()}
    payload = {'segment_id': segment_id, 'rating': rating}
    if correction:
        payload['correction'] = correction[:2000]
    if comment:
        payload['comment'] = comment[:2000]
    try:
        with requests.Session() as session:
            data = _request_json(session, 'POST', '/feedback', headers=headers, json=payload)
    except requests.RequestException as exc:
        raise SignSpeakError('Could not reach Sign-Speak', code='network_error') from exc
    if not isinstance(data, dict):
        raise SignSpeakError('Sign-Speak returned an unexpected feedback response', code='invalid_response')
    return data
