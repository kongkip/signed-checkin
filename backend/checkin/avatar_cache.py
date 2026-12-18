"""Server-side cache of signing-avatar videos for fixed staff replies.

Generating an ASL avatar video through Sign-Speak takes several seconds. The
fixed reply list is small and contains no patient data, so successful
generations are saved once and indexed by normalized reply text plus the
configured avatar model/id. Later tickets reusing the same fixed reply load
the saved bytes directly instead of calling the provider again.
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass
from datetime import datetime, timezone as dt_timezone

from django.utils import timezone

from .models import CachedAvatarReply
from .sign_speak import SignSpeakError, avatar_config, open_avatar_stream

log = logging.getLogger(__name__)

CACHE_VERSION = 'v1'
MAX_CACHED_AVATAR_BYTES = 30 * 1024 * 1024


@dataclass(frozen=True)
class CachedAvatarVideo:
    data: bytes
    mime_type: str


def normalize_reply_text(reply_text):
    """Normalize a fixed reply so whitespace/case variants share one entry."""
    return ' '.join(str(reply_text or '').split()).casefold()[:250]


def avatar_cache_key(reply_text):
    model, avatar_id = avatar_config()
    material = '\n'.join([
        CACHE_VERSION,
        normalize_reply_text(reply_text),
        model,
        avatar_id,
    ])
    return hashlib.sha256(material.encode('utf-8')).hexdigest()


def _open_stream_with_retry(url):
    # Imported through module attribute so tests can replace open_avatar_stream.
    try:
        return open_avatar_stream(url, None)
    except SignSpeakError as exc:
        if exc.code != 'network_error':
            raise
        return open_avatar_stream(url, None)


def _looks_like_video(data):
    return len(data) >= 8 and (
        data[4:8] == b'ftyp'
        or data[4:8] in (b'moov', b'mdat', b'wide', b'free')
        or data[:4] == b'\x1a\x45\xdf\xa3'
    )


def download_avatar_video(url):
    """Download one generated avatar video for caching, or return None."""
    upstream = None
    try:
        upstream = _open_stream_with_retry(url)
        if upstream.status_code not in (200, 206):
            return None
        raw_type = (upstream.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        if raw_type.startswith('video/'):
            mime_type = raw_type[:80]
        elif raw_type in ('', 'binary/octet-stream', 'application/octet-stream'):
            # The provider storage gateway returns generated MP4 bytes with a
            # generic binary content type; the container signature is checked
            # after the download instead.
            mime_type = 'video/mp4'
        else:
            return None
        content_length = upstream.headers.get('Content-Length')
        if content_length:
            try:
                if int(content_length) > MAX_CACHED_AVATAR_BYTES:
                    return None
            except ValueError:
                pass
        chunks = []
        total = 0
        for chunk in upstream.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_CACHED_AVATAR_BYTES:
                return None
            chunks.append(chunk)
        if total <= 0:
            return None
        data = b''.join(chunks)
        if not _looks_like_video(data):
            return None
        return CachedAvatarVideo(data=data, mime_type=mime_type)
    except SignSpeakError as exc:
        log.warning('Avatar cache download failed: code=%s', exc.code)
        return None
    except Exception as exc:
        log.warning('Avatar cache download failed: %s', type(exc).__name__)
        return None
    finally:
        if upstream is not None:
            try:
                upstream.close()
            except Exception:
                pass


def _parse_result_metadata(result):
    expires = result.get('expires_at') or 0
    try:
        expires_at = datetime.fromtimestamp(int(expires), tz=dt_timezone.utc) if expires else None
    except (ValueError, OSError, OverflowError):
        expires_at = None
    duration = result.get('duration_sec')
    if isinstance(duration, bool) or not isinstance(duration, (int, float)):
        duration = None
    mime_type = str(result.get('mime_type') or 'video/mp4')[:80]
    if not mime_type.startswith('video/'):
        mime_type = 'video/mp4'
    model, avatar_id = avatar_config()
    return {
        'job_id': str(result.get('job_id') or '')[:120],
        'file_id': str(result.get('file_id') or '')[:120],
        'provider_model': str(result.get('model') or model)[:120],
        'provider_avatar': str(result.get('avatar') or avatar_id)[:120],
        'url': str(result.get('url') or ''),
        'url_expires_at': expires_at,
        'mime_type': mime_type,
        'duration_sec': float(duration) if duration is not None else None,
    }


def cache_generated_avatar(reply_text, result):
    """Store provider metadata and try to save the generated video bytes.

    Download failures are non-fatal: the provider metadata is still reused and
    the existing proxy streaming path remains available as a fallback.
    """
    key = avatar_cache_key(reply_text)
    normalized = normalize_reply_text(reply_text)
    try:
        entry, _created = CachedAvatarReply.objects.get_or_create(
            key=key,
            defaults={
                'reply_text': str(reply_text)[:250],
                'normalized_text': normalized,
            },
        )
    except Exception as exc:
        log.warning('Avatar cache metadata save failed: %s', type(exc).__name__)
        return None

    metadata = _parse_result_metadata(result)
    for field, value in metadata.items():
        setattr(entry, field, value)
    entry.reply_text = str(reply_text)[:250]
    entry.normalized_text = normalized

    if not entry.video_size:
        downloaded = download_avatar_video(metadata['url']) if metadata['url'] else None
        if downloaded is not None and downloaded.data:
            entry.video = downloaded.data
            entry.video_size = len(downloaded.data)
            entry.mime_type = downloaded.mime_type

    entry.save()
    return entry


def cached_avatar_for_reply(reply_text):
    if not str(reply_text or '').strip():
        return None
    return CachedAvatarReply.objects.filter(key=avatar_cache_key(reply_text)).first()


def cached_avatar_for_key(key):
    if not key:
        return None
    return CachedAvatarReply.objects.filter(key=key).first()


def cached_avatar_bytes(entry):
    if entry is None or not entry.video_size or entry.video is None:
        return None
    data = bytes(entry.video)
    return data if data else None
