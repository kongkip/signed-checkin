import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = 'Create or update the local demo staff account from STAFF_USERNAME/STAFF_PASSWORD.'

    def handle(self, *args, **options):
        username = os.getenv('STAFF_USERNAME', '').strip()
        password = os.getenv('STAFF_PASSWORD', '')
        if not username or not password:
            self.stdout.write(
                'STAFF_USERNAME/STAFF_PASSWORD not set; skipping demo staff account.'
            )
            return

        User = get_user_model()
        user, created = User.objects.get_or_create(
            username=username,
            defaults={'is_staff': True, 'is_active': True, 'is_superuser': False},
        )
        changed = created
        if not user.is_staff or not user.is_active or user.is_superuser:
            user.is_staff = True
            user.is_active = True
            user.is_superuser = False
            changed = True
        if not user.check_password(password):
            user.set_password(password)
            changed = True
        if changed:
            user.save()
        action = 'created/updated' if changed else 'unchanged'
        self.stdout.write(self.style.SUCCESS(f'Demo staff account "{username}" {action}.'))
