from django.core.management.base import BaseCommand, CommandError

from checkin.asl_assets import import_reviewed_video


class Command(BaseCommand):
    help = (
        'Replace one generated static ASL video with a reviewed avatar video or '
        'human-recorded ASL video without changing UI components.'
    )

    def add_arguments(self, parser):
        parser.add_argument('--id', dest='content_id', required=True, help='Stable registry content ID.')
        parser.add_argument('--file', dest='source_file', required=True, help='Path to the MP4/WebM/MOV video.')
        parser.add_argument(
            '--origin',
            choices=['reviewed_avatar', 'human_recorded'],
            default='human_recorded',
            help='Where the replacement video came from (default: human_recorded).',
        )
        parser.add_argument(
            '--review-status',
            choices=['reviewed', 'unreviewed'],
            default='reviewed',
            help='Internal review status (default: reviewed).',
        )

    def handle(self, *args, **options):
        try:
            asset = import_reviewed_video(
                options['content_id'],
                options['source_file'],
                origin=options['origin'],
                review_status=options['review_status'],
            )
        except (OSError, ValueError) as exc:
            raise CommandError(str(exc)) from exc
        self.stdout.write(
            f"Imported {asset['id']} as {asset['origin']} "
            f"({asset['review_status']}) at {asset['video_path']}."
        )
