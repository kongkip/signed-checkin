"""Central registry of static ASL interface content.

Stable IDs are referenced by the frontend (``ASLText``), the content API and
the asset generation command. ``video_path`` is relative to
``settings.ASL_ASSET_DIR``. Generated videos are marked ``unreviewed``
internally until a reviewed avatar video or a human-recorded ASL video is
imported over the same stable ID via ``manage.py import_asl_video``. Replacing
a video never requires changing UI components.
"""

from copy import deepcopy

REVIEW_UNREVIEWED = 'unreviewed'
REVIEW_REVIEWED = 'reviewed'
ORIGIN_GENERATED = 'generated'
ORIGIN_REVIEWED_AVATAR = 'reviewed_avatar'
ORIGIN_HUMAN_RECORDED = 'human_recorded'

DEFAULT_REVIEW_STATUS = REVIEW_UNREVIEWED
DEFAULT_ORIGIN = ORIGIN_GENERATED


def _entry(content_id, category, source_text):
    return {
        'id': content_id,
        'category': category,
        'source_text': source_text,
        'video_path': f'asl/content/{content_id}.mp4',
        'review_status': DEFAULT_REVIEW_STATUS,
        'origin': DEFAULT_ORIGIN,
    }


ASL_CONTENT_REGISTRY = [
    # Welcome messages
    _entry('welcome.title', 'welcome', 'Welcome to the clinic.'),
    _entry('welcome.prompt', 'welcome', 'How would you like to check in?'),
    _entry(
        'welcome.consent',
        'welcome',
        'This is a practice demo. Use made-up details only. '
        'Don’t use real medical or emergency information.',
    ),
    _entry(
        'welcome.about',
        'welcome',
        'Signed Check-In turns a short ASL video into text so reception can read your request. '
        'You always check and can correct the text before it is sent.',
    ),
    _entry(
        'welcome.about_interpreter',
        'welcome',
        'A human ASL interpreter is available at any time from the button at the bottom of the '
        'screen. You don’t need to finish a video to ask for one.',
    ),
    _entry(
        'welcome.about_practice',
        'welcome',
        'This demo is in practice mode. No AI translation service is used; the practice '
        'translation is a sample chosen with “Practice options”. Feedback stays in this demo.',
    ),
    _entry(
        'welcome.about_live',
        'welcome',
        'This demo uses an AI translation service. Translation can be wrong, so you review '
        'and confirm the text first. Feedback you send is shared with the translation service '
        'for the selected part of your video.',
    ),
    # Instructions
    _entry('instruction.sign_request', 'instruction', 'Sign your request'),
    _entry('instruction.capture', 'instruction', 'Record or upload a video to continue.'),
    _entry(
        'instruction.translate_privacy',
        'instruction',
        'Nothing is sent to reception yet. You check the text first.',
    ),
    _entry(
        'instruction.review_compare',
        'instruction',
        'Compare your video with the translation before sending.',
    ),
    _entry(
        'instruction.review_confirm',
        'instruction',
        'Nothing is sent to reception until you press Yes, confirm and send.',
    ),
    _entry(
        'instruction.waiting_updates',
        'instruction',
        'This page updates on its own. Keep it open for reception’s reply.',
    ),
    _entry(
        'instruction.reply_asl',
        'instruction',
        'Reply with ASL video',
    ),
    _entry(
        'instruction.reply_intro',
        'instruction',
        'Record or upload a short reply. Check the text, then send it to reception.',
    ),
    _entry('instruction.reply_to_reception', 'instruction', 'Reply to reception'),
    _entry(
        'instruction.review_asl_playback',
        'instruction',
        'Optional ASL playback of the recognized text. '
        'AI-generated signing does not check or verify the translation.',
    ),
    # Confirmation prompts
    _entry('confirm.check_message', 'confirmation', 'Check your message'),
    _entry('confirm.send', 'confirmation', 'Yes, confirm and send'),
    _entry('confirm.start_new', 'confirmation', 'Start a new check-in?'),
    _entry(
        'confirm.start_new_detail',
        'confirmation',
        'This clears the screen and ends this patient session. Reception can still see your '
        'current request. Start a new check-in only if you need to send a new request.',
    ),
    # Status updates
    _entry(
        'status.waiting_reception',
        'status',
        'Waiting for reception',
    ),
    _entry(
        'status.waiting_detail',
        'status',
        'Reception has your request. Their reply will appear here automatically.',
    ),
    _entry('status.reception_replied', 'status', 'Reception replied'),
    _entry('status.complete', 'status', 'Complete'),
    _entry('status.all_set', 'status', 'You’re all set'),
    _entry(
        'status.complete_detail',
        'status',
        'Reception marked this request as complete. If you still need help, '
        'ask for an interpreter below or start a new check-in.',
    ),
    _entry('status.updates_paused', 'status', 'Updates paused'),
    _entry('status.request_received', 'status', 'Request received'),
    _entry('status.interpreter_requested', 'status', 'Interpreter requested'),
    _entry('status.request_complete', 'status', 'Request complete'),
    _entry(
        'status.complete_no_message',
        'status',
        'Reception marked this request as complete without sending a written update.',
    ),
    _entry('status.reply_sent', 'status', 'Reply sent to reception.'),
    _entry('status.asl_reply_sent', 'status', 'ASL reply sent to reception.'),
    # Errors
    _entry(
        'error.consent_required',
        'error',
        'Please tick the box to confirm you’ll use made-up details only.',
    ),
    _entry('error.request_not_sent', 'error', 'Request not sent'),
    _entry('error.translation_failed', 'error', 'Translation didn’t finish'),
    _entry('error.translation_failed_detail', 'error', 'We couldn’t translate that video.'),
    _entry(
        'error.translation_failed_next',
        'error',
        'Your video is still here. Try again or go back to check it. '
        'You can also ask for a human ASL interpreter below.',
    ),
    _entry('error.recognition_unclear', 'error', 'We’re not sure what you signed.'),
    _entry(
        'error.recognition_unclear_detail',
        'error',
        'The translation didn’t come back clearly, so nothing can be sent yet. '
        'Record again with your face and hands inside the guide, or ask for a '
        'human ASL interpreter below.',
    ),
    _entry(
        'error.recognition_unclear_next',
        'error',
        'You can also use a different video or ask for an interpreter.',
    ),
    _entry('error.send_failed', 'error', 'Couldn’t send your message'),
    _entry('error.reply_not_sent', 'error', 'Reply not sent'),
    _entry('error.feedback_not_saved', 'error', 'Feedback not saved'),
    _entry('error.video_not_added', 'error', 'Video not added'),
    _entry('error.camera_unavailable', 'error', 'Camera unavailable'),
    _entry('error.live_not_ready', 'error', 'Live translation isn’t ready'),
    _entry(
        'error.live_not_ready_detail',
        'error',
        'The live translation service isn’t configured on this server yet. '
        'You can still ask for a human ASL interpreter at any time.',
    ),
    _entry('error.session_ended', 'error', 'This patient session has ended.'),
    _entry(
        'error.session_ended_detail',
        'error',
        'You can still read this page, but you can’t send new replies or feedback. '
        'Start a new check-in to contact reception again.',
    ),
    # Interpreter requests
    _entry(
        'interpreter.help',
        'interpreter',
        'Need a person instead? You can ask for a human ASL interpreter at any time.',
    ),
    _entry(
        'interpreter.help_reply',
        'interpreter',
        'Need a person instead? You can ask reception for a human ASL interpreter at any time.',
    ),
    _entry('interpreter.ask', 'interpreter', 'Ask for an interpreter'),
    _entry(
        'interpreter.requested_notice',
        'interpreter',
        'Reception has been asked for a human ASL interpreter.',
    ),
    _entry('interpreter.request_title', 'interpreter', 'Interpreter request'),
    _entry(
        'interpreter.requested_detail',
        'interpreter',
        'You asked for a human ASL interpreter.',
    ),
    _entry('interpreter.finding', 'interpreter', 'Finding an interpreter'),
    _entry('interpreter.with_you', 'interpreter', 'Interpreter with you'),
    _entry('interpreter.asked_step', 'interpreter', 'You asked for an interpreter'),
    _entry(
        'interpreter.asked_detail',
        'interpreter',
        'Reception has your request for a human ASL interpreter.',
    ),
    _entry(
        'interpreter.looking_detail',
        'interpreter',
        'Reception is looking for an interpreter.',
    ),
    _entry(
        'interpreter.arranged_detail',
        'interpreter',
        'Reception has arranged an interpreter.',
    ),
    _entry(
        'interpreter.connected_detail',
        'interpreter',
        'Reception has connected the interpreter with you.',
    ),
    _entry(
        'interpreter.pending_detail',
        'interpreter',
        'Reception will confirm when the interpreter is with you.',
    ),
    _entry('interpreter.ask_again', 'interpreter', 'Ask for an interpreter again'),
]

_IDS = [entry['id'] for entry in ASL_CONTENT_REGISTRY]
if len(_IDS) != len(set(_IDS)):
    raise RuntimeError('Duplicate ASL content IDs in registry')


def all_entries():
    """Return the full static content registry as defensive copies."""
    return [deepcopy(entry) for entry in ASL_CONTENT_REGISTRY]


def get_entry(content_id):
    """Return one registry entry by stable ID, or None."""
    for entry in ASL_CONTENT_REGISTRY:
        if entry['id'] == content_id:
            return deepcopy(entry)
    return None
