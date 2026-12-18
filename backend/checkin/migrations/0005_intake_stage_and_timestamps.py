from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('checkin', '0004_ticketmessage'),
    ]

    operations = [
        migrations.AddField(
            model_name='intake',
            name='stage',
            field=models.CharField(
                choices=[
                    ('awaiting', 'Awaiting review'),
                    ('in_review', 'In progress'),
                    ('interpreter_requested', 'Interpreter requested'),
                    ('interpreter_arranged', 'Interpreter arranged'),
                    ('interpreter_connected', 'Interpreter connected'),
                    ('completed', 'Completed'),
                ],
                default='awaiting',
                max_length=24,
            ),
        ),
        migrations.AddField(
            model_name='intake',
            name='stage_updated_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
