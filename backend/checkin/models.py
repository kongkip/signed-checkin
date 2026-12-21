import uuid

from django.db import models


class DemoUsage(models.Model):
    day = models.DateField()
    operation = models.CharField(max_length=20)
    count = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['day', 'operation'], name='unique_demo_usage_day_operation'),
        ]


class Recognition(models.Model):
    """Server-side record of one recognition attempt.

    The browser receives an opaque token once; only its SHA-256 hash is stored.
    Provider segment IDs are kept so explicit patient feedback can be forwarded
    to Sign-Speak's /feedback endpoint.
    """

    MODE_MOCK = 'mock'
    MODE_LIVE = 'live'
    MODE_CHOICES = [(MODE_MOCK, 'Mock'), (MODE_LIVE, 'Live')]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token_hash = models.CharField(max_length=64)
    expires_at = models.DateTimeField()
    mode = models.CharField(max_length=10, choices=MODE_CHOICES, default=MODE_MOCK)
    text = models.TextField(blank=True)
    uncertain = models.BooleanField(default=False)
    provider_job_id = models.CharField(max_length=120, blank=True)
    provider_model = models.CharField(max_length=120, blank=True)
    provider_segments = models.JSONField(default=list, blank=True)
    provider_confidence = models.FloatField(null=True, blank=True)
    consumed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']


class Intake(models.Model):
    AVATAR_STATUS_NONE = 'none'
    AVATAR_STATUS_PENDING = 'pending'
    AVATAR_STATUS_READY = 'ready'
    AVATAR_STATUS_FAILED = 'failed'
    AVATAR_STATUS_DISABLED = 'disabled'
    AVATAR_STATUS_CHOICES = [
        (AVATAR_STATUS_NONE, 'None'),
        (AVATAR_STATUS_PENDING, 'Pending'),
        (AVATAR_STATUS_READY, 'Ready'),
        (AVATAR_STATUS_FAILED, 'Failed'),
        (AVATAR_STATUS_DISABLED, 'Disabled'),
    ]

    STAGE_AWAITING = 'awaiting'
    STAGE_IN_REVIEW = 'in_review'
    STAGE_INTERPRETER_REQUESTED = 'interpreter_requested'
    STAGE_INTERPRETER_ARRANGED = 'interpreter_arranged'
    STAGE_INTERPRETER_CONNECTED = 'interpreter_connected'
    STAGE_COMPLETED = 'completed'
    STAGE_CHOICES = [
        (STAGE_AWAITING, 'Awaiting review'),
        (STAGE_IN_REVIEW, 'In progress'),
        (STAGE_INTERPRETER_REQUESTED, 'Interpreter requested'),
        (STAGE_INTERPRETER_ARRANGED, 'Interpreter arranged'),
        (STAGE_INTERPRETER_CONNECTED, 'Interpreter connected'),
        (STAGE_COMPLETED, 'Completed'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=80, blank=True)
    text = models.TextField(blank=True)
    confirmed = models.BooleanField(default=False)
    status = models.CharField(max_length=40, default='Awaiting staff')
    # Operational stage set explicitly by staff (or by patient escalation).
    # `status` above is kept for backwards compatibility with older clients.
    stage = models.CharField(max_length=24, choices=STAGE_CHOICES, default=STAGE_AWAITING)
    stage_updated_at = models.DateTimeField(null=True, blank=True)
    reply = models.CharField(max_length=250, default='Your request has reached reception.')
    recognition = models.OneToOneField(
        Recognition,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='intake',
    )
    patient_token_hash = models.CharField(max_length=64, blank=True)
    patient_token_expires = models.DateTimeField(null=True, blank=True)
    # Server-side metadata for the optional Sign-Speak signing-avatar reply.
    # The presigned provider URL is never returned to the browser; clients
    # stream bytes through the authorized avatar endpoint instead.
    avatar_status = models.CharField(
        max_length=16,
        choices=AVATAR_STATUS_CHOICES,
        default=AVATAR_STATUS_NONE,
    )
    avatar_text = models.TextField(blank=True)
    avatar_job_id = models.CharField(max_length=120, blank=True)
    avatar_file_id = models.CharField(max_length=120, blank=True)
    avatar_model = models.CharField(max_length=120, blank=True)
    avatar_id = models.CharField(max_length=120, blank=True)
    avatar_url = models.TextField(blank=True)
    avatar_url_expires_at = models.DateTimeField(null=True, blank=True)
    avatar_mime_type = models.CharField(max_length=80, blank=True)
    avatar_duration_sec = models.FloatField(null=True, blank=True)
    avatar_error = models.CharField(max_length=200, blank=True)
    avatar_generated_at = models.DateTimeField(null=True, blank=True)
    avatar_cache_key = models.CharField(max_length=64, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created']


class CachedAvatarReply(models.Model):
    """Local cache of signing-avatar videos for fixed staff replies.

    Only the fixed reply strings are cached. ``key`` indexes the normalized
    reply together with the configured avatar model/id, so a configuration
    change starts a new entry. Video bytes are stored server-side and never
    exposed together with provider URLs or IDs.
    """

    key = models.CharField(max_length=64, unique=True)
    reply_text = models.CharField(max_length=250)
    normalized_text = models.CharField(max_length=250, db_index=True)
    provider_model = models.CharField(max_length=120, blank=True)
    provider_avatar = models.CharField(max_length=120, blank=True)
    job_id = models.CharField(max_length=120, blank=True)
    file_id = models.CharField(max_length=120, blank=True)
    url = models.TextField(blank=True)
    url_expires_at = models.DateTimeField(null=True, blank=True)
    mime_type = models.CharField(max_length=80, default='video/mp4')
    duration_sec = models.FloatField(null=True, blank=True)
    video = models.BinaryField(null=True, blank=True)
    video_size = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class StaticAslAsset(models.Model):
    """Server-side record of one static ASL content video.

    ``content_id`` matches the central registry. Generated videos are stored
    with origin ``generated`` and review status ``unreviewed``. A reviewed
    avatar video or a human-recorded ASL video can replace the generated file
    for the same content ID without changing UI components.
    """

    ORIGIN_GENERATED = 'generated'
    ORIGIN_REVIEWED_AVATAR = 'reviewed_avatar'
    ORIGIN_HUMAN_RECORDED = 'human_recorded'
    ORIGIN_CHOICES = [
        (ORIGIN_GENERATED, 'AI generated'),
        (ORIGIN_REVIEWED_AVATAR, 'Reviewed avatar'),
        (ORIGIN_HUMAN_RECORDED, 'Human recorded'),
    ]

    REVIEW_UNREVIEWED = 'unreviewed'
    REVIEW_REVIEWED = 'reviewed'
    REVIEW_CHOICES = [
        (REVIEW_UNREVIEWED, 'Unreviewed'),
        (REVIEW_REVIEWED, 'Reviewed'),
    ]

    content_id = models.CharField(max_length=120, unique=True)
    source_text = models.TextField()
    source_hash = models.CharField(max_length=64)
    video_path = models.CharField(max_length=255)
    origin = models.CharField(max_length=24, choices=ORIGIN_CHOICES, default=ORIGIN_GENERATED)
    review_status = models.CharField(
        max_length=16,
        choices=REVIEW_CHOICES,
        default=REVIEW_UNREVIEWED,
    )
    provider_model = models.CharField(max_length=120, blank=True)
    provider_avatar = models.CharField(max_length=120, blank=True)
    provider_job_id = models.CharField(max_length=120, blank=True)
    cache_key = models.CharField(max_length=64, blank=True)
    mime_type = models.CharField(max_length=80, default='video/mp4')
    duration_sec = models.FloatField(null=True, blank=True)
    generated_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class TicketMessage(models.Model):
    """Follow-up message in a ticket conversation.

    Initial requests stay on Intake; this stores patient follow-ups, direct
    human-interpreter requests from the sent screen, and staff replies.
    """

    SENDER_PATIENT = 'patient'
    SENDER_STAFF = 'staff'
    SENDER_CHOICES = [
        (SENDER_PATIENT, 'Patient'),
        (SENDER_STAFF, 'Staff'),
    ]

    SOURCE_TYPED = 'typed'
    SOURCE_ASL = 'asl'
    SOURCE_ESCALATION = 'escalation'
    SOURCE_STAFF_REPLY = 'staff_reply'
    SOURCE_CHOICES = [
        (SOURCE_TYPED, 'Typed'),
        (SOURCE_ASL, 'ASL translation'),
        (SOURCE_ESCALATION, 'Human interpreter request'),
        (SOURCE_STAFF_REPLY, 'Staff reply'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    intake = models.ForeignKey(Intake, on_delete=models.CASCADE, related_name='messages')
    sender = models.CharField(max_length=10, choices=SENDER_CHOICES)
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES)
    text = models.TextField()
    mode = models.CharField(max_length=16, blank=True)
    confirmed = models.BooleanField(default=True)
    recognition = models.OneToOneField(
        Recognition,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ticket_message',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']


class Feedback(models.Model):
    RATING_GOOD = 'good'
    RATING_BAD = 'bad'
    RATING_CHOICES = [(RATING_GOOD, 'Good'), (RATING_BAD, 'Bad')]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    intake = models.ForeignKey(Intake, on_delete=models.CASCADE, related_name='feedback')
    segment_id = models.CharField(max_length=120, blank=True)
    rating = models.CharField(max_length=8, choices=RATING_CHOICES)
    correction = models.TextField(blank=True)
    comment = models.TextField(blank=True)
    sent_to_provider = models.BooleanField(default=False)
    provider_status = models.CharField(max_length=30, default='local_only')
    provider_feedback_id = models.CharField(max_length=120, blank=True)
    provider_error = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
