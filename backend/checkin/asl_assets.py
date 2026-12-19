"""Static ASL video asset storage, resolution, generation and import.

Generated static videos are cached on disk under ``settings.ASL_ASSET_DIR`` and
mirrored in :class:`StaticAslAsset`. Provider jobs are also recorded in the
existing ``CachedAvatarReply`` table keyed by normalized text plus avatar
configuration, so re-running the sync command or sharing the same source text
across content IDs does not make duplicate Sign-Speak API calls.
"""

from __future__ import annotations

import hashlib
import logging
import os
from pathlib import Path

from django.conf import settings
from django.utils import timezone

from .asl_registry import (
    ORIGIN_GENERATED,
    ORIGIN_HUMAN_RECORDED,
    ORIGIN_REVIEWED_AVATAR,
    REVIEW_REVIEWED,
    REVIEW_UNREVIEWED,
    all_entries,
    get_entry,
)
from .avatar_cache import (
    MAX_CACHED_AVATAR_BYTES,
    cache_generated_avatar,
    cached_avatar_bytes,
    cached_avatar_for_reply,
)
from .models import StaticAslAsset
from .sign_speak import SignSpeakError, avatar_config, generate_avatar, provider_avatar_mode

log = logging.getLogger(__name__)

REVIEWED_ORIGINS = (ORIGIN_REVIEWED_AVATAR, ORIGIN_HUMAN_RECORDED)
VALID_IMPORT_ORIGINS = (ORIGIN_REVIEWED_AVATAR, ORIGIN_HUMAN_RECORDED)
VALID_REVIEW_STATUSES = (REVIEW_UNREVIEWED, REVIEW_REVIEWED)


def asset_root():
    return Path(settings.ASL_ASSET_DIR)


def asset_file_path(relative_path):
    """Resolve a registry/DB relative path, rejecting traversal outside root."""
    root = asset_root().resolve()
    candidate = (root / str(relative_path or '')).resolve()
    if candidate != root and root not in candidate.parents:
        raise ValueError('Invalid ASL asset path')
    return candidate


def source_hash(text):
    normalized = ' '.join(str(text or '').split()).casefold()
    return hashlib.sha256(normalized.encode('utf-8')).hexdigest()


def _looks_like_video(data):
    return len(data) >= 8 and (
        data[4:8] == b'ftyp'
        or data[4:8] in (b'moov', b'mdat', b'wide', b'free')
        or data[:4] == b'\x1a\x45\xdf\xa3'
    )


def _file_has_video(path):
    try:
        return path.is_file() and path.stat().st_size > 0
    except OSError:
        return False


def _write_video_file(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.tmp')
    temp.write_bytes(data)
    os.replace(temp, path)


def _current_provider_config():
    model, avatar_id = avatar_config()
    return model, avatar_id


def resolve_effective_asset(entry):
    """Return API-safe metadata for one registry entry, including availability."""
    content_id = entry['id']
    canonical_path = entry['video_path']
    default_origin = entry.get('origin') or ORIGIN_GENERATED
    default_review = entry.get('review_status') or REVIEW_UNREVIEWED
    current_hash = source_hash(entry['source_text'])
    model, avatar_id = _current_provider_config()

    base = {
        'id': content_id,
        'category': entry['category'],
        'source_text': entry['source_text'],
        'video_path': canonical_path,
        'review_status': default_review,
        'origin': default_origin,
        'available': False,
        'outdated': False,
        'duration_sec': None,
        'mime_type': 'video/mp4',
        'updated_at': None,
    }

    record = StaticAslAsset.objects.filter(content_id=content_id).first()
    if record is not None:
        relative_path = record.video_path or canonical_path
        try:
            path = asset_file_path(relative_path)
        except ValueError:
            path = None
        exists = path is not None and _file_has_video(path)
        hash_current = record.source_hash == current_hash
        generated = record.origin == ORIGIN_GENERATED
        config_current = (
            record.provider_model == model and record.provider_avatar == avatar_id
        )
        outdated = (not hash_current) or (generated and not config_current)
        # A video whose source text or avatar configuration changed is stale and
        # should not be played as if it matched the current copy.
        available = exists and not outdated
        base.update({
            'video_path': relative_path,
            'review_status': record.review_status,
            'origin': record.origin,
            'available': bool(available),
            'outdated': bool(outdated),
            'duration_sec': record.duration_sec,
            'mime_type': record.mime_type or 'video/mp4',
            'updated_at': record.updated_at.isoformat() if record.updated_at else None,
        })
        return base

    try:
        path = asset_file_path(canonical_path)
    except ValueError:
        path = None
    if path is not None and _file_has_video(path):
        base['available'] = True
    return base


def serialized_registry():
    return [resolve_effective_asset(entry) for entry in all_entries()]


def _upsert_record(entry, *, origin, review_status, **extra):
    defaults = {
        'source_text': entry['source_text'],
        'source_hash': source_hash(entry['source_text']),
        'video_path': entry['video_path'],
        'origin': origin,
        'review_status': review_status,
        **extra,
    }
    record, _created = StaticAslAsset.objects.update_or_create(
        content_id=entry['id'],
        defaults=defaults,
    )
    return record


def _sync_one(entry, *, dry_run=False, force=False):
    content_id = entry['id']
    text = entry['source_text']
    current_hash = source_hash(text)
    model, avatar_id = _current_provider_config()
    path = asset_file_path(entry['video_path'])
    file_exists = _file_has_video(path)
    record = StaticAslAsset.objects.filter(content_id=content_id).first()

    if record is not None and record.origin in REVIEWED_ORIGINS:
        if not file_exists:
            return {
                'id': content_id,
                'status': 'missing_reviewed_file',
                'origin': record.origin,
                'review_status': record.review_status,
            }
        outdated = record.source_hash != current_hash
        return {
            'id': content_id,
            'status': 'outdated_reviewed' if outdated else 'reviewed_current',
            'origin': record.origin,
            'review_status': record.review_status,
        }

    if record is None and file_exists:
        default_origin = entry.get('origin') or ORIGIN_GENERATED
        default_review = entry.get('review_status') or REVIEW_UNREVIEWED
        if not dry_run:
            record = _upsert_record(
                entry,
                origin=default_origin,
                review_status=default_review,
                mime_type='video/mp4',
                generated_at=timezone.now(),
            )
        return {
            'id': content_id,
            'status': 'adopted_existing',
            'origin': default_origin,
            'review_status': default_review,
        }

    if (
        record is not None
        and record.origin == ORIGIN_GENERATED
        and file_exists
        and record.source_hash == current_hash
        and record.provider_model == model
        and record.provider_avatar == avatar_id
        and not force
    ):
        return {'id': content_id, 'status': 'current'}

    if not file_exists:
        reason = 'missing'
    elif record is not None and record.source_hash != current_hash:
        reason = 'outdated'
    elif record is not None and (
        record.provider_model != model or record.provider_avatar != avatar_id
    ):
        reason = 'provider_changed'
    else:
        reason = 'forced'

    if dry_run:
        return {'id': content_id, 'status': 'would_generate', 'reason': reason}

    # Reuse a previously generated video for the same text and avatar config
    # before making another provider call.
    cached_entry = cached_avatar_for_reply(text)
    cached_bytes = cached_avatar_bytes(cached_entry)
    if cached_bytes:
        _write_video_file(path, cached_bytes)
        _upsert_record(
            entry,
            origin=ORIGIN_GENERATED,
            review_status=REVIEW_UNREVIEWED,
            provider_model=cached_entry.provider_model,
            provider_avatar=cached_entry.provider_avatar,
            provider_job_id=cached_entry.job_id,
            cache_key=cached_entry.key,
            mime_type=cached_entry.mime_type or 'video/mp4',
            duration_sec=cached_entry.duration_sec,
            generated_at=cached_entry.created_at or timezone.now(),
        )
        return {'id': content_id, 'status': 'copied_from_cache', 'reason': reason}

    if provider_avatar_mode() != 'live':
        return {'id': content_id, 'status': 'skipped_mock', 'reason': reason}

    try:
        result = generate_avatar(text)
    except SignSpeakError as exc:
        log.warning('Static ASL generation failed: id=%s code=%s', content_id, exc.code)
        return {'id': content_id, 'status': 'failed', 'reason': str(exc.code)[:80]}
    except TimeoutError:
        log.warning('Static ASL generation timed out: id=%s', content_id)
        return {'id': content_id, 'status': 'failed', 'reason': 'timeout'}
    except Exception as exc:
        log.warning('Static ASL generation failed: id=%s error=%s', content_id, type(exc).__name__)
        return {'id': content_id, 'status': 'failed', 'reason': type(exc).__name__[:80]}

    if result.get('mode') != 'live' or not result.get('url') or not result.get('job_id'):
        return {'id': content_id, 'status': 'skipped_mock', 'reason': reason}

    cached_new = cache_generated_avatar(text, result)
    video_bytes = cached_avatar_bytes(cached_new) if cached_new is not None else None
    if not video_bytes:
        return {'id': content_id, 'status': 'failed', 'reason': 'video_download'}

    _write_video_file(path, video_bytes)
    duration = None
    if cached_new is not None and cached_new.duration_sec is not None:
        duration = cached_new.duration_sec
    elif isinstance(result.get('duration_sec'), (int, float)) and not isinstance(
        result.get('duration_sec'), bool
    ):
        duration = float(result['duration_sec'])
    _upsert_record(
        entry,
        origin=ORIGIN_GENERATED,
        review_status=REVIEW_UNREVIEWED,
        provider_model=(cached_new.provider_model if cached_new else result.get('model') or model),
        provider_avatar=(cached_new.provider_avatar if cached_new else result.get('avatar') or avatar_id),
        provider_job_id=str(result.get('job_id') or '')[:120],
        cache_key=cached_new.key if cached_new is not None else '',
        mime_type=(cached_new.mime_type if cached_new else result.get('mime_type')) or 'video/mp4',
        duration_sec=duration,
        generated_at=timezone.now(),
    )
    return {'id': content_id, 'status': 'generated', 'reason': reason}


def sync_static_assets(ids=None, *, dry_run=False, force=False):
    """Generate missing or outdated static ASL videos.

    Reviewed avatar and human-recorded replacements are never overwritten.
    """
    entries = all_entries()
    if ids:
        requested = list(dict.fromkeys(ids))
        known = {entry['id'] for entry in entries}
        unknown = [content_id for content_id in requested if content_id not in known]
        if unknown:
            raise ValueError('Unknown ASL content ID(s): ' + ', '.join(unknown))
        wanted = set(requested)
        entries = [entry for entry in entries if entry['id'] in wanted]
    return [
        _sync_one(entry, dry_run=dry_run, force=force)
        for entry in entries
    ]


def import_reviewed_video(
    content_id,
    source_path,
    *,
    origin=ORIGIN_HUMAN_RECORDED,
    review_status=REVIEW_REVIEWED,
):
    """Replace one generated video with a reviewed avatar or human recording."""
    entry = get_entry(content_id)
    if entry is None:
        raise ValueError(f'Unknown ASL content ID: {content_id}')
    if origin not in VALID_IMPORT_ORIGINS:
        raise ValueError('Origin must be reviewed_avatar or human_recorded')
    if review_status not in VALID_REVIEW_STATUSES:
        raise ValueError('Review status must be reviewed or unreviewed')

    source = Path(source_path)
    data = source.read_bytes()
    if len(data) <= 0:
        raise ValueError('Video file is empty')
    if len(data) > MAX_CACHED_AVATAR_BYTES:
        raise ValueError('Video file is too large')
    if not _looks_like_video(data):
        raise ValueError('File does not look like a supported video')

    path = asset_file_path(entry['video_path'])
    _write_video_file(path, data)
    lower = source.name.lower()
    mime_type = (
        'video/webm' if lower.endswith('.webm')
        else 'video/quicktime' if lower.endswith('.mov')
        else 'video/mp4'
    )
    _upsert_record(
        entry,
        origin=origin,
        review_status=review_status,
        provider_model='',
        provider_avatar='',
        provider_job_id='',
        cache_key='',
        mime_type=mime_type,
        duration_sec=None,
        generated_at=timezone.now(),
    )
    return resolve_effective_asset(entry)
