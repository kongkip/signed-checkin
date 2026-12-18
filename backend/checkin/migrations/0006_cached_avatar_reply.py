import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('checkin', '0005_intake_stage_and_timestamps'),
    ]

    operations = [
        migrations.AddField(
            model_name='intake',
            name='avatar_cache_key',
            field=models.CharField(blank=True, default='', max_length=64),
            preserve_default=False,
        ),
        migrations.CreateModel(
            name='CachedAvatarReply',
            fields=[
                (
                    'id',
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name='ID',
                    ),
                ),
                ('key', models.CharField(max_length=64, unique=True)),
                ('reply_text', models.CharField(max_length=250)),
                ('normalized_text', models.CharField(db_index=True, max_length=250)),
                ('provider_model', models.CharField(blank=True, max_length=120)),
                ('provider_avatar', models.CharField(blank=True, max_length=120)),
                ('job_id', models.CharField(blank=True, max_length=120)),
                ('file_id', models.CharField(blank=True, max_length=120)),
                ('url', models.TextField(blank=True)),
                ('url_expires_at', models.DateTimeField(blank=True, null=True)),
                ('mime_type', models.CharField(default='video/mp4', max_length=80)),
                ('duration_sec', models.FloatField(blank=True, null=True)),
                ('video', models.BinaryField(blank=True, null=True)),
                ('video_size', models.PositiveIntegerField(default=0)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
    ]
