import hashlib
import hmac
import logging
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone

from django.conf import settings
from django.contrib.auth import authenticate, login as auth_login, logout as auth_logout
from django.db import transaction
from django.http import JsonResponse, StreamingHttpResponse
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from .models import Feedback, Intake, Recognition, TicketMessage
from .sign_speak import (
    ALLOWED_SCENARIOS,
    SignSpeakError,
    generate_avatar,
    open_avatar_stream,
    provider_avatar_mode,
    provider_mode,
    refresh_avatar_url,
    submit_feedback,
    translate,
)

log = logging.getLogger(__name__)

REPLIES = [
    'We are arranging an ASL interpreter.',
    'Interpreter expected in 10 minutes.',
    'Please come to reception.',
    'Interpreter availability is not yet confirmed.',
]
ALLOWED_VIDEO_TYPES = ('video/mp4', 'video/webm', 'video/quicktime')
MAX_VIDEO_BYTES = 30 * 1024 * 1024


class _ScopedThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        return self.cache_format % {'scope': self.scope, 'ident': self.get_ident(request)}


class RecognizeThrottle(_ScopedThrottle):
    scope = 'recognize'


class CreateTicketThrottle(_ScopedThrottle):
    scope = 'create_ticket'


class FeedbackThrottle(_ScopedThrottle):
    scope = 'feedback'


class MessageThrottle(_ScopedThrottle):
    scope = 'message'


class LoginThrottle(_ScopedThrottle):
    scope = 'login'


def _throttled(throttle_class, request):
    throttle = throttle_class()
    if throttle.allow_request(request, None):
        return None
    wait = int(throttle.wait() or 1)
    return Response(
        {'error': 'Too many requests. Please wait a moment and try again.'},
        status=429,
        headers={'Retry-After': str(wait)},
    )


def _hash_secret(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def _is_staff(request):
    user = getattr(request, 'user', None)
    return bool(user and user.is_authenticated and user.is_staff)


def _patient_authorized(intake, raw_token):
    if not isinstance(raw_token, str) or not raw_token or not intake.patient_token_hash:
        return False
    if not intake.patient_token_expires or intake.patient_token_expires <= timezone.now():
        return False
    return hmac.compare_digest(_hash_secret(raw_token), intake.patient_token_hash)


def _request_patient_token(request):
    return request.headers.get('X-Patient-Token') or request.META.get('HTTP_X_PATIENT_TOKEN', '')


def _consent_given(request):
    value = request.data.get('consent')
    if value is True:
        return True
    return isinstance(value, str) and value.strip().lower() in ('true', '1', 'yes')


def _valid_video_signature(uploaded):
    """Lightweight container signature check for MP4/MOV and WebM uploads."""
    try:
        uploaded.seek(0)
        head = uploaded.read(12)
        uploaded.seek(0)
    except Exception:
        return False
    if len(head) < 8:
        return False
    if head[4:8] == b'ftyp' or head[4:8] in (b'moov', b'mdat', b'wide', b'free'):
        return True
    return head[:4] == b'\x1a\x45\xdf\xa3'


def _consume_recognition(raw_id, raw_token, now):
    """Validate and consume a single-use recognition session.

    Must be called inside transaction.atomic(). Returns (recognition, error)
    where exactly one value is None.
    """
    if not isinstance(raw_id, str) or not isinstance(raw_token, str) or not raw_id or not raw_token:
        return None, Response({'error': 'Recognition session required. Please translate again.'}, status=400)
    try:
        recognition_id = uuid.UUID(raw_id)
    except ValueError:
        return None, Response({'error': 'Recognition session required. Please translate again.'}, status=400)

    recognition = (
        Recognition.objects.select_for_update()
        .filter(pk=recognition_id)
        .first()
    )
    if (
        not recognition
        or not hmac.compare_digest(_hash_secret(raw_token), recognition.token_hash)
        or recognition.expires_at <= now
        or recognition.consumed_at is not None
    ):
        return None, Response(
            {'error': 'Recognition session expired. Please translate again.'},
            status=403,
        )
    if recognition.uncertain:
        return None, Response(
            {'error': 'No reliable text. Retry or request a human interpreter.'},
            status=400,
        )
    recognition.consumed_at = now
    recognition.save(update_fields=['consumed_at'])
    return recognition, None


def _clean_message_text(raw_text):
    if not isinstance(raw_text, str):
        return None, 'Message text required'
    text = raw_text.strip()
    if not text:
        return None, 'Message text required'
    if len(text) > 2000:
        return None, 'Message must be 2000 characters or fewer'
    return text, ''


def _public_segments(raw_segments):
    segments = []
    if not isinstance(raw_segments, list):
        return segments
    for item in raw_segments:
        if not isinstance(item, dict):
            continue
        segment_id = item.get('id')
        text = item.get('text')
        if not isinstance(segment_id, str) or not segment_id or not isinstance(text, str):
            continue
        segments.append({
            'id': segment_id[:120],
            'start': item.get('start') if isinstance(item.get('start'), (int, float)) else None,
            'end': item.get('end') if isinstance(item.get('end'), (int, float)) else None,
            'text': text[:2000],
        })
    return segments


def _serialize_message(item):
    return {
        'id': str(item.id),
        'sender': item.sender,
        'source': item.source,
        'text': item.text,
        'mode': item.mode,
        'confirmed': item.confirmed,
        'created_at': item.created_at.isoformat(),
    }


def _serialize_feedback(item):
    return {
        'id': str(item.id),
        'segment_id': item.segment_id,
        'rating': item.rating,
        'correction': item.correction,
        'comment': item.comment,
        'sent_to_provider': item.sent_to_provider,
        'provider_status': item.provider_status,
        'provider_feedback_id': item.provider_feedback_id,
        'created_at': item.created_at.isoformat(),
    }


def _avatar_payload(intake):
    ready = intake.avatar_status == Intake.AVATAR_STATUS_READY and bool(intake.avatar_job_id)
    payload = {
        'status': intake.avatar_status,
        'available': ready,
        'video_url': f'/api/queue/{intake.id}/avatar/' if ready else None,
        'caption': intake.avatar_text or intake.reply,
        'generated_at': intake.avatar_generated_at.isoformat() if intake.avatar_generated_at else None,
        'duration_sec': intake.avatar_duration_sec,
        'error': '',
    }
    if intake.avatar_status == Intake.AVATAR_STATUS_FAILED:
        payload['error'] = 'ASL avatar video is unavailable right now; the text reply is shown.'
    elif intake.avatar_status == Intake.AVATAR_STATUS_DISABLED:
        payload['error'] = 'ASL avatar video is disabled in mock mode; the text reply is shown.'
    return payload


def serialize_ticket(intake, patient_token=None):
    recognition = getattr(intake, 'recognition', None)
    segments = _public_segments(recognition.provider_segments) if recognition else []
    mode = recognition.mode if recognition else 'human'
    data = {
        'id': str(intake.id),
        'code': intake.code,
        'text': intake.text,
        'confirmed': intake.confirmed,
        'status': intake.status,
        'reply': intake.reply,
        'created': intake.created.isoformat(),
        'mode': mode,
        'original_text': recognition.text if recognition else '',
        'uncertain': recognition.uncertain if recognition else False,
        'segments': segments,
        'feedback_available': bool(recognition),
        'provider_feedback_available': bool(recognition and recognition.mode == 'live' and segments),
        'feedback': [_serialize_feedback(item) for item in intake.feedback.all()],
        'messages': [_serialize_message(item) for item in intake.messages.all()],
        'avatar': _avatar_payload(intake),
    }
    if patient_token is not None:
        data['patient_token'] = patient_token
        data['patient_token_expires'] = (
            intake.patient_token_expires.isoformat() if intake.patient_token_expires else None
        )
    return data


@api_view(['GET'])
def config(request):
    mode = provider_mode()
    avatar_mode = provider_avatar_mode()
    api_key_present = bool(os.getenv('SIGN_SPEAK_API_KEY', '').strip())
    return Response({
        'recognition_mode': mode,
        'live_ready': mode == 'live' and api_key_present,
        'avatar_mode': avatar_mode,
        'avatar_ready': avatar_mode == 'live' and api_key_present,
        'max_video_mb': MAX_VIDEO_BYTES // (1024 * 1024),
        'max_recording_seconds': 15,
        'retention_days': settings.RETENTION_DAYS,
        'patient_session_hours': settings.PATIENT_SESSION_HOURS,
    })


@api_view(['POST'])
def recognize(request):
    throttled = _throttled(RecognizeThrottle, request)
    if throttled:
        return throttled
    if not _consent_given(request):
        return Response({'error': 'Consent is required before recording or uploading.'}, status=400)

    mode = provider_mode()
    upload = request.FILES.get('video')
    if mode != 'mock' and not upload:
        return Response({'error': 'Video required'}, status=400)
    if upload:
        if upload.size <= 0:
            return Response({'error': 'Video file is empty'}, status=400)
        if upload.size > MAX_VIDEO_BYTES:
            return Response({'error': 'Use MP4, WebM or MOV under 30 MB'}, status=400)
        content_type = (upload.content_type or '').split(';')[0].lower()
        if content_type not in ALLOWED_VIDEO_TYPES:
            return Response({'error': 'Use MP4, WebM or MOV under 30 MB'}, status=400)
        if not _valid_video_signature(upload):
            return Response({'error': 'File does not look like an MP4, WebM or MOV video'}, status=400)

    scenario = request.data.get('scenario', 'appointment')
    if scenario not in ALLOWED_SCENARIOS:
        return Response({'error': 'Unknown mock scenario'}, status=400)

    try:
        result = translate(upload, scenario)
    except Exception as exc:
        log.warning('Recognition failed: %s code=%s', type(exc).__name__, getattr(exc, 'code', 'unknown'))
        return Response(
            {'error': 'Recognition unavailable. Request a human interpreter or retry.'},
            status=502,
        )

    raw_token = secrets.token_urlsafe(32)
    recognition = Recognition.objects.create(
        token_hash=_hash_secret(raw_token),
        expires_at=timezone.now() + timedelta(minutes=settings.RECOGNITION_TOKEN_MINUTES),
        mode=result.get('mode', 'live'),
        text=result.get('text', ''),
        uncertain=bool(result.get('uncertain')),
        provider_job_id=str(result.get('job_id') or '')[:120],
        provider_model=str(result.get('model') or '')[:120],
        provider_segments=_public_segments(result.get('segments')),
        provider_confidence=result.get('confidence'),
    )
    return Response({
        'recognition_id': str(recognition.id),
        'recognition_token': raw_token,
        'text': recognition.text,
        'mode': recognition.mode,
        'uncertain': recognition.uncertain,
        'segments': _public_segments(recognition.provider_segments),
        'confidence': recognition.provider_confidence,
        'provider_feedback_available': bool(
            recognition.mode == 'live' and recognition.provider_segments
        ),
    })


@api_view(['GET', 'POST'])
def queue(request):
    if request.method == 'GET':
        if not _is_staff(request):
            return Response({'error': 'Staff login required.'}, status=403)
        intakes = (
            Intake.objects.select_related('recognition')
            .prefetch_related('feedback', 'messages')
            .order_by('-created')[:100]
        )
        return Response([serialize_ticket(item) for item in intakes])

    throttled = _throttled(CreateTicketThrottle, request)
    if throttled:
        return throttled
    if not _consent_given(request):
        return Response({'error': 'Consent is required before sending a request.'}, status=400)

    confirmed = request.data.get('confirmed') is True
    raw_code = request.data.get('code', '')
    code = raw_code.strip()[:80] if isinstance(raw_code, str) else ''
    now = timezone.now()
    recognition = None

    if confirmed:
        raw_text = request.data.get('text', '')
        if not isinstance(raw_text, str):
            return Response({'error': 'Confirmed text required'}, status=400)
        text = raw_text.strip()
        if not text:
            return Response({'error': 'Confirmed text required'}, status=400)
        if len(text) > 2000:
            return Response({'error': 'Confirmed text must be 2000 characters or fewer'}, status=400)

        raw_id = request.data.get('recognition_id')
        raw_token = request.data.get('recognition_token')
        with transaction.atomic():
            recognition, recognition_error = _consume_recognition(raw_id, raw_token, now)
            if recognition_error:
                return recognition_error
            intake = _create_intake(code, text, True, recognition, now)
    else:
        text = 'Human ASL interpreter requested; no translation shared.'
        intake = _create_intake(code, text, False, None, now)

    raw_patient_token = intake._raw_patient_token
    return Response(serialize_ticket(intake, patient_token=raw_patient_token), status=201)


def _create_intake(code, text, confirmed, recognition, now):
    raw_token = secrets.token_urlsafe(32)
    intake = Intake.objects.create(
        code=code,
        text=text,
        confirmed=confirmed,
        recognition=recognition,
        patient_token_hash=_hash_secret(raw_token),
        patient_token_expires=now + timedelta(hours=settings.PATIENT_SESSION_HOURS),
    )
    intake._raw_patient_token = raw_token
    return intake


_AVATAR_UPDATE_FIELDS = [
    'avatar_status',
    'avatar_text',
    'avatar_job_id',
    'avatar_file_id',
    'avatar_model',
    'avatar_id',
    'avatar_url',
    'avatar_url_expires_at',
    'avatar_mime_type',
    'avatar_duration_sec',
    'avatar_error',
    'avatar_generated_at',
]


def _reset_avatar_video(intake):
    intake.avatar_job_id = ''
    intake.avatar_file_id = ''
    intake.avatar_model = ''
    intake.avatar_id = ''
    intake.avatar_url = ''
    intake.avatar_url_expires_at = None
    intake.avatar_mime_type = ''
    intake.avatar_duration_sec = None
    intake.avatar_generated_at = None


def _refresh_avatar_for_reply(intake, reply):
    """Generate (live) or disable (mock) the signing-avatar video for a reply."""
    intake.avatar_text = reply
    intake.avatar_error = ''
    _reset_avatar_video(intake)
    if provider_avatar_mode() != 'live':
        intake.avatar_status = Intake.AVATAR_STATUS_DISABLED
        intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
        return

    intake.avatar_status = Intake.AVATAR_STATUS_PENDING
    intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
    try:
        result = generate_avatar(reply)
    except SignSpeakError as exc:
        log.warning('Avatar generation failed: code=%s', exc.code)
        intake.avatar_status = Intake.AVATAR_STATUS_FAILED
        intake.avatar_error = str(exc.code)[:200]
        intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
        return
    except TimeoutError:
        log.warning('Avatar generation timed out')
        intake.avatar_status = Intake.AVATAR_STATUS_FAILED
        intake.avatar_error = 'timeout'
        intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
        return
    except Exception as exc:
        log.warning('Avatar generation failed: %s', type(exc).__name__)
        intake.avatar_status = Intake.AVATAR_STATUS_FAILED
        intake.avatar_error = type(exc).__name__[:200]
        intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
        return

    if result.get('mode') != 'live' or not result.get('url') or not result.get('job_id'):
        intake.avatar_status = Intake.AVATAR_STATUS_FAILED
        intake.avatar_error = 'invalid_response'
        intake.save(update_fields=_AVATAR_UPDATE_FIELDS)
        return

    expires = result.get('expires_at') or 0
    try:
        expires_at = datetime.fromtimestamp(int(expires), tz=dt_timezone.utc) if expires else None
    except (ValueError, OSError, OverflowError):
        expires_at = None
    duration = result.get('duration_sec')
    if isinstance(duration, bool) or not isinstance(duration, (int, float)):
        duration = None
    intake.avatar_status = Intake.AVATAR_STATUS_READY
    intake.avatar_job_id = str(result.get('job_id') or '')[:120]
    intake.avatar_file_id = str(result.get('file_id') or '')[:120]
    intake.avatar_model = str(result.get('model') or '')[:120]
    intake.avatar_id = str(result.get('avatar') or '')[:120]
    intake.avatar_url = str(result.get('url') or '')
    intake.avatar_url_expires_at = expires_at
    intake.avatar_mime_type = str(result.get('mime_type') or 'video/mp4')[:80]
    intake.avatar_duration_sec = float(duration) if duration is not None else None
    intake.avatar_error = ''
    intake.avatar_generated_at = timezone.now()
    intake.save(update_fields=_AVATAR_UPDATE_FIELDS)


def _refresh_intake_avatar(intake):
    try:
        result = refresh_avatar_url(intake.avatar_job_id)
    except SignSpeakError as exc:
        log.warning('Avatar URL refresh failed: code=%s', exc.code)
        return False
    except Exception as exc:
        log.warning('Avatar URL refresh failed: %s', type(exc).__name__)
        return False
    expires = result.get('expires_at') or 0
    try:
        expires_at = datetime.fromtimestamp(int(expires), tz=dt_timezone.utc) if expires else None
    except (ValueError, OSError, OverflowError):
        expires_at = None
    intake.avatar_url = str(result.get('url') or '')
    intake.avatar_url_expires_at = expires_at
    if result.get('file_id'):
        intake.avatar_file_id = str(result['file_id'])[:120]
    if result.get('mime_type'):
        intake.avatar_mime_type = str(result['mime_type'])[:80]
    duration = result.get('duration_sec')
    if isinstance(duration, (int, float)) and not isinstance(duration, bool):
        intake.avatar_duration_sec = float(duration)
    intake.save(update_fields=[
        'avatar_url',
        'avatar_url_expires_at',
        'avatar_file_id',
        'avatar_mime_type',
        'avatar_duration_sec',
    ])
    return bool(intake.avatar_url)


def _iter_upstream(upstream):
    try:
        for chunk in upstream.iter_content(chunk_size=64 * 1024):
            if chunk:
                yield chunk
    finally:
        upstream.close()


def _avatar_unavailable():
    return JsonResponse(
        {'error': 'ASL avatar video is temporarily unavailable. The text reply is still shown.'},
        status=503,
    )


def _open_avatar_stream_with_retry(url, range_header):
    """Open the provider video stream, retrying one transient network failure."""
    try:
        return open_avatar_stream(url, range_header)
    except SignSpeakError as exc:
        if exc.code != 'network_error':
            raise
        return open_avatar_stream(url, range_header)


@require_GET
def avatar_video(request, pk):
    intake = Intake.objects.filter(pk=pk).first()
    if not intake:
        return JsonResponse({'error': 'Not found'}, status=404)
    if not (_is_staff(request) or _patient_authorized(intake, _request_patient_token(request))):
        return JsonResponse({'error': 'Valid patient session required.'}, status=403)
    if intake.avatar_status != Intake.AVATAR_STATUS_READY or not intake.avatar_job_id:
        return JsonResponse({'error': 'No ASL avatar video is available.'}, status=404)

    now = timezone.now()
    if (
        not intake.avatar_url
        or not intake.avatar_url_expires_at
        or intake.avatar_url_expires_at <= now + timedelta(seconds=120)
    ):
        if not _refresh_intake_avatar(intake):
            return _avatar_unavailable()

    range_header = request.headers.get('Range')
    try:
        upstream = _open_avatar_stream_with_retry(intake.avatar_url, range_header)
        if upstream.status_code in (403, 404):
            upstream.close()
            if not _refresh_intake_avatar(intake):
                return _avatar_unavailable()
            upstream = _open_avatar_stream_with_retry(intake.avatar_url, range_header)
    except SignSpeakError as exc:
        log.warning('Avatar stream failed: code=%s', exc.code)
        return _avatar_unavailable()

    if upstream.status_code not in (200, 206):
        status_code = upstream.status_code
        upstream.close()
        if status_code == 416:
            return JsonResponse({'error': 'Requested video range is not available.'}, status=416)
        return _avatar_unavailable()

    content_type = upstream.headers.get('Content-Type') or intake.avatar_mime_type or 'video/mp4'
    if not content_type.startswith('video/'):
        content_type = intake.avatar_mime_type or 'video/mp4'
    response = StreamingHttpResponse(
        _iter_upstream(upstream),
        status=upstream.status_code,
        content_type=content_type,
    )
    content_length = upstream.headers.get('Content-Length')
    if content_length:
        response['Content-Length'] = content_length
    content_range = upstream.headers.get('Content-Range')
    if content_range:
        response['Content-Range'] = content_range
    response['Accept-Ranges'] = upstream.headers.get('Accept-Ranges') or 'bytes'
    response['Cache-Control'] = 'private, no-store'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api_view(['POST'])
def ticket_messages(request, pk):
    throttled = _throttled(MessageThrottle, request)
    if throttled:
        return throttled

    intake = Intake.objects.select_related('recognition').filter(pk=pk).first()
    if not intake:
        return Response({'error': 'Not found'}, status=404)
    if not _patient_authorized(intake, _request_patient_token(request)):
        return Response({'error': 'Valid patient session required.'}, status=403)

    source = request.data.get('source', TicketMessage.SOURCE_TYPED)
    if source not in (
        TicketMessage.SOURCE_TYPED,
        TicketMessage.SOURCE_ASL,
        TicketMessage.SOURCE_ESCALATION,
    ):
        return Response({'error': 'Invalid reply type'}, status=400)

    now = timezone.now()
    if source == TicketMessage.SOURCE_ESCALATION:
        with transaction.atomic():
            TicketMessage.objects.create(
                intake=intake,
                sender=TicketMessage.SENDER_PATIENT,
                source=TicketMessage.SOURCE_ESCALATION,
                text='Patient requested a human ASL interpreter.',
                mode='human',
                confirmed=False,
            )
            intake.status = 'Human interpreter requested'
            intake.save(update_fields=['status'])
        return Response(serialize_ticket(intake), status=201)

    text, error = _clean_message_text(request.data.get('text', ''))
    if error:
        return Response({'error': error}, status=400)

    if source == TicketMessage.SOURCE_TYPED:
        with transaction.atomic():
            TicketMessage.objects.create(
                intake=intake,
                sender=TicketMessage.SENDER_PATIENT,
                source=TicketMessage.SOURCE_TYPED,
                text=text,
                mode='typed',
                confirmed=True,
            )
            intake.status = 'Patient replied'
            intake.save(update_fields=['status'])
        return Response(serialize_ticket(intake), status=201)

    raw_id = request.data.get('recognition_id')
    raw_token = request.data.get('recognition_token')
    with transaction.atomic():
        recognition, recognition_error = _consume_recognition(raw_id, raw_token, now)
        if recognition_error:
            return recognition_error
        TicketMessage.objects.create(
            intake=intake,
            sender=TicketMessage.SENDER_PATIENT,
            source=TicketMessage.SOURCE_ASL,
            text=text,
            mode=recognition.mode,
            confirmed=True,
            recognition=recognition,
        )
        intake.status = 'Patient replied'
        intake.save(update_fields=['status'])
    return Response(serialize_ticket(intake), status=201)


@api_view(['GET', 'PATCH'])
def detail(request, pk):
    intake = (
        Intake.objects.select_related('recognition')
        .prefetch_related('feedback')
        .filter(pk=pk)
        .first()
    )
    if not intake:
        return Response({'error': 'Not found'}, status=404)

    if request.method == 'PATCH':
        if not _is_staff(request):
            return Response({'error': 'Staff login required.'}, status=403)
        reply = request.data.get('reply')
        if reply not in REPLIES:
            return Response({'error': 'Invalid reply'}, status=400)
        intake.reply = reply
        intake.status = 'Staff responded'
        intake.save(update_fields=['reply', 'status'])
        TicketMessage.objects.create(
            intake=intake,
            sender=TicketMessage.SENDER_STAFF,
            source=TicketMessage.SOURCE_STAFF_REPLY,
            text=reply,
            mode='',
            confirmed=True,
        )
        if (
            intake.avatar_status != Intake.AVATAR_STATUS_READY
            or intake.avatar_text != reply
            or not intake.avatar_job_id
            or not intake.avatar_url
        ):
            _refresh_avatar_for_reply(intake, reply)
        return Response(serialize_ticket(intake))

    if _is_staff(request):
        return Response(serialize_ticket(intake))
    if not _patient_authorized(intake, _request_patient_token(request)):
        return Response({'error': 'Valid patient session required.'}, status=403)
    return Response(serialize_ticket(intake))


@api_view(['POST'])
def feedback(request, pk):
    throttled = _throttled(FeedbackThrottle, request)
    if throttled:
        return throttled

    intake = (
        Intake.objects.select_related('recognition')
        .prefetch_related('feedback')
        .filter(pk=pk)
        .first()
    )
    if not intake:
        return Response({'error': 'Not found'}, status=404)
    if not _is_staff(request) and not _patient_authorized(intake, _request_patient_token(request)):
        return Response({'error': 'Valid patient session required.'}, status=403)

    recognition = intake.recognition
    if not recognition:
        return Response({'error': 'Feedback applies only to recognized requests.'}, status=400)

    rating = request.data.get('rating')
    if rating not in (Feedback.RATING_GOOD, Feedback.RATING_BAD):
        return Response({'error': 'Rating must be good or bad'}, status=400)
    correction = request.data.get('correction', '') or ''
    comment = request.data.get('comment', '') or ''
    raw_segment = request.data.get('segment_id', '') or ''
    if not isinstance(correction, str) or not isinstance(comment, str) or not isinstance(raw_segment, str):
        return Response({'error': 'Invalid feedback fields'}, status=400)
    correction = correction.strip()
    comment = comment.strip()
    segment_id = raw_segment.strip()
    if len(correction) > 2000 or len(comment) > 2000:
        return Response({'error': 'Feedback text must be 2000 characters or fewer'}, status=400)

    provider_segments = _public_segments(recognition.provider_segments)
    if recognition.mode == Recognition.MODE_LIVE:
        if not provider_segments:
            return Response({'error': 'No provider segments available for feedback.'}, status=400)
        valid_ids = {item['id'] for item in provider_segments}
        if segment_id not in valid_ids:
            return Response({'error': 'Unknown segment for this request.'}, status=400)
    else:
        segment_id = '' if segment_id in ('', 'mock') else segment_id[:120]

    item = Feedback.objects.create(
        intake=intake,
        segment_id=segment_id,
        rating=rating,
        correction=correction,
        comment=comment,
        provider_status='local_only',
    )

    if recognition.mode == Recognition.MODE_LIVE:
        try:
            provider_result = submit_feedback(segment_id, rating, correction, comment)
            item.sent_to_provider = True
            item.provider_status = 'sent'
            provider_id = provider_result.get('id')
            item.provider_feedback_id = str(provider_id)[:120] if provider_id else ''
            item.save(update_fields=['sent_to_provider', 'provider_status', 'provider_feedback_id'])
        except SignSpeakError as exc:
            log.warning('Provider feedback failed: code=%s', exc.code)
            item.provider_status = 'failed'
            item.provider_error = str(exc.code)[:200]
            item.save(update_fields=['provider_status', 'provider_error'])
        except Exception as exc:
            log.warning('Provider feedback failed: %s', type(exc).__name__)
            item.provider_status = 'failed'
            item.provider_error = type(exc).__name__[:200]
            item.save(update_fields=['provider_status', 'provider_error'])

    payload = _serialize_feedback(item)
    if recognition.mode == Recognition.MODE_MOCK:
        payload['message'] = 'Local demo feedback saved. Mock mode does not send feedback to a provider.'
    elif item.sent_to_provider:
        payload['message'] = 'Feedback sent to Sign-Speak.'
    else:
        payload['message'] = 'Feedback saved locally, but the provider did not accept it.'
    return Response(payload, status=201)


@api_view(['GET'])
@ensure_csrf_cookie
def csrf(request):
    return Response({'ok': True})


@api_view(['POST'])
def login_view(request):
    throttled = _throttled(LoginThrottle, request)
    if throttled:
        return throttled
    try:
        SessionAuthentication().enforce_csrf(request)
    except Exception:
        return Response({'error': 'CSRF verification failed. Refresh and try again.'}, status=403)
    username = request.data.get('username', '')
    password = request.data.get('password', '')
    if not isinstance(username, str) or not isinstance(password, str):
        return Response({'error': 'Invalid staff credentials'}, status=401)
    user = authenticate(request, username=username.strip(), password=password)
    if user is None or not user.is_active or not user.is_staff:
        return Response({'error': 'Invalid staff credentials'}, status=401)
    auth_login(request, user)
    return Response({'authenticated': True, 'staff': True, 'username': user.username})


@api_view(['POST'])
def logout_view(request):
    if _is_staff(request):
        try:
            SessionAuthentication().enforce_csrf(request)
        except Exception:
            return Response({'error': 'CSRF verification failed. Refresh and try again.'}, status=403)
        auth_logout(request)
    return Response({'ok': True})


@api_view(['GET'])
def me(request):
    user = getattr(request, 'user', None)
    if user and user.is_authenticated and user.is_staff:
        return Response({'authenticated': True, 'staff': True, 'username': user.username})
    return Response({'authenticated': False, 'staff': False})
