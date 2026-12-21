from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from checkin.models import DemoUsage, Intake, Recognition


class Command(BaseCommand):
    help = 'Delete intake data older than RETENTION_DAYS and stale unused recognitions.'

    def handle(self, *args, **options):
        now = timezone.now()
        cutoff = now - timedelta(days=settings.RETENTION_DAYS)
        intakes_deleted, _ = Intake.objects.filter(created__lt=cutoff).delete()
        stale_recognitions, _ = Recognition.objects.filter(
            intake__isnull=True,
            ticket_message__isnull=True,
            created_at__lt=now - timedelta(days=1),
        ).delete()
        DemoUsage.objects.filter(day__lt=cutoff.date()).delete()
        self.stdout.write(
            f'Purged {intakes_deleted} intake-related rows older than '
            f'{settings.RETENTION_DAYS} days and {stale_recognitions} stale recognition rows.'
        )
