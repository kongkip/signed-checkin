import re
import shutil
import subprocess
import tempfile

from django.conf import settings
from django.db.models import F
from django.utils import timezone
from rest_framework.authentication import SessionAuthentication

from .models import DemoUsage


class DemoSessionAuthentication(SessionAuthentication):
    def authenticate(self, request):
        # The judge credential is also sent automatically by the browser.
        # Require CSRF for kiosk writes even without a Django staff session.
        self.enforce_csrf(request)
        user = getattr(request._request, 'user', None)
        if user and user.is_active:
            return user, None
        return None


def reserve_provider_operation(operation):
    if not settings.HOSTED_DEMO:
        return True
    limit = settings.DEMO_DAILY_LIMITS[operation]
    if not limit:
        return False
    usage, _ = DemoUsage.objects.get_or_create(day=timezone.now().date(), operation=operation)
    return bool(DemoUsage.objects.filter(pk=usage.pk, count__lt=limit).update(count=F('count') + 1))


def valid_demo_video_duration(upload, max_seconds):
    # Browser-recorded WebM may omit duration metadata. Inspect packet timestamps
    # without decoding. Stopping at the duration limit could miss a timestamp gap.
    with tempfile.NamedTemporaryFile() as video:
        try:
            shutil.copyfileobj(upload, video)
            video.flush()
            result = subprocess.run(
                [
                    'ffmpeg', '-nostdin', '-v', 'error', '-xerror',
                    '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm',
                    '-i', video.name, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
                    '-progress', 'pipe:1', '-f', 'null', '-',
                ],
                capture_output=True,
                text=True,
                timeout=8,
                check=True,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        finally:
            upload.seek(0)
    timestamps = re.findall(r'^out_time_us=(\d+)$', result.stdout, re.MULTILINE)
    return bool(timestamps and 0 < int(timestamps[-1]) <= max_seconds * 1_000_000)
