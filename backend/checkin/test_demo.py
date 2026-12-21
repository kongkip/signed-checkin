from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, RequestFactory, TestCase, override_settings
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request

from .demo import DemoSessionAuthentication, reserve_provider_operation
from .models import DemoUsage


@override_settings(HOSTED_DEMO=True, VIDEO_MAX_SECONDS=20)
class HostedDemoTests(TestCase):
    @override_settings(DEMO_DAILY_LIMITS={'recognition': 1, 'avatar': 0})
    def test_budget_is_shared_and_zero_disables_provider_work(self):
        self.assertTrue(reserve_provider_operation('recognition'))
        self.assertFalse(reserve_provider_operation('recognition'))
        self.assertFalse(reserve_provider_operation('avatar'))
        self.assertEqual(list(DemoUsage.objects.values_list('count', flat=True)), [1])

    @override_settings(DEMO_DAILY_LIMITS={'recognition': 0})
    @patch('checkin.views.valid_demo_video_duration')
    @patch('checkin.views.provider_mode', return_value='live')
    @patch('checkin.views.translate')
    def test_upload_and_budget_rejections_leave_human_escalation_available(self, translate, mode, valid_duration):
        valid_duration.side_effect = [False, True]
        for expected in (400, 429):
            response = self.client.post('/api/recognize/', {
                'consent': 'true',
                'video': SimpleUploadedFile('synthetic.mp4', b'\x00\x00\x00\x18ftypmp42', 'video/mp4'),
            })
            self.assertEqual(response.status_code, expected)
        translate.assert_not_called()
        response = self.client.post('/api/queue/', {'consent': 'true', 'confirmed': False})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()['stage'], 'interpreter_requested')

    @patch('checkin.views.download_youtube_video')
    def test_youtube_import_is_disabled_before_download(self, download):
        self.assertEqual(self.client.post('/api/video/youtube/').status_code, 403)
        download.assert_not_called()

    def test_judge_without_staff_session_needs_csrf_on_writes(self):
        factory = RequestFactory()
        auth = DemoSessionAuthentication()
        request = factory.post('/api/queue/')
        with self.assertRaises(PermissionDenied):
            auth.authenticate(Request(request))

        csrf = Client().get('/api/auth/csrf/').cookies['csrftoken'].value
        request = factory.post('/api/queue/', HTTP_COOKIE=f'csrftoken={csrf}', HTTP_X_CSRFTOKEN=csrf)
        self.assertIsNone(auth.authenticate(Request(request, parsers=[MultiPartParser()])))
