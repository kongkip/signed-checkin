"""Temporary import of a public YouTube video for the local demo.

The app does not persist videos. A YouTube link is resolved server-side (the
browser never talks to YouTube and only allow-listed YouTube hosts are
accepted), a small MP4 copy is downloaded into a caller-owned temporary
directory, streamed back to the browser, and deleted afterwards.
"""

from __future__ import annotations

import logging
import math
import os
import re
import shutil
import subprocess
import time
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

log = logging.getLogger(__name__)

ALLOWED_HOSTS = frozenset({
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com',
    'youtu.be',
    'www.youtu.be',
})
VIDEO_ID_RE = re.compile(r'^[A-Za-z0-9_-]{11}$')
MAX_URL_LENGTH = 500
MAX_HEIGHT = 480
FFMPEG_TIMEOUT_SECONDS = 60


class YouTubeImportError(RuntimeError):
    """User-safe YouTube import failure with an HTTP status for the view."""

    def __init__(self, message, *, code='import_failed', status=400):
        super().__init__(message)
        self.code = code
        self.status = status


@dataclass(frozen=True)
class YouTubeReference:
    video_id: str
    canonical_url: str


@dataclass(frozen=True)
class YouTubeVideo:
    path: str
    filename: str
    content_type: str
    size: int
    duration: float
    title: str
    has_audio: bool


def _invalid_url():
    return YouTubeImportError(
        'That doesn’t look like a YouTube video link. Copy the link from the video page.',
        code='invalid_url',
    )


def parse_youtube_url(raw_url):
    """Return a canonical YouTube watch URL or raise YouTubeImportError."""
    if not isinstance(raw_url, str):
        raise YouTubeImportError('Paste a YouTube link first.', code='invalid_url')
    candidate = raw_url.strip()
    if not candidate or len(candidate) > MAX_URL_LENGTH:
        raise YouTubeImportError('Paste a YouTube link first.', code='invalid_url')

    parsed = urlparse(candidate)
    if parsed.scheme not in ('http', 'https'):
        raise _invalid_url()
    if parsed.username or parsed.password:
        raise _invalid_url()
    try:
        port = parsed.port
    except ValueError as exc:
        raise _invalid_url() from exc
    if port not in (None, 80, 443):
        raise _invalid_url()
    host = (parsed.hostname or '').lower().rstrip('.')
    if host not in ALLOWED_HOSTS:
        raise _invalid_url()

    parts = [part for part in parsed.path.split('/') if part]
    video_id = ''
    if host in ('youtu.be', 'www.youtu.be'):
        if parts:
            video_id = parts[0]
    elif parts[:1] == ['watch']:
        video_id = (parse_qs(parsed.query).get('v') or [''])[0]
    elif len(parts) >= 2 and parts[0] in ('shorts', 'embed', 'live', 'v'):
        video_id = parts[1]
    if not VIDEO_ID_RE.match(video_id):
        raise _invalid_url()

    return YouTubeReference(
        video_id=video_id,
        canonical_url=f'https://www.youtube.com/watch?v={video_id}',
    )


def _import_pytubefix():
    try:
        from pytubefix import YouTube
        from pytubefix import exceptions as pytube_exceptions
    except ImportError as exc:
        raise YouTubeImportError(
            'YouTube links are not available on this server. Upload a video file instead.',
            code='unavailable',
            status=503,
        ) from exc
    return YouTube, pytube_exceptions


def _too_large_message(max_bytes):
    return (
        f'That YouTube video is larger than the {max(1, max_bytes // (1024 * 1024))} MB '
        'video limit. Choose a shorter video.'
    )


def _stream_size(stream):
    for attribute in ('filesize', 'filesize_approx'):
        try:
            value = getattr(stream, attribute, None)
        except Exception:
            value = None
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            return int(value)
    return None


def _stream_rank(stream):
    height = getattr(stream, 'height', 0)
    bitrate = getattr(stream, 'bitrate', 0) or 0
    return (
        height if isinstance(height, int) else 0,
        bitrate if isinstance(bitrate, (int, float)) else 0,
    )


def _pick_audio(streams, remaining_bytes):
    candidates = []
    for stream in streams:
        if getattr(stream, 'type', '') != 'audio':
            continue
        if getattr(stream, 'is_live', False):
            continue
        if not str(getattr(stream, 'mime_type', '')).startswith('audio/mp4'):
            continue
        size = _stream_size(stream)
        if size is not None and size > remaining_bytes:
            continue
        candidates.append(stream)
    if not candidates:
        return None
    candidates.sort(key=lambda stream: getattr(stream, 'abr', None) or 0)
    return candidates[0]


def _merge_audio(ffmpeg, video_path, audio_path, directory):
    merged_path = os.path.join(directory, 'merged.mp4')
    try:
        subprocess.run(
            [
                ffmpeg,
                '-y',
                '-loglevel',
                'error',
                '-i',
                video_path,
                '-i',
                audio_path,
                '-c',
                'copy',
                '-movflags',
                '+faststart',
                merged_path,
            ],
            check=True,
            timeout=FFMPEG_TIMEOUT_SECONDS,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning('YouTube audio merge failed: %s', type(exc).__name__)
        return None
    if not os.path.isfile(merged_path) or os.path.getsize(merged_path) <= 0:
        return None
    return merged_path


def _download_stream(stream, *, downloaded, directory, filename, base_bytes):
    """Download one stream, retrying once on a transient failure."""
    last_error = None
    for attempt in range(2):
        downloaded['total'] = base_bytes
        try:
            return stream.download(
                output_path=directory,
                filename=filename,
                skip_existing=False,
                timeout=20,
                max_retries=2,
            )
        except YouTubeImportError:
            raise
        except Exception as exc:
            last_error = exc
            if attempt == 0:
                time.sleep(0.5)
    raise last_error


def _remove_other_files(directory, keep_path):
    try:
        names = os.listdir(directory)
    except OSError:
        return
    for name in names:
        path = os.path.join(directory, name)
        if path != keep_path and os.path.isfile(path):
            try:
                os.remove(path)
            except OSError:
                pass


def _load_video_info(YouTube, pytube_exceptions, url, on_progress):
    """Resolve metadata and streams, retrying one transient network error."""
    attempts = 2
    for attempt in range(attempts):
        try:
            yt = YouTube(url, on_progress_callback=on_progress)
            title = str(yt.title or '').strip()
            raw_duration = yt.length
            streams = list(yt.streams.filter(file_extension='mp4'))
            return title, raw_duration, streams
        except YouTubeImportError:
            raise
        except pytube_exceptions.VideoUnavailable:
            raise
        except Exception:
            if attempt >= attempts - 1:
                raise
            time.sleep(0.5)


def download_youtube_video(raw_url, *, directory, max_bytes, max_seconds):
    """Download one public YouTube video into ``directory``.

    Returns YouTubeVideo on success. Raises YouTubeImportError with a
    user-safe message; the caller owns (and must remove) ``directory``.
    """
    reference = parse_youtube_url(raw_url)
    YouTube, pytube_exceptions = _import_pytubefix()
    downloaded = {'total': 0}

    def on_progress(_stream, chunk, _remaining):
        downloaded['total'] += len(chunk or b'')
        if downloaded['total'] > max_bytes:
            raise YouTubeImportError(_too_large_message(max_bytes), code='too_large')

    try:
        title, raw_duration, streams = _load_video_info(
            YouTube, pytube_exceptions, reference.canonical_url, on_progress
        )
    except YouTubeImportError:
        raise
    except pytube_exceptions.VideoUnavailable as exc:
        raise YouTubeImportError(
            'That YouTube video isn’t available. Check that it is public and try again.',
            code='unavailable',
        ) from exc
    except Exception as exc:
        log.warning('YouTube metadata failed: %s', type(exc).__name__)
        raise YouTubeImportError(
            'Could not read that YouTube video. Check the link and try again.',
            code='upstream_error',
            status=502,
        ) from exc

    try:
        duration = float(raw_duration) if raw_duration is not None else 0.0
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        raise YouTubeImportError(
            'Could not determine the length of that YouTube video. Try a different link.',
            code='invalid_duration',
        )
    if duration > max_seconds:
        raise YouTubeImportError(
            f'That YouTube video is {math.ceil(duration)} seconds long. '
            f'The limit is {int(max_seconds)} seconds.',
            code='too_long',
        )

    live_stream = any(getattr(stream, 'is_live', False) for stream in streams)
    if live_stream:
        raise YouTubeImportError(
            'Live YouTube streams aren’t supported. Use a recorded video.',
            code='live',
        )

    videos = []
    skipped_oversize = False
    for stream in streams:
        if getattr(stream, 'type', '') != 'video':
            continue
        height = getattr(stream, 'height', None)
        if not isinstance(height, int) or height > MAX_HEIGHT:
            continue
        size = _stream_size(stream)
        if size is not None and size > max_bytes:
            skipped_oversize = True
            continue
        videos.append(stream)

    progressive = [stream for stream in videos if not getattr(stream, 'is_adaptive', False)]
    adaptive = [stream for stream in videos if getattr(stream, 'is_adaptive', False)]
    if progressive:
        progressive.sort(key=_stream_rank, reverse=True)
        chosen_video = progressive[0]
        needs_audio = False
    elif adaptive:
        adaptive.sort(key=_stream_rank, reverse=True)
        chosen_video = adaptive[0]
        needs_audio = True
    elif skipped_oversize:
        raise YouTubeImportError(_too_large_message(max_bytes), code='too_large')
    else:
        raise YouTubeImportError(
            'That YouTube video has no MP4 version under 480p and the size limit. '
            'Try a different video.',
            code='unsupported',
        )

    try:
        video_path = _download_stream(
            chosen_video,
            downloaded=downloaded,
            directory=directory,
            filename='video.mp4',
            base_bytes=0,
        )
    except YouTubeImportError:
        raise
    except Exception as exc:
        log.warning('YouTube video download failed: %s', type(exc).__name__)
        raise YouTubeImportError(
            'Could not download that YouTube video. Try again or upload a file instead.',
            code='upstream_error',
            status=502,
        ) from exc
    if not video_path or not os.path.isfile(video_path):
        raise YouTubeImportError(
            'Could not download that YouTube video. Try again or upload a file instead.',
            code='upstream_error',
            status=502,
        )

    ffmpeg = shutil.which('ffmpeg')
    final_path = video_path
    has_audio = not needs_audio
    if needs_audio and ffmpeg:
        video_bytes = os.path.getsize(video_path)
        remaining = max_bytes - video_bytes
        audio_stream = _pick_audio(streams, remaining) if remaining > 0 else None
        audio_path = None
        if audio_stream is not None:
            try:
                audio_path = _download_stream(
                    audio_stream,
                    downloaded=downloaded,
                    directory=directory,
                    filename='audio.mp4',
                    base_bytes=video_bytes,
                )
            except YouTubeImportError:
                raise
            except Exception as exc:
                log.warning('YouTube audio download failed: %s', type(exc).__name__)
                audio_path = None
        if audio_path and os.path.isfile(audio_path):
            merged_path = _merge_audio(ffmpeg, video_path, audio_path, directory)
            if merged_path and os.path.getsize(merged_path) <= max_bytes:
                final_path = merged_path
                has_audio = True

    _remove_other_files(directory, final_path)
    size = os.path.getsize(final_path)
    if size <= 0:
        raise YouTubeImportError(
            'The downloaded YouTube video was empty. Try a different link.',
            code='empty',
        )
    if size > max_bytes:
        raise YouTubeImportError(_too_large_message(max_bytes), code='too_large')

    return YouTubeVideo(
        path=final_path,
        filename=f'youtube-{reference.video_id}.mp4',
        content_type='video/mp4',
        size=size,
        duration=duration,
        title=title[:200],
        has_audio=has_audio,
    )
