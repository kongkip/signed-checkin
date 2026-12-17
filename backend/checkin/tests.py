import io
import os
import time
from datetime import timedelta
from unittest.mock import patch

import requests
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Feedback, Intake, Recognition, TicketMessage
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
        invalid = self.client.patch(
            url, {'reply': 'Made-up reply'}, content_type='application/json'
        )
        self.assertEqual(invalid.status_code, 400)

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
    @patch('checkin.sign_speak.time.sleep', return_value=None)
    def test_live_translation_contract_and_segments(self, _sleep):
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
