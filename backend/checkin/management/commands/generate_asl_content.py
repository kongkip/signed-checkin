from django.core.management.base import BaseCommand, CommandError

from checkin.asl_assets import sync_static_assets


class Command(BaseCommand):
    help = (
        'Generate missing or outdated static ASL videos from the central content registry. '
        'Generated assets are cached and marked unreviewed. Requires AVATAR_MODE=live and '
        'SIGN_SPEAK_API_KEY when provider calls are needed; reviewed/human replacements are never overwritten.'
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Report which entries are missing or outdated without generating videos.',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Regenerate AI-generated assets even when current (never overwrites reviewed/human videos).',
        )
        parser.add_argument(
            '--id',
            dest='ids',
            action='append',
            default=None,
            help='Only sync this stable content ID (repeatable).',
        )

    def handle(self, *args, **options):
        try:
            results = sync_static_assets(
                options.get('ids'),
                dry_run=options['dry_run'],
                force=options['force'],
            )
        except ValueError as exc:
            raise CommandError(str(exc)) from exc

        counts = {}
        for item in results:
            counts[item['status']] = counts.get(item['status'], 0) + 1
        summary = ', '.join(f'{status}={count}' for status, count in sorted(counts.items()))
        self.stdout.write(f'Static ASL content: {len(results)} entries; {summary}')

        for item in results:
            if item['status'] == 'current':
                continue
            detail = f" ({item['reason']})" if item.get('reason') else ''
            origin = f" origin={item['origin']}" if item.get('origin') else ''
            review = f" review={item['review_status']}" if item.get('review_status') else ''
            self.stdout.write(f"  {item['id']}: {item['status']}{detail}{origin}{review}")

        if counts.get('skipped_mock'):
            self.stdout.write(
                'AVATAR_MODE=mock: missing or outdated videos were skipped without provider calls. '
                'Set AVATAR_MODE=live and SIGN_SPEAK_API_KEY to generate them.'
            )

        failed = [
            item for item in results
            if item['status'] == 'failed' or item['status'] == 'missing_reviewed_file'
        ]
        if failed:
            raise CommandError(f'{len(failed)} static ASL asset(s) failed to update.')
