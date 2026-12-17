import json
import os

from django.core.management.base import BaseCommand, CommandError

from checkin.sign_speak import SignSpeakError, generate_avatar, list_models, translate


class _VideoFile:
    """File wrapper that exposes the name/content_type attributes the adapter expects."""

    def __init__(self, path):
        self._handle = open(path, 'rb')
        self.name = os.path.basename(path)
        lower = path.lower()
        self.content_type = (
            'video/mp4' if lower.endswith('.mp4')
            else 'video/quicktime' if lower.endswith('.mov')
            else 'video/webm'
        )

    def read(self, *args):
        return self._handle.read(*args)

    def seek(self, *args):
        return self._handle.seek(*args)

    def tell(self):
        return self._handle.tell()

    def close(self):
        self._handle.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False


class Command(BaseCommand):
    help = (
        'List Sign-Speak models available to this account and optionally run live '
        'recognition on a synthetic video or live avatar generation. Requires SIGN_SPEAK_API_KEY.'
    )

    def add_arguments(self, parser):
        parser.add_argument('--modality', default=None, help='Optional model modality filter (slr, slg, asr, tts).')
        parser.add_argument('--video', default=None, help='Path to a synthetic sample video to translate live.')
        parser.add_argument(
            '--avatar-text',
            default=None,
            help='Generate a live ASL signing-avatar video for synthetic text.',
        )

    def handle(self, *args, **options):
        if not os.getenv('SIGN_SPEAK_API_KEY', '').strip():
            raise CommandError('SIGN_SPEAK_API_KEY is not set; cannot verify live Sign-Speak access.')

        try:
            models = list_models(options['modality'])
        except SignSpeakError as exc:
            raise CommandError(f'Model list failed: {exc.code} (HTTP {exc.status})') from exc

        summary = [
            {
                'id': item.get('id'),
                'modality': item.get('modality'),
                'status': item.get('status'),
                'snapshot': item.get('snapshot'),
                'sign_languages': item.get('sign_languages'),
                'fps': item.get('fps'),
            }
            for item in models
            if isinstance(item, dict)
        ]
        self.stdout.write(json.dumps(summary, indent=2))

        configured = os.getenv('SIGN_SPEAK_MODEL', '').strip()
        available_ids = {item.get('id') for item in summary} | {item.get('snapshot') for item in summary}
        if configured:
            found = configured in available_ids
            self.stdout.write(f'Configured SIGN_SPEAK_MODEL={configured}: '
                              f'{"available" if found else "NOT listed in this modality/result"}')

        video_path = options.get('video')
        if video_path:
            try:
                with _VideoFile(video_path) as handle:
                    result = translate(handle, 'appointment', force_live=True)
            except OSError as exc:
                raise CommandError(f'Could not read video: {exc}') from exc
            except (SignSpeakError, TimeoutError) as exc:
                raise CommandError(f'Live recognition failed: {getattr(exc, "code", type(exc).__name__)}') from exc
            self.stdout.write(json.dumps({
                'text': result['text'],
                'uncertain': result['uncertain'],
                'segments': len(result['segments']),
                'confidence': result['confidence'],
                'provider_reported_confidence_present': result['confidence'] is not None,
                'job_id': result['job_id'],
                'model': result['model'],
            }, indent=2))

        avatar_text = options.get('avatar_text')
        if avatar_text:
            try:
                avatar = generate_avatar(avatar_text, force_live=True)
            except (SignSpeakError, TimeoutError) as exc:
                raise CommandError(
                    f'Live avatar generation failed: {getattr(exc, "code", type(exc).__name__)}'
                ) from exc
            self.stdout.write(json.dumps({
                'mode': avatar['mode'],
                'text': avatar.get('text'),
                'job_id': avatar.get('job_id'),
                'model': avatar.get('model'),
                'avatar': avatar.get('avatar'),
                'file_id': avatar.get('file_id'),
                'expires_at': avatar.get('expires_at'),
                'mime_type': avatar.get('mime_type'),
                'duration_sec': avatar.get('duration_sec'),
                'segments': len(avatar.get('segments') or []),
            }, indent=2))
