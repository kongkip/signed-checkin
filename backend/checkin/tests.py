import io
import os
import tempfile
import time
from datetime import timedelta
from unittest.mock import patch

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .asl_assets import (
    asset_file_path,
    import_reviewed_video,
    resolve_effective_asset,
    sync_static_assets,
)
from .asl_registry import all_entries, get_entry
from .models import (
    CachedAvatarReply,
    Feedback,
    Intake,
    Recognition,
    StaticAslAsset,
    TicketMessage,
)
from .avatar_cache import (
    CachedAvatarVideo,
    avatar_cache_key,
    download_avatar_video,
    normalize_reply_text,
)
from .sign_speak import (
    BASE,
    SignSpeakError,
    generate_avatar,
    list_models,
    open_avatar_stream,
    refresh_avatar_url,
    submit_feedback,
    translate,
)
from .youtube import (
    YouTubeImportError,
    YouTubeVideo,
    download_youtube_video,
    parse_youtube_url,
)


def mp4_bytes():
    return b'\x00\x00\x00\x18ftypisom' + b'\x00' * 64


def make_staff(username='reception', password='local-demo-pass', is_staff=True):
    return get_user_model().objects.create_user(
        username=username,
        password=password,
        is_staff=is_staff,
        is_active=True,
    )


class ApiTestBase(TestCase):
    def setUp(self):
        cache.clear()
        env = patch.dict(os.environ, {
            'RECOGNITION_MODE': 'mock',
            'AVATAR_MODE': 'mock',
            'SIGN_SPEAK_API_KEY': '',
        })
        env.start()
        self.addCleanup(env.stop)
        download = patch('checkin.avatar_cache.download_avatar_video', return_value=None)
        download.start()
        self.addCleanup(download.stop)
        self.staff = make_staff()

    def tearDown(self):
        cache.clear()

    def client_with_csrf(self, enforce=False):
        client = APIClient(enforce_csrf_checks=enforce)
        client.get('/api/auth/csrf/')
        return client

    def login_staff(self, client, username='reception', password='local-demo-pass'):
        client.get('/api/auth/csrf/')
        csrf = client.cookies.get('csrftoken')
        return client.post(
            '/api/auth/login/',
            {'username': username, 'password': password},
            content_type='application/json',
            HTTP_X_CSRFTOKEN=csrf.value if csrf else '',
        )

    def recognize(self, client=None, scenario='appointment', **extra):
        client = client or self.client
        payload = {'scenario': scenario, 'consent': 'true', **extra}
        return client.post('/api/recognize/', payload)

    def create_confirmed_ticket(self, client=None, code='A1', text='Confirmed synthetic text'):
        client = client or self.client
        recognized = self.recognize(client).json()
        response = client.post(
            '/api/queue/',
            {
                'code': code,
                'confirmed': True,
                'text': text,
                'consent': True,
                'recognition_id': recognized['recognition_id'],
                'recognition_token': recognized['recognition_token'],
            },
            content_type='application/json',
        )
        return response


class MockRecognitionTests(ApiTestBase):
    def test_mock_recognition_has_no_fabricated_confidence_or_segments(self):
        response = self.recognize(scenario='appointment')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['mode'], 'mock')
        self.assertIn('appointment', data['text'])
        self.assertFalse(data['uncertain'])
        self.assertIsNone(data['confidence'])
        self.assertEqual(data['segments'], [])
        self.assertFalse(data['provider_feedback_available'])
        self.assertTrue(data['recognition_id'])
        self.assertTrue(data['recognition_token'])

        record = Recognition.objects.get(pk=data['recognition_id'])
        self.assertEqual(record.mode, 'mock')
        self.assertIsNone(record.provider_confidence)
        self.assertEqual(record.provider_segments, [])
        self.assertNotEqual(record.token_hash, data['recognition_token'])
        self.assertEqual(len(record.token_hash), 64)

    def test_mock_unclear_scenario_is_uncertain(self):
        response = self.recognize(scenario='unclear')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(data['uncertain'])
        self.assertEqual(data['text'], '')
        self.assertIsNone(data['confidence'])

    def test_recognition_requires_consent_and_valid_scenario(self):
        response = self.client.post('/api/recognize/', {'scenario': 'appointment'})
        self.assertEqual(response.status_code, 400)
        response = self.recognize(scenario='not-a-scenario')
        self.assertEqual(response.status_code, 400)

    def test_upload_validation_in_mock_mode(self):
        video = SimpleUploadedFile('clip.mp4', mp4_bytes(), content_type='video/mp4')
        response = self.client.post(
            '/api/recognize/',
            {'scenario': 'appointment', 'consent': 'true', 'video': video},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['mode'], 'mock')

        webm = SimpleUploadedFile(
            'clip.webm',
            b'\x1a\x45\xdf\xa3' + b'\x00' * 64,
            content_type='video/webm',
        )
        response = self.client.post(
            '/api/recognize/',
            {'scenario': 'appointment', 'consent': 'true', 'video': webm},
        )
        self.assertEqual(response.status_code, 200)

        bad_type = SimpleUploadedFile('notes.txt', b'hello', content_type='text/plain')
        response = self.client.post(
            '/api/recognize/',
            {'scenario': 'appointment', 'consent': 'true', 'video': bad_type},
        )
        self.assertEqual(response.status_code, 400)

        fake_video = SimpleUploadedFile('fake.mp4', b'not a video at all', content_type='video/mp4')
        response = self.client.post(
            '/api/recognize/',
            {'scenario': 'appointment', 'consent': 'true', 'video': fake_video},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn('does not look like', response.json()['error'])

        empty = SimpleUploadedFile('empty.webm', b'', content_type='video/webm')
        response = self.client.post(
            '/api/recognize/',
            {'scenario': 'appointment', 'consent': 'true', 'video': empty},
        )
        self.assertEqual(response.status_code, 400)

        with patch('checkin.views.MAX_VIDEO_BYTES', 10):
            too_large = SimpleUploadedFile('big.mp4', mp4_bytes(), content_type='video/mp4')
            response = self.client.post(
                '/api/recognize/',
                {'scenario': 'appointment', 'consent': 'true', 'video': too_large},
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn('30 MB', response.json()['error'])

    @patch.dict(os.environ, {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_mode_requires_video_and_failure_keeps_human_escalation(self):
        response = self.client.post('/api/recognize/', {'consent': 'true'})
        self.assertEqual(response.status_code, 400)
        self.assertIn('Video required', response.json()['error'])

        video = SimpleUploadedFile('clip.mp4', mp4_bytes(), content_type='video/mp4')
        with patch('checkin.views.translate', side_effect=RuntimeError('boom')):
            response = self.client.post(
                '/api/recognize/',
                {'consent': 'true', 'video': video},
            )
        self.assertEqual(response.status_code, 502)
        self.assertIn('human interpreter', response.json()['error'])

        escalation = self.client.post(
            '/api/queue/',
            {'code': 'SYN-9', 'confirmed': False, 'text': 'secret unconfirmed', 'consent': True},
            content_type='application/json',
        )
        self.assertEqual(escalation.status_code, 201)
        self.assertFalse(escalation.json()['confirmed'])
        self.assertNotIn('secret unconfirmed', escalation.json()['text'])
        self.assertEqual(escalation.json()['mode'], 'human')


class TicketWorkflowTests(ApiTestBase):
    def test_confirmed_ticket_requires_single_use_recognition(self):
        response = self.create_confirmed_ticket()
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertTrue(data['confirmed'])
        self.assertEqual(data['text'], 'Confirmed synthetic text')
        self.assertEqual(data['mode'], 'mock')
        self.assertEqual(data['segments'], [])
        self.assertTrue(data['patient_token'])
        self.assertTrue(data['patient_token_expires'])

        intake = Intake.objects.get(pk=data['id'])
        self.assertEqual(intake.code, 'A1')
        self.assertNotEqual(intake.patient_token_hash, data['patient_token'])
        self.assertEqual(len(intake.patient_token_hash), 64)
        self.assertIsNotNone(intake.recognition.consumed_at)

        reused = self.client.post(
            '/api/queue/',
            {
                'confirmed': True,
                'text': 'Replay',
                'consent': True,
                'recognition_id': str(intake.recognition_id),
                'recognition_token': data['patient_token'],
            },
            content_type='application/json',
        )
        self.assertEqual(reused.status_code, 403)

    def test_confirmed_ticket_validation(self):
        recognized = self.recognize().json()
        base = {
            'confirmed': True,
            'text': 'Synthetic request',
            'consent': True,
            'recognition_id': recognized['recognition_id'],
            'recognition_token': recognized['recognition_token'],
        }
        missing_consent = self.client.post(
            '/api/queue/', {**base, 'consent': False}, content_type='application/json'
        )
        self.assertEqual(missing_consent.status_code, 400)
        empty_text = self.client.post(
            '/api/queue/', {**base, 'text': '   '}, content_type='application/json'
        )
        self.assertEqual(empty_text.status_code, 400)
        missing_recognition = self.client.post(
            '/api/queue/',
            {k: v for k, v in base.items() if not k.startswith('recognition')},
            content_type='application/json',
        )
        self.assertEqual(missing_recognition.status_code, 400)
        tampered = self.client.post(
            '/api/queue/', {**base, 'recognition_token': 'wrong'}, content_type='application/json'
        )
        self.assertEqual(tampered.status_code, 403)

        unclear = self.recognize(scenario='unclear').json()
        uncertain_confirm = self.client.post(
            '/api/queue/',
            {
                'confirmed': True,
                'text': 'Trying to confirm empty',
                'consent': True,
                'recognition_id': unclear['recognition_id'],
                'recognition_token': unclear['recognition_token'],
            },
            content_type='application/json',
        )
        self.assertEqual(uncertain_confirm.status_code, 400)

    def test_patient_session_and_staff_authorization(self):
        created = self.client.post(
            '/api/queue/',
            {'code': 'SYN-1', 'confirmed': False, 'consent': True},
            content_type='application/json',
        )
        self.assertEqual(created.status_code, 201)
        ticket = created.json()
        token = ticket['patient_token']
        url = '/api/queue/' + ticket['id'] + '/'

        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.get(url, HTTP_X_PATIENT_TOKEN='wrong').status_code, 403)
        patient = self.client.get(url, HTTP_X_PATIENT_TOKEN=token)
        self.assertEqual(patient.status_code, 200)
        self.assertNotIn('patient_token', patient.json())
        self.assertNotIn('patient_token_hash', patient.json())

        self.assertEqual(self.client.get('/api/queue/').status_code, 403)
        self.assertEqual(self.client.patch(
            url, {'reply': 'Please come to reception.'}, content_type='application/json'
        ).status_code, 403)
        self.assertEqual(self.client.patch(
            url,
            {'reply': 'Please come to reception.'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        ).status_code, 403)

        login = self.login_staff(self.client)
        self.assertEqual(login.status_code, 200)
        queue = self.client.get('/api/queue/')
        self.assertEqual(queue.status_code, 200)
        self.assertEqual(queue.json()[0]['id'], ticket['id'])
        updated = self.client.patch(
            url, {'reply': 'Please come to reception.'}, content_type='application/json'
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()['status'], 'Staff responded')
        self.assertEqual(updated.json()['reply'], 'Please come to reception.')
        blank = self.client.patch(
            url, {'reply': '   '}, content_type='application/json'
        )
        self.assertEqual(blank.status_code, 400)
        too_long = self.client.patch(
            url, {'reply': 'x' * 251}, content_type='application/json'
        )
        self.assertEqual(too_long.status_code, 400)

        patient_after = self.client.get(url, HTTP_X_PATIENT_TOKEN=token).json()
        self.assertEqual(patient_after['reply'], 'Please come to reception.')

        logout = self.client.post('/api/auth/logout/')
        self.assertEqual(logout.status_code, 200)
        self.assertEqual(self.client.get('/api/queue/').status_code, 403)

    def test_expired_patient_session_is_rejected(self):
        created = self.client.post(
            '/api/queue/',
            {'confirmed': False, 'consent': True},
            content_type='application/json',
        ).json()
        Intake.objects.filter(pk=created['id']).update(
            patient_token_expires=timezone.now() - timedelta(minutes=1)
        )
        response = self.client.get(
            '/api/queue/' + created['id'] + '/',
            HTTP_X_PATIENT_TOKEN=created['patient_token'],
        )
        self.assertEqual(response.status_code, 403)

    def test_non_staff_user_cannot_login_as_reception(self):
        make_staff(username='patient-user', password='local-demo-pass', is_staff=False)
        response = self.login_staff(self.client, username='patient-user')
        self.assertEqual(response.status_code, 401)
        response = self.login_staff(self.client, username='reception', password='wrong')
        self.assertEqual(response.status_code, 401)

    def test_csrf_is_enforced_for_login_and_staff_updates(self):
        created = self.client.post(
            '/api/queue/',
            {'confirmed': False, 'consent': True},
            content_type='application/json',
        ).json()
        client = APIClient(enforce_csrf_checks=True)
        client.get('/api/auth/csrf/')
        no_csrf = client.post(
            '/api/auth/login/',
            {'username': 'reception', 'password': 'local-demo-pass'},
            content_type='application/json',
        )
        self.assertEqual(no_csrf.status_code, 403)

        csrf = client.cookies.get('csrftoken').value
        ok = client.post(
            '/api/auth/login/',
            {'username': 'reception', 'password': 'local-demo-pass'},
            content_type='application/json',
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(ok.status_code, 200)
        url = '/api/queue/' + created['id'] + '/'
        missing = client.patch(
            url, {'reply': 'Please come to reception.'}, content_type='application/json'
        )
        self.assertEqual(missing.status_code, 403)
        csrf = client.cookies.get('csrftoken').value
        passed = client.patch(
            url,
            {'reply': 'Please come to reception.'},
            content_type='application/json',
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(passed.status_code, 200)

    def test_login_is_throttled(self):
        client = self.client_with_csrf()
        csrf = client.cookies.get('csrftoken').value
        for _ in range(10):
            response = client.post(
                '/api/auth/login/',
                {'username': 'reception', 'password': 'wrong'},
                content_type='application/json',
                HTTP_X_CSRFTOKEN=csrf,
            )
            self.assertEqual(response.status_code, 401)
        blocked = client.post(
            '/api/auth/login/',
            {'username': 'reception', 'password': 'wrong'},
            content_type='application/json',
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(blocked.status_code, 429)
        self.assertIn('Retry-After', blocked)


class PatientReplyTests(ApiTestBase):
    def create_ticket(self):
        response = self.client.post(
            '/api/queue/',
            {'code': 'SYN-REPLY', 'confirmed': False, 'consent': True},
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 201)
        return response.json()

    def test_typed_reply_thread_and_authorization(self):
        ticket = self.create_ticket()
        token = ticket['patient_token']
        url = '/api/queue/' + ticket['id'] + '/'
        messages_url = url + 'messages/'

        anonymous = self.client.post(
            messages_url, {'source': 'typed', 'text': 'Synthetic follow-up'}, content_type='application/json'
        )
        self.assertEqual(anonymous.status_code, 403)
        wrong = self.client.post(
            messages_url,
            {'source': 'typed', 'text': 'Synthetic follow-up'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN='wrong',
        )
        self.assertEqual(wrong.status_code, 403)

        staff_client = APIClient()
        self.assertEqual(self.login_staff(staff_client).status_code, 200)
        staff_no_token = staff_client.post(
            messages_url,
            {'source': 'typed', 'text': 'Not allowed'},
            content_type='application/json',
        )
        self.assertEqual(staff_no_token.status_code, 403)

        invalid_source = self.client.post(
            messages_url,
            {'source': 'staff_reply', 'text': 'Fake staff message'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(invalid_source.status_code, 400)
        empty = self.client.post(
            messages_url,
            {'source': 'typed', 'text': '   '},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(empty.status_code, 400)
        too_long = self.client.post(
            messages_url,
            {'source': 'typed', 'text': 'x' * 2001},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(too_long.status_code, 400)
        self.assertEqual(TicketMessage.objects.count(), 0)

        with patch('checkin.views.translate') as provider_translate, patch(
            'checkin.views.generate_avatar'
        ) as provider_avatar:
            response = self.client.post(
                messages_url,
                {'source': 'typed', 'text': '  I also need a wheelchair.  '},
                content_type='application/json',
                HTTP_X_PATIENT_TOKEN=token,
            )
        self.assertEqual(response.status_code, 201)
        provider_translate.assert_not_called()
        provider_avatar.assert_not_called()
        data = response.json()
        self.assertEqual(data['status'], 'Patient replied')
        self.assertEqual(len(data['messages']), 1)
        message = data['messages'][0]
        self.assertEqual(message['sender'], 'patient')
        self.assertEqual(message['source'], 'typed')
        self.assertEqual(message['text'], 'I also need a wheelchair.')
        self.assertEqual(message['mode'], 'typed')
        self.assertTrue(message['confirmed'])
        self.assertNotIn(token, response.content.decode())

        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.status, 'Patient replied')
        self.assertEqual(TicketMessage.objects.get().text, 'I also need a wheelchair.')

        patient = self.client.get(url, HTTP_X_PATIENT_TOKEN=token).json()
        self.assertEqual(patient['messages'][0]['text'], 'I also need a wheelchair.')
        queue = staff_client.get('/api/queue/').json()
        self.assertEqual(queue[0]['messages'][0]['text'], 'I also need a wheelchair.')

        replied = staff_client.patch(
            url, {'reply': 'Please come to reception.'}, content_type='application/json'
        )
        self.assertEqual(replied.status_code, 200)
        thread = replied.json()['messages']
        self.assertEqual(len(thread), 2)
        self.assertEqual(thread[0]['sender'], 'patient')
        self.assertEqual(thread[1]['sender'], 'staff')
        self.assertEqual(thread[1]['source'], 'staff_reply')
        self.assertEqual(thread[1]['text'], 'Please come to reception.')
        self.assertEqual(replied.json()['avatar']['status'], 'disabled')

    def test_asl_reply_requires_single_use_recognition(self):
        ticket = self.create_ticket()
        token = ticket['patient_token']
        url = '/api/queue/' + ticket['id'] + '/messages/'
        recognized = self.recognize().json()
        base = {
            'source': 'asl',
            'text': 'My confirmed ASL reply',
            'confirmed': True,
            'recognition_id': recognized['recognition_id'],
            'recognition_token': recognized['recognition_token'],
        }
        missing = self.client.post(
            url,
            {k: v for k, v in base.items() if not k.startswith('recognition')},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(missing.status_code, 400)
        tampered = self.client.post(
            url,
            {**base, 'recognition_token': 'wrong'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(tampered.status_code, 403)
        empty = self.client.post(
            url,
            {**base, 'text': '  '},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(empty.status_code, 400)
        self.assertEqual(TicketMessage.objects.count(), 0)

        with patch('checkin.views.generate_avatar') as provider_avatar:
            response = self.client.post(
                url, base, content_type='application/json', HTTP_X_PATIENT_TOKEN=token
            )
        self.assertEqual(response.status_code, 201)
        provider_avatar.assert_not_called()
        message = response.json()['messages'][0]
        self.assertEqual(message['source'], 'asl')
        self.assertEqual(message['mode'], 'mock')
        self.assertEqual(message['text'], 'My confirmed ASL reply')
        self.assertTrue(message['confirmed'])
        recognition = Recognition.objects.get(pk=recognized['recognition_id'])
        self.assertIsNotNone(recognition.consumed_at)
        stored_message = TicketMessage.objects.get()
        self.assertEqual(stored_message.recognition_id, recognition.id)

        replay = self.client.post(
            url, base, content_type='application/json', HTTP_X_PATIENT_TOKEN=token
        )
        self.assertEqual(replay.status_code, 403)
        self.assertEqual(TicketMessage.objects.count(), 1)

        unclear = self.recognize(scenario='unclear').json()
        uncertain = self.client.post(
            url,
            {
                'source': 'asl',
                'text': 'Trying to confirm unclear reply',
                'recognition_id': unclear['recognition_id'],
                'recognition_token': unclear['recognition_token'],
            },
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(uncertain.status_code, 400)
        self.assertEqual(TicketMessage.objects.count(), 1)

    @patch.dict(os.environ, {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_asl_reply_records_live_mode_without_avatar_call(self):
        ticket = self.create_ticket()
        token = ticket['patient_token']
        live_result = {
            'text': 'I need to change my appointment.',
            'mode': 'live',
            'uncertain': False,
            'segments': [
                {'id': 'seg_1', 'start': 0.0, 'end': 1.2, 'text': 'I need to change my appointment.'},
            ],
            'confidence': None,
            'job_id': 'slrtx_reply',
            'model': 'slr.4.snapshot',
        }
        video = SimpleUploadedFile('reply.mp4', mp4_bytes(), content_type='video/mp4')
        with patch('checkin.views.translate', return_value=live_result):
            recognized = self.client.post(
                '/api/recognize/', {'consent': 'true', 'video': video}
            ).json()
        self.assertFalse(recognized['uncertain'])
        response = self.client.post(
            '/api/queue/' + ticket['id'] + '/messages/',
            {
                'source': 'asl',
                'text': recognized['text'],
                'confirmed': True,
                'recognition_id': recognized['recognition_id'],
                'recognition_token': recognized['recognition_token'],
            },
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(response.status_code, 201)
        message = response.json()['messages'][0]
        self.assertEqual(message['source'], 'asl')
        self.assertEqual(message['mode'], 'live')
        self.assertNotIn('confidence', message)

    def test_escalation_reply_survives_recognition_failure_and_session_expiry(self):
        ticket = self.create_ticket()
        token = ticket['patient_token']
        url = '/api/queue/' + ticket['id'] + '/messages/'

        with patch.dict(
            os.environ,
            {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'},
        ), patch('checkin.views.translate', side_effect=RuntimeError('recognition down')):
            video = SimpleUploadedFile('reply.mp4', mp4_bytes(), content_type='video/mp4')
            failed = self.client.post(
                '/api/recognize/', {'consent': 'true', 'video': video}
            )
        self.assertEqual(failed.status_code, 502)
        self.assertIn('human interpreter', failed.json()['error'])

        escalated = self.client.post(
            url,
            {'source': 'escalation', 'text': 'Ignore this supplied text'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(escalated.status_code, 201)
        data = escalated.json()
        self.assertEqual(data['status'], 'Human interpreter requested')
        message = data['messages'][0]
        self.assertEqual(message['sender'], 'patient')
        self.assertEqual(message['source'], 'escalation')
        self.assertEqual(message['text'], 'Patient requested a human ASL interpreter.')
        self.assertEqual(message['mode'], 'human')
        self.assertFalse(message['confirmed'])
        self.assertNotIn('Ignore this supplied text', escalated.content.decode())

        Intake.objects.filter(pk=ticket['id']).update(
            patient_token_expires=timezone.now() - timedelta(minutes=1)
        )
        expired = self.client.post(
            url,
            {'source': 'typed', 'text': 'Too late'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(expired.status_code, 403)
        expired_escalation = self.client.post(
            url,
            {'source': 'escalation'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(expired_escalation.status_code, 403)
        self.assertEqual(TicketMessage.objects.count(), 1)

    def test_purge_expired_removes_ticket_messages(self):
        old = Intake.objects.create(code='OLD', text='old', confirmed=False)
        fresh = Intake.objects.create(code='NEW', text='new', confirmed=False)
        TicketMessage.objects.create(
            intake=old,
            sender=TicketMessage.SENDER_PATIENT,
            source=TicketMessage.SOURCE_TYPED,
            text='old reply',
        )
        TicketMessage.objects.create(
            intake=fresh,
            sender=TicketMessage.SENDER_PATIENT,
            source=TicketMessage.SOURCE_TYPED,
            text='fresh reply',
        )
        Intake.objects.filter(pk=old.pk).update(created=timezone.now() - timedelta(days=30))
        out = io.StringIO()
        call_command('purge_expired', stdout=out)
        self.assertFalse(Intake.objects.filter(pk=old.pk).exists())
        self.assertFalse(TicketMessage.objects.filter(intake_id=old.pk).exists())
        self.assertTrue(Intake.objects.filter(pk=fresh.pk).exists())
        self.assertTrue(TicketMessage.objects.filter(intake_id=fresh.pk).exists())


class FeedbackTests(ApiTestBase):
    def test_mock_feedback_is_local_only(self):
        created = self.create_confirmed_ticket().json()
        url = '/api/queue/' + created['id'] + '/feedback/'
        self.assertEqual(
            self.client.post(url, {'rating': 'good'}, content_type='application/json').status_code,
            403,
        )
        with patch('checkin.views.submit_feedback') as provider_feedback:
            response = self.client.post(
                url,
                {
                    'segment_id': '',
                    'rating': 'good',
                    'correction': '',
                    'comment': 'Synthetic note',
                },
                content_type='application/json',
                HTTP_X_PATIENT_TOKEN=created['patient_token'],
            )
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertFalse(data['sent_to_provider'])
        self.assertEqual(data['provider_status'], 'local_only')
        self.assertIn('Mock mode', data['message'])
        provider_feedback.assert_not_called()
        self.assertEqual(Feedback.objects.count(), 1)
        self.assertEqual(Feedback.objects.get().comment, 'Synthetic note')

    def test_feedback_rejects_invalid_rating_and_escalations(self):
        created = self.create_confirmed_ticket().json()
        url = '/api/queue/' + created['id'] + '/feedback/'
        response = self.client.post(
            url,
            {'rating': 'amazing'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=created['patient_token'],
        )
        self.assertEqual(response.status_code, 400)

        escalation = self.client.post(
            '/api/queue/',
            {'confirmed': False, 'consent': True},
            content_type='application/json',
        ).json()
        response = self.client.post(
            '/api/queue/' + escalation['id'] + '/feedback/',
            {'rating': 'good'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=escalation['patient_token'],
        )
        self.assertEqual(response.status_code, 400)

    @patch.dict(os.environ, {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_feedback_forwards_valid_segment_to_provider(self):
        live_result = {
            'text': 'I have an appointment.',
            'mode': 'live',
            'uncertain': False,
            'segments': [
                {'id': 'seg_1', 'start': 0.0, 'end': 1.2, 'text': 'I have an appointment.'},
            ],
            'confidence': 0.73,
            'job_id': 'slrtx_1',
            'model': 'slr.4.snapshot',
        }
        video = SimpleUploadedFile('clip.mp4', mp4_bytes(), content_type='video/mp4')
        with patch('checkin.views.translate', return_value=live_result):
            recognized = self.client.post(
                '/api/recognize/',
                {'consent': 'true', 'video': video},
            ).json()
        self.assertEqual(recognized['confidence'], 0.73)
        self.assertEqual(recognized['segments'][0]['id'], 'seg_1')
        self.assertTrue(recognized['provider_feedback_available'])

        created = self.client.post(
            '/api/queue/',
            {
                'confirmed': True,
                'text': recognized['text'],
                'consent': True,
                'recognition_id': recognized['recognition_id'],
                'recognition_token': recognized['recognition_token'],
            },
            content_type='application/json',
        ).json()
        url = '/api/queue/' + created['id'] + '/feedback/'
        headers = {'HTTP_X_PATIENT_TOKEN': created['patient_token']}

        unknown = self.client.post(
            url,
            {'segment_id': 'seg_missing', 'rating': 'bad'},
            content_type='application/json',
            **headers,
        )
        self.assertEqual(unknown.status_code, 400)

        with patch(
            'checkin.views.submit_feedback',
            return_value={'id': 'fb_provider_1', 'segment_id': 'seg_1'},
        ) as provider_feedback:
            response = self.client.post(
                url,
                {
                    'segment_id': 'seg_1',
                    'rating': 'bad',
                    'correction': 'I have an appointment this afternoon.',
                    'comment': 'Synthetic correction',
                },
                content_type='application/json',
                **headers,
            )
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertTrue(data['sent_to_provider'])
        self.assertEqual(data['provider_status'], 'sent')
        self.assertEqual(data['provider_feedback_id'], 'fb_provider_1')
        provider_feedback.assert_called_once_with(
            'seg_1',
            'bad',
            'I have an appointment this afternoon.',
            'Synthetic correction',
        )

        with patch(
            'checkin.views.submit_feedback',
            side_effect=SignSpeakError('nope', status=404, code='not_found'),
        ):
            failed = self.client.post(
                url,
                {'segment_id': 'seg_1', 'rating': 'good'},
                content_type='application/json',
                **headers,
            )
        self.assertEqual(failed.status_code, 201)
        self.assertFalse(failed.json()['sent_to_provider'])
        self.assertEqual(failed.json()['provider_status'], 'failed')
        self.assertIn('saved locally', failed.json()['message'])
        self.assertEqual(Feedback.objects.filter(provider_status='failed').count(), 1)

    @patch.dict(os.environ, {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_feedback_without_segments_is_rejected(self):
        live_result = {
            'text': 'Hello',
            'mode': 'live',
            'uncertain': False,
            'segments': [],
            'confidence': None,
            'job_id': 'slrtx_2',
            'model': 'slr.4.snapshot',
        }
        video = SimpleUploadedFile('clip.mp4', mp4_bytes(), content_type='video/mp4')
        with patch('checkin.views.translate', return_value=live_result):
            recognized = self.client.post(
                '/api/recognize/', {'consent': 'true', 'video': video}
            ).json()
        created = self.client.post(
            '/api/queue/',
            {
                'confirmed': True,
                'text': 'Hello',
                'consent': True,
                'recognition_id': recognized['recognition_id'],
                'recognition_token': recognized['recognition_token'],
            },
            content_type='application/json',
        ).json()
        response = self.client.post(
            '/api/queue/' + created['id'] + '/feedback/',
            {'segment_id': 'anything', 'rating': 'good'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=created['patient_token'],
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn('No provider segments', response.json()['error'])


class AvatarCacheDownloadTests(SimpleTestCase):
    URL = 'https://storage.example.test/avatar.mp4?signature=example'

    def test_download_accepts_generic_binary_type_mp4_and_rejects_non_video(self):
        video = mp4_bytes()
        upstream = FakeUpstream(video, headers={
            'Content-Type': 'binary/octet-stream',
            'Content-Length': str(len(video)),
        })
        with patch('checkin.avatar_cache.open_avatar_stream', return_value=upstream):
            result = download_avatar_video(self.URL)
        self.assertIsNotNone(result)
        self.assertEqual(result.data, video)
        self.assertEqual(result.mime_type, 'video/mp4')
        self.assertTrue(upstream.closed)

        html = b'<html>not a video</html>'
        for content_type in ('text/html', 'application/octet-stream'):
            rejected = FakeUpstream(html, headers={'Content-Type': content_type})
            with patch('checkin.avatar_cache.open_avatar_stream', return_value=rejected):
                self.assertIsNone(download_avatar_video(self.URL))
            self.assertTrue(rejected.closed)

    def test_download_retries_one_transient_network_error_and_rejects_oversize(self):
        video = mp4_bytes()
        upstream = FakeUpstream(video, headers={'Content-Type': 'video/mp4'})
        with patch(
            'checkin.avatar_cache.open_avatar_stream',
            side_effect=[SignSpeakError('network blip', code='network_error'), upstream],
        ) as open_stream:
            result = download_avatar_video(self.URL)
        self.assertEqual(result.data, video)
        self.assertEqual(open_stream.call_count, 2)

        too_big = FakeUpstream(
            b'x',
            headers={'Content-Type': 'video/mp4', 'Content-Length': str(30 * 1024 * 1024 + 1)},
        )
        with patch('checkin.avatar_cache.open_avatar_stream', return_value=too_big):
            self.assertIsNone(download_avatar_video(self.URL))
        self.assertTrue(too_big.closed)


class AvatarCacheKeyTests(SimpleTestCase):
    @patch.dict(
        os.environ,
        {'SIGN_SPEAK_AVATAR_MODEL': 'slg.3.md', 'SIGN_SPEAK_AVATAR_ID': 'default-female'},
    )
    def test_cache_key_normalizes_reply_and_tracks_avatar_configuration(self):
        self.assertEqual(
            normalize_reply_text('  Please\t come  TO reception. '),
            'please come to reception.',
        )
        base = avatar_cache_key('Please come to reception.')
        self.assertEqual(base, avatar_cache_key('  please   COME to reception. '))
        with patch.dict(os.environ, {'SIGN_SPEAK_AVATAR_ID': 'default-male'}):
            self.assertNotEqual(base, avatar_cache_key('Please come to reception.'))
        with patch.dict(os.environ, {'SIGN_SPEAK_AVATAR_MODEL': 'slg.3.sm'}):
            self.assertNotEqual(base, avatar_cache_key('Please come to reception.'))


class AvatarReplyTests(ApiTestBase):
    REPLY = 'Please come to reception.'

    def create_ticket(self):
        response = self.client.post(
            '/api/queue/',
            {'confirmed': False, 'consent': True},
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 201)
        return response.json()

    def staff_reply(self, ticket_id, reply=None):
        login = self.login_staff(self.client)
        self.assertEqual(login.status_code, 200)
        return self.client.patch(
            '/api/queue/' + ticket_id + '/',
            {'reply': reply or self.REPLY},
            content_type='application/json',
        )

    def live_avatar_result(self, job_id='slggen_1', expires_in=3600):
        return {
            'mode': 'live',
            'url': 'https://storage.example.test/avatar.mp4?signature=provider-secret',
            'file_id': 'file_avatar_1',
            'expires_at': int(time.time()) + expires_in,
            'mime_type': 'video/mp4',
            'duration_sec': 2.4,
            'model': 'slg.3.md',
            'avatar': 'default-female',
            'job_id': job_id,
            'segments': [],
        }

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_custom_reply_is_signed_and_not_added_to_fixed_reply_cache(self):
        ticket = self.create_ticket()
        url = f'/api/queue/{ticket["id"]}/'
        self.assertEqual(self.login_staff(self.client).status_code, 200)
        custom = 'Synthetic custom update'
        with patch(
            'checkin.views.generate_avatar', return_value=self.live_avatar_result(job_id='slggen_custom')
        ) as generate:
            response = self.client.patch(
                url,
                {'reply': f'  {custom}  '},
                content_type='application/json',
            )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['reply'], custom)
        self.assertEqual(data['status'], 'Staff responded')
        self.assertEqual(data['avatar']['status'], 'ready')
        self.assertTrue(data['avatar']['available'])
        self.assertEqual(data['avatar']['video_url'], f'/api/queue/{ticket["id"]}/avatar/')
        self.assertEqual(data['avatar']['caption'], custom)
        self.assertIsNotNone(data['avatar']['generated_at'])
        self.assertEqual(data['messages'][-1]['source'], 'staff_reply')
        self.assertEqual(data['messages'][-1]['text'], custom)
        generate.assert_called_once_with(custom)

        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.reply, custom)
        self.assertEqual(stored.avatar_status, Intake.AVATAR_STATUS_READY)
        self.assertEqual(stored.avatar_text, custom)
        self.assertEqual(stored.avatar_cache_key, '')
        self.assertEqual(CachedAvatarReply.objects.count(), 0)

    def test_mock_custom_reply_disables_video_without_provider_call(self):
        ticket = self.create_ticket()
        self.assertEqual(self.login_staff(self.client).status_code, 200)
        with patch('checkin.views.generate_avatar') as provider_generate:
            response = self.client.patch(
                f'/api/queue/{ticket["id"]}/',
                {'reply': 'Synthetic custom update'},
                content_type='application/json',
            )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['reply'], 'Synthetic custom update')
        self.assertEqual(data['avatar']['status'], 'disabled')
        self.assertFalse(data['avatar']['available'])
        self.assertIsNone(data['avatar']['video_url'])
        provider_generate.assert_not_called()

    def test_mock_avatar_reply_disables_video_without_provider_call(self):
        ticket = self.create_ticket()
        with patch('checkin.views.generate_avatar') as provider_generate:
            response = self.staff_reply(ticket['id'])
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['reply'], self.REPLY)
        self.assertEqual(data['status'], 'Staff responded')
        self.assertEqual(data['avatar']['status'], 'disabled')
        self.assertFalse(data['avatar']['available'])
        self.assertIsNone(data['avatar']['video_url'])
        provider_generate.assert_not_called()

        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.avatar_status, Intake.AVATAR_STATUS_DISABLED)
        self.assertEqual(stored.avatar_text, self.REPLY)
        self.assertEqual(stored.avatar_url, '')
        self.assertNotIn('provider-secret', response.content.decode())

        patient = self.client.get(
            '/api/queue/' + ticket['id'] + '/',
            HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
        )
        self.assertEqual(patient.status_code, 200)
        self.assertEqual(patient.json()['avatar']['status'], 'disabled')
        self.assertIsNone(patient.json()['avatar']['video_url'])
        no_video = self.client.get(
            '/api/queue/' + ticket['id'] + '/avatar/',
            HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
        )
        self.assertEqual(no_video.status_code, 404)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_avatar_reply_ready_and_authorized_stream(self):
        ticket = self.create_ticket()
        with patch('checkin.views.generate_avatar', return_value=self.live_avatar_result()) as generate:
            response = self.staff_reply(ticket['id'])
        self.assertEqual(response.status_code, 200)
        generate.assert_called_once_with(self.REPLY)
        data = response.json()
        self.assertEqual(data['avatar']['status'], 'ready')
        self.assertTrue(data['avatar']['available'])
        self.assertEqual(data['avatar']['video_url'], f'/api/queue/{ticket["id"]}/avatar/')
        self.assertEqual(data['avatar']['caption'], self.REPLY)
        self.assertIsNotNone(data['avatar']['generated_at'])
        body = response.content.decode()
        self.assertNotIn('signature=provider-secret', body)
        self.assertNotIn('file_avatar_1', body)
        self.assertNotIn('slggen_1', body)

        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.avatar_model, 'slg.3.md')
        self.assertEqual(stored.avatar_url, 'https://storage.example.test/avatar.mp4?signature=provider-secret')

        stream_url = f'/api/queue/{ticket["id"]}/avatar/'
        anonymous = APIClient()
        self.assertEqual(anonymous.get(stream_url).status_code, 403)
        self.assertEqual(
            anonymous.get(stream_url, HTTP_X_PATIENT_TOKEN='wrong').status_code,
            403,
        )
        upstream = FakeUpstream(b'synthetic-mp4-bytes', headers={
            'Content-Type': 'video/mp4',
            'Content-Length': str(len(b'synthetic-mp4-bytes')),
            'Accept-Ranges': 'bytes',
        })
        with patch('checkin.views.open_avatar_stream', return_value=upstream) as open_stream:
            streamed = anonymous.get(stream_url, HTTP_X_PATIENT_TOKEN=ticket['patient_token'])
            content = b''.join(streamed.streaming_content)
        self.assertEqual(streamed.status_code, 200)
        self.assertEqual(content, b'synthetic-mp4-bytes')
        self.assertEqual(streamed['Content-Type'], 'video/mp4')
        self.assertEqual(streamed['Cache-Control'], 'private, no-store')
        self.assertEqual(streamed['X-Content-Type-Options'], 'nosniff')
        open_stream.assert_called_once_with(stored.avatar_url, None)
        self.assertTrue(upstream.closed)

        staff_upstream = FakeUpstream(b'staff-video', headers={'Content-Type': 'video/mp4'})
        with patch('checkin.views.open_avatar_stream', return_value=staff_upstream):
            staff_stream = self.client.get(stream_url)
            staff_content = b''.join(staff_stream.streaming_content)
        self.assertEqual(staff_stream.status_code, 200)
        self.assertEqual(staff_content, b'staff-video')
        self.assertTrue(staff_upstream.closed)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_avatar_stream_refreshes_expired_url_and_forwards_range(self):
        ticket = self.create_ticket()
        with patch('checkin.views.generate_avatar', return_value=self.live_avatar_result(expires_in=-60)):
            self.assertEqual(self.staff_reply(ticket['id']).status_code, 200)
        fresh = {
            'url': 'https://storage.example.test/fresh.mp4?signature=fresh',
            'file_id': 'file_avatar_1',
            'expires_at': int(time.time()) + 3600,
            'mime_type': 'video/mp4',
            'duration_sec': 2.4,
        }
        upstream = FakeUpstream(b'partial', status_code=206, headers={
            'Content-Type': 'video/mp4',
            'Content-Length': '7',
            'Content-Range': 'bytes 0-6/100',
            'Accept-Ranges': 'bytes',
        })
        with patch('checkin.views.refresh_avatar_url', return_value=fresh) as refresh, patch(
            'checkin.views.open_avatar_stream', return_value=upstream
        ) as open_stream:
            response = self.client.get(
                f'/api/queue/{ticket["id"]}/avatar/',
                HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
                HTTP_RANGE='bytes=0-6',
            )
            content = b''.join(response.streaming_content)
        self.assertEqual(response.status_code, 206)
        self.assertEqual(content, b'partial')
        self.assertEqual(response['Content-Range'], 'bytes 0-6/100')
        refresh.assert_called_once_with('slggen_1')
        open_stream.assert_called_once_with(fresh['url'], 'bytes=0-6')
        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.avatar_url, fresh['url'])

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_avatar_stream_retries_transient_network_error(self):
        ticket = self.create_ticket()
        with patch('checkin.views.generate_avatar', return_value=self.live_avatar_result()):
            self.assertEqual(self.staff_reply(ticket['id']).status_code, 200)
        upstream = FakeUpstream(b'video', headers={'Content-Type': 'video/mp4'})
        with patch(
            'checkin.views.open_avatar_stream',
            side_effect=[
                SignSpeakError('network blip', code='network_error'),
                upstream,
            ],
        ) as open_stream:
            response = self.client.get(
                f'/api/queue/{ticket["id"]}/avatar/',
                HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
            )
            content = b''.join(response.streaming_content)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(content, b'video')
        self.assertEqual(open_stream.call_count, 2)
        self.assertTrue(upstream.closed)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_avatar_generation_failure_keeps_text_reply_fallback(self):
        ticket = self.create_ticket()
        with patch(
            'checkin.views.generate_avatar',
            side_effect=SignSpeakError('provider secret detail', code='processing_failed'),
        ):
            response = self.staff_reply(ticket['id'])
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['reply'], self.REPLY)
        self.assertEqual(data['avatar']['status'], 'failed')
        self.assertFalse(data['avatar']['available'])
        self.assertIsNone(data['avatar']['video_url'])
        self.assertNotIn('provider secret detail', response.content.decode())
        self.assertIn('text reply', data['avatar']['error'])
        stored = Intake.objects.get(pk=ticket['id'])
        self.assertEqual(stored.avatar_status, Intake.AVATAR_STATUS_FAILED)
        self.assertEqual(stored.avatar_error, 'processing_failed')
        self.assertEqual(stored.avatar_url, '')
        no_video = self.client.get(
            f'/api/queue/{ticket["id"]}/avatar/',
            HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
        )
        self.assertEqual(no_video.status_code, 404)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_fixed_reply_cache_saves_video_and_loads_immediately_for_later_tickets(self):
        video = b'\x00\x00\x00\x18ftypisom' + b'cached-synthetic-video'
        with patch(
            'checkin.avatar_cache.download_avatar_video',
            return_value=CachedAvatarVideo(data=video, mime_type='video/mp4'),
        ) as download, patch(
            'checkin.views.generate_avatar', return_value=self.live_avatar_result(job_id='slggen_cached')
        ) as generate, patch('checkin.views.open_avatar_stream') as open_stream:
            first_ticket = self.create_ticket()
            first = self.staff_reply(first_ticket['id'])
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json()['avatar']['status'], 'ready')
            self.assertEqual(generate.call_count, 1)
            download.assert_called_once_with(self.live_avatar_result()['url'])

            first_video_url = f'/api/queue/{first_ticket["id"]}/avatar/'
            first_stream = self.client.get(
                first_video_url,
                HTTP_X_PATIENT_TOKEN=first_ticket['patient_token'],
            )
            self.assertEqual(first_stream.status_code, 200)
            self.assertEqual(b''.join(first_stream.streaming_content), video)
            self.assertEqual(first_stream['Content-Type'], 'video/mp4')
            self.assertEqual(first_stream['Cache-Control'], 'private, no-store')
            self.assertEqual(first_stream['X-Content-Type-Options'], 'nosniff')
            open_stream.assert_not_called()

            second_ticket = self.create_ticket()
            second = self.staff_reply(second_ticket['id'])
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json()['avatar']['status'], 'ready')
            self.assertEqual(second.json()['avatar']['caption'], self.REPLY)
            self.assertEqual(generate.call_count, 1)
            self.assertEqual(download.call_count, 1)
            self.assertEqual(CachedAvatarReply.objects.count(), 1)
            stored_entry = CachedAvatarReply.objects.get(key=avatar_cache_key(self.REPLY))
            self.assertEqual(bytes(stored_entry.video), video)
            self.assertEqual(stored_entry.video_size, len(video))

            second_stream = self.client.get(
                f'/api/queue/{second_ticket["id"]}/avatar/',
                HTTP_X_PATIENT_TOKEN=second_ticket['patient_token'],
            )
            self.assertEqual(second_stream.status_code, 200)
            self.assertEqual(b''.join(second_stream.streaming_content), video)
            open_stream.assert_not_called()

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_cached_avatar_supports_range_requests(self):
        video = b'\x00\x00\x00\x18ftypisom' + bytes(range(16))
        with patch(
            'checkin.avatar_cache.download_avatar_video',
            return_value=CachedAvatarVideo(data=video, mime_type='video/mp4'),
        ), patch('checkin.views.generate_avatar', return_value=self.live_avatar_result()):
            ticket = self.create_ticket()
            self.assertEqual(self.staff_reply(ticket['id']).status_code, 200)
            url = f'/api/queue/{ticket["id"]}/avatar/'
            partial = self.client.get(
                url,
                HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
                HTTP_RANGE='bytes=4-7',
            )
            self.assertEqual(partial.status_code, 206)
            self.assertEqual(b''.join(partial.streaming_content), video[4:8])
            self.assertEqual(partial['Content-Range'], f'bytes 4-7/{len(video)}')
            self.assertEqual(partial['Content-Length'], '4')
            suffix = self.client.get(
                url,
                HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
                HTTP_RANGE='bytes=-4',
            )
            self.assertEqual(suffix.status_code, 206)
            self.assertEqual(b''.join(suffix.streaming_content), video[-4:])
            invalid = self.client.get(
                url,
                HTTP_X_PATIENT_TOKEN=ticket['patient_token'],
                HTTP_RANGE=f'bytes={len(video)}-',
            )
            self.assertEqual(invalid.status_code, 416)
            self.assertEqual(invalid['Content-Range'], f'bytes */{len(video)}')

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_fixed_reply_cache_reuses_metadata_when_video_download_fails(self):
        with patch('checkin.views.generate_avatar', return_value=self.live_avatar_result()) as generate:
            first_ticket = self.create_ticket()
            self.assertEqual(self.staff_reply(first_ticket['id']).status_code, 200)
            second_ticket = self.create_ticket()
            second = self.staff_reply(second_ticket['id'])
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json()['avatar']['status'], 'ready')
            self.assertEqual(generate.call_count, 1)
            entry = CachedAvatarReply.objects.get(key=avatar_cache_key(self.REPLY))
            self.assertEqual(entry.video_size, 0)
            self.assertIsNone(entry.video)

            upstream = FakeUpstream(b'proxied-video', headers={'Content-Type': 'video/mp4'})
            with patch('checkin.views.open_avatar_stream', return_value=upstream) as open_stream:
                streamed = self.client.get(
                    f'/api/queue/{second_ticket["id"]}/avatar/',
                    HTTP_X_PATIENT_TOKEN=second_ticket['patient_token'],
                )
                self.assertEqual(streamed.status_code, 200)
                self.assertEqual(b''.join(streamed.streaming_content), b'proxied-video')
            open_stream.assert_called_once_with(entry.url, None)

    @patch.dict(
        os.environ,
        {
            'AVATAR_MODE': 'live',
            'SIGN_SPEAK_API_KEY': 'test-key',
            'SIGN_SPEAK_AVATAR_ID': 'default-female',
        },
    )
    def test_changed_avatar_configuration_does_not_reuse_cached_video(self):
        with patch('checkin.views.generate_avatar', return_value=self.live_avatar_result()) as generate:
            first_ticket = self.create_ticket()
            self.assertEqual(self.staff_reply(first_ticket['id']).status_code, 200)
            self.assertEqual(generate.call_count, 1)
            with patch.dict(os.environ, {'SIGN_SPEAK_AVATAR_ID': 'default-male'}):
                second_ticket = self.create_ticket()
                self.assertEqual(
                    self.staff_reply(second_ticket['id']).status_code, 200
                )
            self.assertEqual(generate.call_count, 2)
            self.assertEqual(CachedAvatarReply.objects.count(), 2)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_avatar_retries_after_failure_and_skips_unchanged_ready_reply(self):
        ticket = self.create_ticket()
        reply_url = f'/api/queue/{ticket["id"]}/'
        login = self.login_staff(self.client)
        self.assertEqual(login.status_code, 200)
        with patch(
            'checkin.views.generate_avatar',
            side_effect=[
                SignSpeakError('failed', code='provider_error'),
                self.live_avatar_result(job_id='slggen_retry'),
                self.live_avatar_result(job_id='slggen_second'),
            ],
        ) as generate:
            first = self.client.patch(
                reply_url, {'reply': self.REPLY}, content_type='application/json'
            )
            self.assertEqual(first.json()['avatar']['status'], 'failed')
            retry = self.client.patch(
                reply_url, {'reply': self.REPLY}, content_type='application/json'
            )
            self.assertEqual(retry.json()['avatar']['status'], 'ready')
            unchanged = self.client.patch(
                reply_url, {'reply': self.REPLY}, content_type='application/json'
            )
            self.assertEqual(unchanged.json()['avatar']['status'], 'ready')
            changed = self.client.patch(
                reply_url,
                {'reply': 'Interpreter expected in 10 minutes.'},
                content_type='application/json',
            )
            self.assertEqual(changed.json()['avatar']['status'], 'ready')
            self.assertEqual(generate.call_count, 3)
        self.assertEqual(generate.call_args_list[2].args[0], 'Interpreter expected in 10 minutes.')


class ConfigAndCommandTests(ApiTestBase):
    @patch.dict(os.environ, {'RECOGNITION_MODE': 'mock', 'AVATAR_MODE': 'mock', 'SIGN_SPEAK_API_KEY': ''})
    def test_config_does_not_expose_secrets(self):
        response = self.client.get('/api/config/')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['recognition_mode'], 'mock')
        self.assertFalse(data['live_ready'])
        self.assertEqual(data['avatar_mode'], 'mock')
        self.assertFalse(data['avatar_ready'])
        self.assertEqual(data['max_video_mb'], 30)
        self.assertEqual(data['max_recording_seconds'], 15)
        self.assertEqual(data['max_youtube_seconds'], 60)
        self.assertNotIn('SIGN_SPEAK', response.content.decode())

    @patch.dict(
        os.environ,
        {'RECOGNITION_MODE': 'live', 'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'super-secret-key'},
    )
    def test_config_live_ready_never_returns_key(self):
        response = self.client.get('/api/config/')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(data['live_ready'])
        self.assertEqual(data['avatar_mode'], 'live')
        self.assertTrue(data['avatar_ready'])
        self.assertNotIn('super-secret-key', response.content.decode())

    def test_ensure_demo_staff_command(self):
        get_user_model().objects.filter(username='demo-staff').delete()
        out = io.StringIO()
        with patch.dict(
            os.environ,
            {'STAFF_USERNAME': 'demo-staff', 'STAFF_PASSWORD': 'synthetic-pass'},
        ):
            call_command('ensure_demo_staff', stdout=out)
        user = get_user_model().objects.get(username='demo-staff')
        self.assertTrue(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertTrue(user.check_password('synthetic-pass'))

    def test_purge_expired_command(self):
        old = Intake.objects.create(code='OLD', text='old', confirmed=False)
        Intake.objects.filter(pk=old.pk).update(created=timezone.now() - timedelta(days=30))
        fresh = Intake.objects.create(code='NEW', text='new', confirmed=False)
        out = io.StringIO()
        call_command('purge_expired', stdout=out)
        self.assertFalse(Intake.objects.filter(pk=old.pk).exists())
        self.assertTrue(Intake.objects.filter(pk=fresh.pk).exists())

    @patch.dict(os.environ, {'SIGN_SPEAK_API_KEY': ''})
    def test_verify_sign_speak_requires_key(self):
        with self.assertRaises(CommandError):
            call_command('verify_sign_speak')

    @patch.dict(os.environ, {'SIGN_SPEAK_API_KEY': 'test-secret-key'})
    def test_verify_sign_speak_avatar_text_outputs_safe_metadata(self):
        out = io.StringIO()
        avatar = {
            'mode': 'live',
            'text': 'Please come to reception.',
            'job_id': 'slggen_check_1',
            'model': 'slg.3.md',
            'avatar': 'default-female',
            'file_id': 'file_check_1',
            'expires_at': 2000000000,
            'mime_type': 'video/mp4',
            'duration_sec': 2.1,
            'segments': [{'id': 'seg_1'}],
            'url': 'https://storage.example.test/out.mp4?signature=secret',
        }
        with patch(
            'checkin.management.commands.verify_sign_speak.list_models',
            return_value=[],
        ), patch(
            'checkin.management.commands.verify_sign_speak.generate_avatar',
            return_value=avatar,
        ) as generate:
            call_command('verify_sign_speak', avatar_text='Please come to reception.', stdout=out)
        output = out.getvalue()
        generate.assert_called_once_with('Please come to reception.', force_live=True)
        self.assertIn('slggen_check_1', output)
        self.assertIn('slg.3.md', output)
        self.assertIn('"segments": 1', output)
        self.assertNotIn('test-secret-key', output)
        self.assertNotIn('signature=secret', output)


class StaticAslContentTests(ApiTestBase):
    def setUp(self):
        super().setUp()
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        override = override_settings(ASL_ASSET_DIR=self.tempdir.name)
        override.enable()
        self.addCleanup(override.disable)

    def live_avatar_result(self, job_id='slggen_static_1'):
        return {
            'mode': 'live',
            'url': 'https://storage.example.test/static-avatar.mp4?signature=provider-secret',
            'file_id': 'file_static_1',
            'expires_at': int(time.time()) + 3600,
            'mime_type': 'video/mp4',
            'duration_sec': 2.4,
            'model': 'slg.3.md',
            'avatar': 'default-female',
            'job_id': job_id,
            'segments': [],
        }

    @patch('checkin.asl_assets.generate_avatar')
    def test_catalog_lists_registry_and_mock_falls_back_without_videos(self, generate):
        response = self.client.get('/api/asl/content/')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['default_preference'], 'asl-first')
        self.assertEqual(
            data['preferences'],
            ['asl-first', 'bilingual', 'english-first'],
        )
        self.assertEqual(data['avatar_mode'], 'mock')
        self.assertFalse(data['avatar_ready'])
        entries = {entry['id']: entry for entry in data['entries']}
        self.assertEqual(len(entries), len(all_entries()))
        self.assertEqual(set(entries), {entry['id'] for entry in all_entries()})
        for entry in entries.values():
            self.assertEqual(entry['review_status'], 'unreviewed')
            self.assertEqual(entry['origin'], 'generated')
            self.assertFalse(entry['available'])
            self.assertTrue(entry['source_text'])
            self.assertTrue(entry['video_path'])
        self.assertNotIn('provider-secret', response.content.decode())

        unknown = self.client.get('/api/asl/content/not-a-content-id/video/')
        self.assertEqual(unknown.status_code, 404)
        unavailable = self.client.get('/api/asl/content/welcome.title/video/')
        self.assertEqual(unavailable.status_code, 404)

        out = io.StringIO()
        call_command('generate_asl_content', stdout=out)
        generate.assert_not_called()
        self.assertIn('skipped_mock', out.getvalue())
        self.assertEqual(StaticAslAsset.objects.count(), 0)
        self.assertFalse(asset_file_path(get_entry('welcome.title')['video_path']).exists())

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_live_generation_caches_marks_unreviewed_and_serves_ranges(self):
        video = mp4_bytes() + b'synthetic-static-asl'
        out = io.StringIO()
        with patch(
            'checkin.avatar_cache.download_avatar_video',
            return_value=CachedAvatarVideo(data=video, mime_type='video/mp4'),
        ) as download, patch(
            'checkin.asl_assets.generate_avatar',
            return_value=self.live_avatar_result(),
        ) as generate:
            call_command('generate_asl_content', id=['welcome.title'], stdout=out)
            self.assertEqual(generate.call_count, 1)
            generate.assert_called_once_with(get_entry('welcome.title')['source_text'])
            self.assertEqual(download.call_count, 1)
            self.assertIn('generated=1', out.getvalue())

            out_again = io.StringIO()
            call_command('generate_asl_content', id=['welcome.title'], stdout=out_again)
            self.assertEqual(generate.call_count, 1)
            self.assertEqual(download.call_count, 1)
            self.assertIn('current=1', out_again.getvalue())

        record = StaticAslAsset.objects.get(content_id='welcome.title')
        self.assertEqual(record.origin, StaticAslAsset.ORIGIN_GENERATED)
        self.assertEqual(record.review_status, StaticAslAsset.REVIEW_UNREVIEWED)
        self.assertEqual(record.source_text, get_entry('welcome.title')['source_text'])
        self.assertEqual(record.provider_model, 'slg.3.md')
        self.assertEqual(record.provider_avatar, 'default-female')
        self.assertEqual(record.provider_job_id, 'slggen_static_1')
        self.assertEqual(asset_file_path(record.video_path).read_bytes(), video)

        catalog = self.client.get('/api/asl/content/').json()
        self.assertTrue(catalog['avatar_ready'])
        entry = next(item for item in catalog['entries'] if item['id'] == 'welcome.title')
        self.assertTrue(entry['available'])
        self.assertFalse(entry['outdated'])
        self.assertEqual(entry['review_status'], 'unreviewed')
        self.assertEqual(entry['origin'], 'generated')
        self.assertNotIn('provider-secret', self.client.get('/api/asl/content/').content.decode())

        full = self.client.get('/api/asl/content/welcome.title/video/')
        self.assertEqual(full.status_code, 200)
        self.assertEqual(b''.join(full.streaming_content), video)
        self.assertEqual(full['Content-Type'], 'video/mp4')
        self.assertEqual(full['X-Content-Type-Options'], 'nosniff')
        partial = self.client.get(
            '/api/asl/content/welcome.title/video/',
            HTTP_RANGE='bytes=4-11',
        )
        self.assertEqual(partial.status_code, 206)
        self.assertEqual(b''.join(partial.streaming_content), video[4:12])
        self.assertEqual(partial['Content-Range'], f'bytes 4-11/{len(video)}')
        suffix = self.client.get(
            '/api/asl/content/welcome.title/video/',
            HTTP_RANGE='bytes=-6',
        )
        self.assertEqual(suffix.status_code, 206)
        self.assertEqual(b''.join(suffix.streaming_content), video[-6:])
        invalid = self.client.get(
            '/api/asl/content/welcome.title/video/',
            HTTP_RANGE=f'bytes={len(video)}-',
        )
        self.assertEqual(invalid.status_code, 416)

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_outdated_generated_asset_is_not_served_until_regenerated(self):
        video = mp4_bytes() + b'first-generation'
        with patch(
            'checkin.avatar_cache.download_avatar_video',
            return_value=CachedAvatarVideo(data=video, mime_type='video/mp4'),
        ), patch(
            'checkin.asl_assets.generate_avatar',
            return_value=self.live_avatar_result(),
        ) as generate:
            call_command(
                'generate_asl_content',
                id=['welcome.title'],
                stdout=io.StringIO(),
            )
            self.assertEqual(generate.call_count, 1)
            StaticAslAsset.objects.filter(content_id='welcome.title').update(
                source_hash='stale-hash',
            )
            entry = get_entry('welcome.title')
            stale = resolve_effective_asset(entry)
            self.assertTrue(stale['outdated'])
            self.assertFalse(stale['available'])
            self.assertEqual(
                self.client.get('/api/asl/content/welcome.title/video/').status_code,
                404,
            )

            dry = sync_static_assets(['welcome.title'], dry_run=True)
            self.assertEqual(dry[0]['status'], 'would_generate')
            self.assertEqual(dry[0]['reason'], 'outdated')
            self.assertEqual(generate.call_count, 1)

            regenerated = sync_static_assets(['welcome.title'])
            # The same source text is already in the shared avatar cache, so the
            # outdated file is rebuilt from cache without a duplicate API call.
            self.assertEqual(regenerated[0]['status'], 'copied_from_cache')
            self.assertEqual(regenerated[0]['reason'], 'outdated')
            self.assertEqual(generate.call_count, 1)
            fresh = resolve_effective_asset(entry)
            self.assertTrue(fresh['available'])
            self.assertFalse(fresh['outdated'])

    @patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'})
    def test_import_reviewed_human_video_replaces_generated_asset(self):
        generated = mp4_bytes() + b'generated'
        with patch(
            'checkin.avatar_cache.download_avatar_video',
            return_value=CachedAvatarVideo(data=generated, mime_type='video/mp4'),
        ), patch('checkin.asl_assets.generate_avatar', return_value=self.live_avatar_result()):
            call_command(
                'generate_asl_content',
                id=['welcome.title'],
                stdout=io.StringIO(),
            )
        reviewed = mp4_bytes() + b'human-recorded-asl'
        source = os.path.join(self.tempdir.name, 'reviewed.mp4')
        with open(source, 'wb') as handle:
            handle.write(reviewed)

        out = io.StringIO()
        call_command(
            'import_asl_video',
            content_id='welcome.title',
            source_file=source,
            stdout=out,
        )
        self.assertIn('human_recorded', out.getvalue())
        record = StaticAslAsset.objects.get(content_id='welcome.title')
        self.assertEqual(record.origin, StaticAslAsset.ORIGIN_HUMAN_RECORDED)
        self.assertEqual(record.review_status, StaticAslAsset.REVIEW_REVIEWED)
        entry = resolve_effective_asset(get_entry('welcome.title'))
        self.assertTrue(entry['available'])
        self.assertEqual(entry['review_status'], 'reviewed')
        self.assertEqual(entry['origin'], 'human_recorded')

        with patch('checkin.asl_assets.generate_avatar') as generate:
            call_command(
                'generate_asl_content',
                id=['welcome.title'],
                stdout=io.StringIO(),
            )
        generate.assert_not_called()
        response = self.client.get('/api/asl/content/welcome.title/video/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b''.join(response.streaming_content), reviewed)

        with self.assertRaises(ValueError):
            import_reviewed_video(
                'welcome.title',
                source,
                origin='generated',
            )
        with self.assertRaises(ValueError):
            import_reviewed_video('not-a-content-id', source)

    def test_review_playback_requires_active_recognition_and_does_not_cache(self):
        recognized = self.recognize().json()
        payload = {
            'recognition_id': recognized['recognition_id'],
            'recognition_token': recognized['recognition_token'],
        }
        with patch.dict(os.environ, {'AVATAR_MODE': 'mock', 'SIGN_SPEAK_API_KEY': ''}):
            mock_response = self.client.post(
                '/api/asl/review/',
                payload,
                content_type='application/json',
            )
        self.assertEqual(mock_response.status_code, 503)
        self.assertIn('practice mode', mock_response.json()['error'])

        video = mp4_bytes() + b'review-playback'
        with patch.dict(
            os.environ,
            {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'},
        ), patch(
            'checkin.views.generate_avatar',
            return_value=self.live_avatar_result(job_id='slggen_review'),
        ) as generate, patch(
            'checkin.views.download_avatar_video',
            return_value=CachedAvatarVideo(data=video, mime_type='video/mp4'),
        ) as download:
            response = self.client.post(
                '/api/asl/review/',
                payload,
                content_type='application/json',
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, video)
        self.assertEqual(response['Content-Type'], 'video/mp4')
        self.assertEqual(response['Cache-Control'], 'private, no-store')
        generate.assert_called_once_with(recognized['text'])
        download.assert_called_once_with(self.live_avatar_result()['url'])
        self.assertEqual(CachedAvatarReply.objects.count(), 0)
        recognition = Recognition.objects.get(pk=recognized['recognition_id'])
        self.assertIsNone(recognition.consumed_at)

        bad = self.client.post(
            '/api/asl/review/',
            {'recognition_id': recognized['recognition_id'], 'recognition_token': 'wrong'},
            content_type='application/json',
        )
        self.assertEqual(bad.status_code, 403)
        uncertain = self.recognize(scenario='unclear').json()
        with patch.dict(
            os.environ,
            {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': 'test-key'},
        ):
            unclear = self.client.post(
                '/api/asl/review/',
                {
                    'recognition_id': uncertain['recognition_id'],
                    'recognition_token': uncertain['recognition_token'],
                },
                content_type='application/json',
            )
        self.assertEqual(unclear.status_code, 400)


class StageWorkflowTests(ApiTestBase):
    def create_ticket(self, confirmed=False):
        if confirmed:
            response = self.create_confirmed_ticket()
        else:
            response = self.client.post(
                '/api/queue/',
                {'code': 'SYN-STAGE', 'confirmed': False, 'consent': True},
                content_type='application/json',
            )
        self.assertEqual(response.status_code, 201)
        return response.json()

    def staff_client(self):
        client = APIClient()
        self.assertEqual(self.login_staff(client).status_code, 200)
        return client

    def test_created_tickets_have_initial_stage(self):
        direct = self.create_ticket(confirmed=False)
        self.assertEqual(direct['stage'], 'interpreter_requested')
        self.assertIsNotNone(direct['stage_updated_at'])
        confirmed = self.create_ticket(confirmed=True)
        self.assertEqual(confirmed['stage'], 'awaiting')
        self.assertIsNotNone(confirmed['stage_updated_at'])

    def test_staff_stage_update_does_not_create_message_or_avatar(self):
        ticket = self.create_ticket(confirmed=True)
        staff = self.staff_client()
        url = '/api/queue/' + ticket['id'] + '/'

        denied = self.client.patch(url, {'stage': 'in_review'}, content_type='application/json')
        self.assertEqual(denied.status_code, 403)
        patient_view = self.client.get(url, HTTP_X_PATIENT_TOKEN=ticket['patient_token'])
        self.assertEqual(patient_view.json()['stage'], 'awaiting')

        with patch('checkin.views.generate_avatar') as provider_avatar:
            updated = staff.patch(url, {'stage': 'in_review'}, content_type='application/json')
        self.assertEqual(updated.status_code, 200)
        provider_avatar.assert_not_called()
        self.assertEqual(updated.json()['stage'], 'in_review')
        self.assertEqual(updated.json()['messages'], [])
        self.assertEqual(updated.json()['reply'], 'Your request has reached reception.')
        self.assertEqual(TicketMessage.objects.count(), 0)

        patient_view = self.client.get(url, HTTP_X_PATIENT_TOKEN=ticket['patient_token']).json()
        self.assertEqual(patient_view['stage'], 'in_review')
        queue = staff.get('/api/queue/').json()
        self.assertEqual(queue[0]['stage'], 'in_review')

    def test_stage_validation_and_transitions(self):
        ticket = self.create_ticket(confirmed=True)
        staff = self.staff_client()
        url = '/api/queue/' + ticket['id'] + '/'

        self.assertEqual(
            staff.patch(url, {}, content_type='application/json').status_code, 400
        )
        self.assertEqual(
            staff.patch(url, {'stage': 'made_up'}, content_type='application/json').status_code,
            400,
        )
        jumped = staff.patch(
            url, {'stage': 'interpreter_connected'}, content_type='application/json'
        )
        self.assertEqual(jumped.status_code, 400)

        noop = staff.patch(url, {'stage': 'awaiting'}, content_type='application/json')
        self.assertEqual(noop.status_code, 200)
        self.assertEqual(noop.json()['stage'], 'awaiting')

        completed = staff.patch(url, {'stage': 'completed'}, content_type='application/json')
        self.assertEqual(completed.status_code, 200)
        self.assertEqual(completed.json()['stage'], 'completed')
        reopened = staff.patch(url, {'stage': 'in_review'}, content_type='application/json')
        self.assertEqual(reopened.status_code, 200)
        self.assertEqual(reopened.json()['stage'], 'in_review')
        self.assertEqual(Intake.objects.get(pk=ticket['id']).stage, 'in_review')

    def test_interpreter_stage_flow_and_reply_preserves_stage(self):
        ticket = self.create_ticket(confirmed=False)
        self.assertEqual(ticket['stage'], 'interpreter_requested')
        staff = self.staff_client()
        url = '/api/queue/' + ticket['id'] + '/'

        replied = staff.patch(
            url,
            {'reply': 'We are arranging an ASL interpreter.'},
            content_type='application/json',
        )
        self.assertEqual(replied.status_code, 200)
        self.assertEqual(replied.json()['status'], 'Staff responded')
        self.assertEqual(replied.json()['stage'], 'interpreter_requested')

        arranged = staff.patch(
            url, {'stage': 'interpreter_arranged'}, content_type='application/json'
        )
        self.assertEqual(arranged.status_code, 200)
        self.assertEqual(arranged.json()['stage'], 'interpreter_arranged')
        connected = staff.patch(
            url, {'stage': 'interpreter_connected'}, content_type='application/json'
        )
        self.assertEqual(connected.json()['stage'], 'interpreter_connected')

        seen = self.client.get(url, HTTP_X_PATIENT_TOKEN=ticket['patient_token']).json()
        self.assertEqual(seen['stage'], 'interpreter_connected')

        completed = staff.patch(url, {'stage': 'completed'}, content_type='application/json')
        self.assertEqual(completed.json()['stage'], 'completed')

    def test_reply_advances_awaiting_to_in_review(self):
        ticket = self.create_ticket(confirmed=True)
        staff = self.staff_client()
        url = '/api/queue/' + ticket['id'] + '/'
        replied = staff.patch(
            url, {'reply': 'Please come to reception.'}, content_type='application/json'
        )
        self.assertEqual(replied.status_code, 200)
        self.assertEqual(replied.json()['status'], 'Staff responded')
        self.assertEqual(replied.json()['stage'], 'in_review')

    def test_escalation_and_completed_reopen_by_patient(self):
        ticket = self.create_ticket(confirmed=True)
        token = ticket['patient_token']
        url = '/api/queue/' + ticket['id'] + '/'
        messages_url = url + 'messages/'
        staff = self.staff_client()

        completed = staff.patch(url, {'stage': 'completed'}, content_type='application/json')
        self.assertEqual(completed.json()['stage'], 'completed')
        typed = self.client.post(
            messages_url,
            {'source': 'typed', 'text': 'One more thing'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(typed.status_code, 201)
        self.assertEqual(typed.json()['stage'], 'in_review')
        self.assertEqual(typed.json()['status'], 'Patient replied')

        staff.patch(url, {'stage': 'completed'}, content_type='application/json')
        escalation = self.client.post(
            messages_url,
            {'source': 'escalation'},
            content_type='application/json',
            HTTP_X_PATIENT_TOKEN=token,
        )
        self.assertEqual(escalation.status_code, 201)
        self.assertEqual(escalation.json()['stage'], 'interpreter_requested')
        self.assertEqual(escalation.json()['status'], 'Human interpreter requested')


class FakeResponse:
    def __init__(self, status=200, payload=None, headers=None):
        self.status_code = status
        self._payload = payload if payload is not None else {}
        self.headers = headers or {}
        self.ok = 200 <= status < 300

    def json(self):
        return self._payload


class FakeUpstream:
    def __init__(self, body=b'', status_code=200, headers=None):
        self._body = body
        self.status_code = status_code
        self.headers = headers or {}
        self.closed = False

    def iter_content(self, chunk_size=1):
        for start in range(0, len(self._body), chunk_size):
            yield self._body[start:start + chunk_size]

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []
        self.headers = {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def request(self, method, url, timeout=None, **kwargs):
        self.calls.append({'method': method, 'url': url, 'timeout': timeout, 'kwargs': kwargs})
        result = self.responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    def delete(self, url, timeout=None):
        self.calls.append({'method': 'DELETE', 'url': url, 'timeout': timeout})
        return FakeResponse(200, {})


class SignSpeakAdapterTests(SimpleTestCase):
    live_env = {
        'RECOGNITION_MODE': 'live',
        'SIGN_SPEAK_API_KEY': 'test-secret-key',
        'SIGN_SPEAK_MODEL': 'slr.4.md',
    }

    def make_file(self):
        handle = io.BytesIO(mp4_bytes())
        handle.name = 'synthetic.mp4'
        handle.content_type = 'video/mp4'
        return handle

    @patch.dict(os.environ, live_env)
    @patch('checkin.sign_speak.RECOGNITION_POLL_SECONDS', 0.75)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_live_translation_contract_and_segments(self, sleep):
        session = FakeSession([
            FakeResponse(201, {'id': 'file_1', 'status': 'processing'}),
            FakeResponse(200, {'id': 'file_1', 'status': 'processing'}),
            FakeResponse(200, {'id': 'file_1', 'status': 'ready'}),
            FakeResponse(202, {'id': 'slrtx_1', 'status': 'queued'}),
            FakeResponse(200, {'id': 'slrtx_1', 'status': 'queued'}),
            FakeResponse(200, {'id': 'slrtx_1', 'status': 'in_progress'}),
            FakeResponse(200, {
                'id': 'slrtx_1',
                'status': 'completed',
                'text': 'Hello',
                'segments': [
                    {'id': 'seg_1', 'start': 0.0, 'end': 1.0, 'text': 'Hello'},
                    {'text': 'missing id is ignored'},
                    {'id': 'seg_2', 'start': 1.0, 'end': 2.0, 'text': 'World'},
                ],
                'confidence': 0.81,
                'model': 'slr.4.snapshot',
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            result = translate(self.make_file(), 'appointment')

        self.assertEqual(result['text'], 'Hello')
        self.assertEqual(result['mode'], 'live')
        self.assertFalse(result['uncertain'])
        self.assertEqual(result['confidence'], 0.81)
        self.assertEqual([item['id'] for item in result['segments']], ['seg_1', 'seg_2'])
        self.assertEqual(result['job_id'], 'slrtx_1')
        self.assertEqual(result['model'], 'slr.4.snapshot')
        self.assertEqual([call.args for call in sleep.call_args_list], [(0.75,)] * 3)

        self.assertEqual(session.headers['Authorization'], 'Bearer test-secret-key')
        self.assertEqual(session.calls[0]['method'], 'POST')
        self.assertEqual(session.calls[0]['url'], BASE + '/files')
        self.assertEqual(session.calls[0]['kwargs']['data'], {'purpose': 'input'})
        self.assertIn('file', session.calls[0]['kwargs']['files'])

        translation_call = next(
            call for call in session.calls if call['url'] == BASE + '/sign/translations'
        )
        self.assertEqual(translation_call['kwargs']['json'], {
            'model': 'slr.4.md',
            'input': {'file_id': 'file_1'},
            'response_format': 'json',
        })
        self.assertIn('Idempotency-Key', translation_call['kwargs']['headers'])
        self.assertEqual(session.calls[-1]['method'], 'DELETE')
        self.assertEqual(session.calls[-1]['url'], BASE + '/files/file_1')

    def test_multipart_purpose_is_encoded_before_file(self):
        request = requests.Request(
            'POST',
            BASE + '/files',
            data={'purpose': 'input'},
            files={'file': ('synthetic.mp4', mp4_bytes(), 'video/mp4')},
        ).prepare()
        body = request.body
        self.assertLess(body.index(b'name="purpose"'), body.index(b'name="file"'))

    @patch.dict(os.environ, live_env)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_missing_provider_confidence_and_segments_stay_empty(self, _sleep):
        session = FakeSession([
            FakeResponse(201, {'id': 'file_2', 'status': 'ready'}),
            FakeResponse(202, {'id': 'slrtx_2', 'status': 'queued'}),
            FakeResponse(200, {'id': 'slrtx_2', 'status': 'completed', 'text': '  ', 'model': 'slr.4.md'}),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            result = translate(self.make_file(), 'appointment')
        self.assertIsNone(result['confidence'])
        self.assertEqual(result['segments'], [])
        self.assertTrue(result['uncertain'])
        self.assertTrue(any(call['method'] == 'DELETE' for call in session.calls))

    @patch.dict(os.environ, live_env)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_failed_translation_raises_and_deletes_input(self, _sleep):
        session = FakeSession([
            FakeResponse(201, {'id': 'file_3', 'status': 'ready'}),
            FakeResponse(202, {'id': 'slrtx_3', 'status': 'queued'}),
            FakeResponse(200, {
                'id': 'slrtx_3',
                'status': 'failed',
                'error': {'code': 'processing_failed', 'message': 'failed'},
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            with self.assertRaises(SignSpeakError) as ctx:
                translate(self.make_file(), 'appointment')
        self.assertEqual(ctx.exception.code, 'processing_failed')
        self.assertEqual(session.calls[-1]['method'], 'DELETE')
        self.assertEqual(session.calls[-1]['url'], BASE + '/files/file_3')

    @patch.dict(os.environ, live_env)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_rejected_file_raises(self, _sleep):
        session = FakeSession([
            FakeResponse(201, {'id': 'file_4', 'status': 'processing'}),
            FakeResponse(200, {
                'id': 'file_4',
                'status': 'rejected',
                'error': {'code': 'unsupported_media', 'message': 'bad media'},
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            with self.assertRaises(SignSpeakError) as ctx:
                translate(self.make_file(), 'appointment')
        self.assertEqual(ctx.exception.code, 'unsupported_media')

    @patch.dict(os.environ, {'RECOGNITION_MODE': 'mock'})
    def test_mock_translate_never_calls_network(self):
        with patch('checkin.sign_speak.requests.Session') as session_cls:
            result = translate(None, 'appointment')
        session_cls.assert_not_called()
        self.assertEqual(result['mode'], 'mock')
        self.assertIsNone(result['confidence'])
        self.assertEqual(result['segments'], [])

    @patch.dict(os.environ, live_env)
    def test_list_models_returns_account_models(self):
        session = FakeSession([
            FakeResponse(200, {'object': 'list', 'data': [{'id': 'slr.4.md', 'modality': 'slr', 'status': 'active'}]}),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            models = list_models('slr')
        self.assertEqual(models[0]['id'], 'slr.4.md')
        call = session.calls[0]
        self.assertEqual(call['url'], BASE + '/models')
        self.assertEqual(call['kwargs']['params'], {'modality': 'slr'})
        self.assertEqual(call['kwargs']['headers']['Authorization'], 'Bearer test-secret-key')

    @patch.dict(os.environ, live_env)
    def test_submit_feedback_contract(self):
        session = FakeSession([
            FakeResponse(201, {'id': 'fb_1', 'object': 'feedback', 'segment_id': 'seg_1'}),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            result = submit_feedback('seg_1', 'bad', 'Corrected text', '')
        self.assertEqual(result['id'], 'fb_1')
        call = session.calls[0]
        self.assertEqual(call['method'], 'POST')
        self.assertEqual(call['url'], BASE + '/feedback')
        self.assertEqual(call['kwargs']['json'], {
            'segment_id': 'seg_1',
            'rating': 'bad',
            'correction': 'Corrected text',
        })
        self.assertEqual(call['kwargs']['headers']['Authorization'], 'Bearer test-secret-key')

    @patch.dict(os.environ, live_env)
    def test_provider_error_is_structured(self):
        session = FakeSession([
            FakeResponse(404, {
                'error': {'type': 'not_found_error', 'code': 'not_found', 'message': 'No such segment'},
                'request_id': 'req_123',
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            with self.assertRaises(SignSpeakError) as ctx:
                submit_feedback('seg_missing', 'good')
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.code, 'not_found')
        self.assertEqual(ctx.exception.request_id, 'req_123')

    def test_translate_requires_api_key_in_live_mode(self):
        with patch.dict(os.environ, {'RECOGNITION_MODE': 'live', 'SIGN_SPEAK_API_KEY': ''}):
            with self.assertRaises(SignSpeakError) as ctx:
                translate(self.make_file(), 'appointment')
        self.assertEqual(ctx.exception.code, 'missing_api_key')

    avatar_env = {
        **live_env,
        'AVATAR_MODE': 'live',
        'SIGN_SPEAK_AVATAR_MODEL': 'slg.3.md',
        'SIGN_SPEAK_AVATAR_ID': 'default-male',
    }

    @patch.dict(os.environ, avatar_env)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_avatar_generation_contract_and_polling(self, _sleep):
        session = FakeSession([
            FakeResponse(202, {'id': 'slggen_1', 'status': 'queued', 'object': 'sign.generation'}),
            FakeResponse(200, {'id': 'slggen_1', 'status': 'in_progress'}),
            FakeResponse(200, {
                'id': 'slggen_1',
                'status': 'completed',
                'model': 'slg.3.md',
                'avatar': 'default-male',
                'output': {
                    'file_id': 'file_gen_1',
                    'url': 'https://storage.example.test/out.mp4?signature=x',
                    'expires_at': 2000000000,
                    'mime_type': 'video/mp4',
                    'duration_sec': 2.1,
                },
                'segments': [{
                    'id': 'seg_1',
                    'start': 0.0,
                    'end': 2.1,
                    'text': 'Please come to reception.',
                }],
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            result = generate_avatar('Please come to reception.')

        self.assertEqual(result['mode'], 'live')
        self.assertEqual(result['url'], 'https://storage.example.test/out.mp4?signature=x')
        self.assertEqual(result['file_id'], 'file_gen_1')
        self.assertEqual(result['expires_at'], 2000000000)
        self.assertEqual(result['duration_sec'], 2.1)
        self.assertEqual(result['job_id'], 'slggen_1')
        self.assertEqual(result['model'], 'slg.3.md')
        self.assertEqual(result['avatar'], 'default-male')
        self.assertEqual(result['segments'][0]['id'], 'seg_1')

        self.assertEqual(session.headers['Authorization'], 'Bearer test-secret-key')
        create_call = session.calls[0]
        self.assertEqual(create_call['method'], 'POST')
        self.assertEqual(create_call['url'], BASE + '/sign/generations')
        self.assertEqual(create_call['kwargs']['json'], {
            'model': 'slg.3.md',
            'input': {'text': 'Please come to reception.'},
            'avatar': 'default-male',
        })
        self.assertIn('Idempotency-Key', create_call['kwargs']['headers'])
        self.assertEqual(session.calls[1]['url'], BASE + '/sign/generations/slggen_1')
        self.assertEqual(session.calls[2]['url'], BASE + '/sign/generations/slggen_1')
        self.assertFalse(any(call['method'] == 'DELETE' for call in session.calls))

    @patch.dict(os.environ, {'AVATAR_MODE': 'mock', 'SIGN_SPEAK_API_KEY': ''})
    def test_avatar_generation_never_calls_network_in_mock_mode(self):
        with patch('checkin.sign_speak.requests.Session') as session_cls:
            result = generate_avatar('Please come to reception.')
        session_cls.assert_not_called()
        self.assertEqual(result['mode'], 'mock')
        self.assertFalse(result['available'])
        self.assertEqual(result['segments'], [])

    def test_avatar_generation_requires_api_key_in_live_mode(self):
        with patch.dict(os.environ, {'AVATAR_MODE': 'live', 'SIGN_SPEAK_API_KEY': ''}):
            with self.assertRaises(SignSpeakError) as ctx:
                generate_avatar('Please come to reception.')
        self.assertEqual(ctx.exception.code, 'missing_api_key')

    @patch.dict(os.environ, avatar_env)
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_failed_avatar_generation_raises_provider_error(self, _sleep):
        session = FakeSession([
            FakeResponse(202, {'id': 'slggen_2', 'status': 'queued'}),
            FakeResponse(200, {
                'id': 'slggen_2',
                'status': 'failed',
                'error': {'type': 'api_error', 'code': 'generation_failed', 'message': 'failed'},
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            with self.assertRaises(SignSpeakError) as ctx:
                generate_avatar('Please come to reception.')
        self.assertEqual(ctx.exception.code, 'generation_failed')

    @patch.dict(os.environ, avatar_env)
    def test_refresh_avatar_url_contract(self):
        session = FakeSession([
            FakeResponse(200, {
                'id': 'slggen_1',
                'status': 'completed',
                'model': 'slg.3.md',
                'avatar': 'default-female',
                'output': {
                    'file_id': 'file_gen_1',
                    'url': 'https://storage.example.test/fresh.mp4?signature=new',
                    'expires_at': 2000000100,
                    'mime_type': 'video/mp4',
                    'duration_sec': 2.1,
                },
            }),
        ])
        with patch('checkin.sign_speak.requests.Session', return_value=session):
            result = refresh_avatar_url('slggen_1')
        self.assertEqual(result['url'], 'https://storage.example.test/fresh.mp4?signature=new')
        self.assertEqual(result['expires_at'], 2000000100)
        call = session.calls[0]
        self.assertEqual(call['method'], 'GET')
        self.assertEqual(call['url'], BASE + '/sign/generations/slggen_1')
        self.assertEqual(call['kwargs']['headers']['Authorization'], 'Bearer test-secret-key')

    def test_open_avatar_stream_rejects_non_https_and_forwards_range(self):
        with self.assertRaises(SignSpeakError) as ctx:
            open_avatar_stream('http://storage.example.test/out.mp4')
        self.assertEqual(ctx.exception.code, 'invalid_response')
        upstream = FakeUpstream(b'video')
        with patch('checkin.sign_speak.requests.get', return_value=upstream) as get:
            result = open_avatar_stream('https://storage.example.test/out.mp4', 'bytes=0-4')
        self.assertIs(result, upstream)
        get.assert_called_once_with(
            'https://storage.example.test/out.mp4',
            headers={'Range': 'bytes=0-4'},
            stream=True,
            timeout=(10, 30),
        )


class YouTubeUrlParsingTests(SimpleTestCase):
    def test_accepts_common_youtube_url_forms(self):
        cases = [
            'https://www.youtube.com/watch?v=jxPnYif7AF8',
            'https://youtube.com/watch?v=jxPnYif7AF8&t=3s',
            'https://m.youtube.com/watch?v=jxPnYif7AF8',
            'https://music.youtube.com/watch?v=jxPnYif7AF8',
            'https://youtu.be/jxPnYif7AF8?si=abc',
            'https://www.youtube.com/shorts/jxPnYif7AF8',
            'https://www.youtube.com/embed/jxPnYif7AF8',
            'https://www.youtube.com/live/jxPnYif7AF8',
            'https://www.youtube-nocookie.com/embed/jxPnYif7AF8',
            '  https://www.youtube.com/watch?v=jxPnYif7AF8  ',
            'http://www.youtube.com/watch?v=jxPnYif7AF8',
        ]
        for raw in cases:
            with self.subTest(raw=raw):
                ref = parse_youtube_url(raw)
                self.assertEqual(ref.video_id, 'jxPnYif7AF8')
                self.assertEqual(
                    ref.canonical_url, 'https://www.youtube.com/watch?v=jxPnYif7AF8'
                )

    def test_rejects_non_youtube_and_malformed_urls(self):
        cases = [
            'https://example.com/watch?v=jxPnYif7AF8',
            'https://www.youtube.com.evil.example/watch?v=jxPnYif7AF8',
            'https://youtube.com@evil.example/watch?v=jxPnYif7AF8',
            'javascript:alert(1)',
            'file:///etc/passwd',
            'ftp://www.youtube.com/watch?v=jxPnYif7AF8',
            'https://www.youtube.com/watch?v=short',
            'https://www.youtube.com/playlist?list=PL123',
            'https://youtu.be/',
            'https://www.youtube.com:8443/watch?v=jxPnYif7AF8',
            '',
            None,
        ]
        for raw in cases:
            with self.subTest(raw=raw):
                with self.assertRaises(YouTubeImportError) as ctx:
                    parse_youtube_url(raw)
                self.assertEqual(ctx.exception.status, 400)
                self.assertEqual(ctx.exception.code, 'invalid_url')


class FakePytubeExceptions:
    class VideoUnavailable(Exception):
        pass


class FakeStream:
    def __init__(
        self,
        data,
        *,
        kind='video',
        height=360,
        is_adaptive=True,
        abr=None,
        bitrate=800000,
        is_live=False,
        reported_size=None,
        fail_downloads=0,
    ):
        self.data = data
        self.type = kind
        self.height = height
        self.is_adaptive = is_adaptive
        self.abr = abr
        self.bitrate = bitrate
        self.is_live = is_live
        self.mime_type = 'video/mp4' if kind == 'video' else 'audio/mp4'
        self.filesize = len(data) if reported_size is None else reported_size
        self.filesize_approx = self.filesize
        self.progress_callback = None
        self.fail_downloads = fail_downloads

    def download(self, output_path=None, filename=None, **_kwargs):
        path = os.path.join(output_path, filename)
        if self.fail_downloads > 0:
            self.fail_downloads -= 1
            raise OSError('transient stream failure')
        self.progress_callback(self, self.data, 0)
        with open(path, 'wb') as handle:
            handle.write(self.data)
        return path


class FakeStreams:
    def __init__(self, items):
        self.items = items

    def filter(self, file_extension=None):
        if file_extension is None:
            return list(self.items)
        return list(self.items)


def fake_pytubefix(video_streams=(), audio_streams=(), *, title='Synthetic video', length=6.0, error=None):
    class FakeYouTube:
        def __init__(self, url, on_progress_callback=None):
            if error is not None:
                raise error
            self.title = title
            self.length = length
            for stream in (*video_streams, *audio_streams):
                stream.progress_callback = on_progress_callback
            self.streams = FakeStreams([*video_streams, *audio_streams])

    return FakeYouTube, FakePytubeExceptions


class YouTubeImportTests(ApiTestBase):
    URL = 'https://www.youtube.com/watch?v=jxPnYif7AF8'

    def fake_download(self, data=None):
        data = data if data is not None else mp4_bytes()
        calls = {}

        def download(url, *, directory, max_bytes, max_seconds):
            calls['url'] = url
            calls['directory'] = directory
            calls['max_bytes'] = max_bytes
            calls['max_seconds'] = max_seconds
            path = os.path.join(directory, 'video.mp4')
            with open(path, 'wb') as handle:
                handle.write(data)
            return YouTubeVideo(
                path=path,
                filename='youtube-jxPnYif7AF8.mp4',
                content_type='video/mp4',
                size=len(data),
                duration=6.0,
                title='Synthetic title',
                has_audio=False,
            )

        return download, calls

    def test_import_streams_video_and_removes_temporary_directory(self):
        download, calls = self.fake_download()
        with patch('checkin.views.download_youtube_video', side_effect=download):
            response = self.client.post(
                '/api/video/youtube/', {'url': self.URL}, content_type='application/json'
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], 'video/mp4')
        self.assertEqual(
            response['Content-Disposition'], 'attachment; filename="youtube-jxPnYif7AF8.mp4"'
        )
        self.assertEqual(response['Cache-Control'], 'private, no-store')
        self.assertEqual(response['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(b''.join(response.streaming_content), mp4_bytes())
        self.assertEqual(calls['url'], self.URL)
        self.assertEqual(calls['max_seconds'], settings.YOUTUBE_MAX_SECONDS)
        self.assertTrue(calls['directory'].startswith(tempfile.gettempdir()))
        self.assertFalse(os.path.exists(calls['directory']))
        self.assertEqual(Intake.objects.count(), 0)
        self.assertEqual(Recognition.objects.count(), 0)

    def test_import_requires_url_and_cleans_up_on_errors(self):
        empty = self.client.post('/api/video/youtube/', {}, content_type='application/json')
        self.assertEqual(empty.status_code, 400)
        blank = self.client.post(
            '/api/video/youtube/', {'url': '   '}, content_type='application/json'
        )
        self.assertEqual(blank.status_code, 400)

        with patch(
            'checkin.views.download_youtube_video',
            side_effect=YouTubeImportError('Only YouTube links are supported.', code='invalid_url'),
        ):
            invalid = self.client.post(
                '/api/video/youtube/',
                {'url': 'https://example.com/video'},
                content_type='application/json',
            )
        self.assertEqual(invalid.status_code, 400)
        self.assertIn('Only YouTube links', invalid.json()['error'])

        with patch(
            'checkin.views.download_youtube_video',
            side_effect=YouTubeImportError(
                'That YouTube video is 90 seconds long. The limit is 60 seconds.',
                code='too_long',
            ),
        ):
            too_long = self.client.post(
                '/api/video/youtube/', {'url': self.URL}, content_type='application/json'
            )
        self.assertEqual(too_long.status_code, 400)
        self.assertIn('90 seconds', too_long.json()['error'])

        directories = []

        def failing(url, *, directory, **_kwargs):
            directories.append(directory)
            raise RuntimeError('upstream secret detail')

        with patch('checkin.views.download_youtube_video', side_effect=failing):
            failed = self.client.post(
                '/api/video/youtube/', {'url': self.URL}, content_type='application/json'
            )
        self.assertEqual(failed.status_code, 502)
        self.assertNotIn('upstream secret detail', failed.content.decode())
        self.assertEqual(len(directories), 1)
        self.assertFalse(os.path.exists(directories[0]))
        self.assertEqual(Recognition.objects.count(), 0)

    def test_import_rejects_download_that_is_not_a_video(self):
        download, calls = self.fake_download(data=b'<html>not a video</html>')
        with patch('checkin.views.download_youtube_video', side_effect=download):
            response = self.client.post(
                '/api/video/youtube/', {'url': self.URL}, content_type='application/json'
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn('not a supported MP4', response.json()['error'])
        self.assertFalse(os.path.exists(calls['directory']))

    def test_import_is_throttled(self):
        download, _calls = self.fake_download()
        with patch('checkin.views.download_youtube_video', side_effect=download):
            responses = []
            for _ in range(11):
                response = self.client.post(
                    '/api/video/youtube/', {'url': self.URL}, content_type='application/json'
                )
                if response.status_code == 200:
                    b''.join(response.streaming_content)
                responses.append(response)
        self.assertEqual([item.status_code for item in responses[:10]], [200] * 10)
        self.assertEqual(responses[10].status_code, 429)
        self.assertIn('Retry-After', responses[10])


class YouTubeDownloadTests(SimpleTestCase):
    URL = 'https://www.youtube.com/watch?v=jxPnYif7AF8'

    def _download(self, fake, directory, *, max_bytes=1024, max_seconds=60):
        with patch('checkin.youtube._import_pytubefix', return_value=fake):
            return download_youtube_video(
                self.URL,
                directory=directory,
                max_bytes=max_bytes,
                max_seconds=max_seconds,
            )

    def test_downloads_adaptive_video_without_audio_when_ffmpeg_is_missing(self):
        video = FakeStream(mp4_bytes(), height=360)
        fake = fake_pytubefix(video_streams=[video])
        with tempfile.TemporaryDirectory() as directory, patch(
            'checkin.youtube.shutil.which', return_value=None
        ):
            result = self._download(fake, directory)
            self.assertEqual(result.filename, 'youtube-jxPnYif7AF8.mp4')
            self.assertEqual(result.content_type, 'video/mp4')
            self.assertEqual(result.size, len(mp4_bytes()))
            self.assertEqual(result.duration, 6.0)
            self.assertFalse(result.has_audio)
            with open(result.path, 'rb') as handle:
                self.assertEqual(handle.read(), mp4_bytes())
            self.assertEqual(sorted(os.listdir(directory)), ['video.mp4'])

    def test_merges_audio_when_ffmpeg_is_available(self):
        video = FakeStream(mp4_bytes(), height=360)
        audio = FakeStream(b'audio-bytes', kind='audio', abr=48)
        fake = fake_pytubefix(video_streams=[video], audio_streams=[audio])

        def fake_run(command, **kwargs):
            self.assertEqual(command[0], '/usr/bin/ffmpeg')
            self.assertIn('-c', command)
            with open(command[-1], 'wb') as handle:
                handle.write(mp4_bytes() + b'-merged')

        with tempfile.TemporaryDirectory() as directory, patch(
            'checkin.youtube.shutil.which', return_value='/usr/bin/ffmpeg'
        ), patch('checkin.youtube.subprocess.run', side_effect=fake_run) as run:
            result = self._download(fake, directory, max_bytes=200)
            run.assert_called_once()
            self.assertTrue(result.has_audio)
            self.assertEqual(os.path.basename(result.path), 'merged.mp4')
            self.assertEqual(sorted(os.listdir(directory)), ['merged.mp4'])
            with open(result.path, 'rb') as handle:
                self.assertEqual(handle.read(), mp4_bytes() + b'-merged')

    def test_rejects_videos_over_duration_and_size_limits(self):
        video = FakeStream(mp4_bytes(), height=360)
        fake = fake_pytubefix(video_streams=[video], length=90.0)
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory, max_seconds=60)
        self.assertEqual(ctx.exception.code, 'too_long')
        self.assertIn('90 seconds', str(ctx.exception))

        too_big = FakeStream(mp4_bytes(), height=360, reported_size=500)
        fake = fake_pytubefix(video_streams=[too_big])
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory, max_bytes=100)
        self.assertEqual(ctx.exception.code, 'too_large')

        mid_download_big = FakeStream(b'x' * 200, height=360, reported_size=50)
        fake = fake_pytubefix(video_streams=[mid_download_big])
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory, max_bytes=100)
        self.assertEqual(ctx.exception.code, 'too_large')

    def test_metadata_network_error_retries_once(self):
        video = FakeStream(mp4_bytes(), height=360)
        FakeYouTube, exceptions = fake_pytubefix(video_streams=[video])
        attempts = {'count': 0}

        def flaky_youtube(url, on_progress_callback=None):
            attempts['count'] += 1
            if attempts['count'] == 1:
                raise OSError('transient network error')
            return FakeYouTube(url, on_progress_callback=on_progress_callback)

        with tempfile.TemporaryDirectory() as directory, patch(
            'checkin.youtube._import_pytubefix', return_value=(flaky_youtube, exceptions)
        ), patch('checkin.youtube.time.sleep') as sleep:
            result = download_youtube_video(
                self.URL, directory=directory, max_bytes=1024, max_seconds=60
            )
            self.assertEqual(result.size, len(mp4_bytes()))
        self.assertEqual(attempts['count'], 2)
        sleep.assert_called_once_with(0.5)

    def test_stream_download_retries_once(self):
        video = FakeStream(mp4_bytes(), height=360, fail_downloads=1)
        fake = fake_pytubefix(video_streams=[video])
        with tempfile.TemporaryDirectory() as directory, patch(
            'checkin.youtube.shutil.which', return_value=None
        ), patch('checkin.youtube.time.sleep') as sleep:
            result = self._download(fake, directory)
            self.assertEqual(result.size, len(mp4_bytes()))
            self.assertFalse(video.fail_downloads)
        sleep.assert_called_once_with(0.5)

    def test_rejects_unavailable_live_and_oversized_height_videos(self):
        fake = fake_pytubefix(error=FakePytubeExceptions.VideoUnavailable('gone'))
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory)
        self.assertEqual(ctx.exception.code, 'unavailable')
        self.assertIn('isn’t available', str(ctx.exception))

        live = FakeStream(mp4_bytes(), is_live=True)
        fake = fake_pytubefix(video_streams=[live])
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory)
        self.assertEqual(ctx.exception.code, 'live')

        tall = FakeStream(mp4_bytes(), height=1080)
        fake = fake_pytubefix(video_streams=[tall])
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(YouTubeImportError) as ctx:
                self._download(fake, directory)
        self.assertEqual(ctx.exception.code, 'unsupported')
