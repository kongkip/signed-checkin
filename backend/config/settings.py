import os
from pathlib import Path


def _int_env(name, default):
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


SECRET_KEY = os.getenv('DJANGO_SECRET_KEY', 'local-demo-only')
DEBUG = os.getenv('DJANGO_DEBUG', '1') == '1'
ALLOWED_HOSTS = os.getenv('ALLOWED_HOSTS', 'localhost,127.0.0.1,backend').split(',')
ROOT_URLCONF = 'config.urls'
INSTALLED_APPS = [
    'django.contrib.contenttypes',
    'django.contrib.auth',
    'django.contrib.sessions',
    'rest_framework',
    'checkin',
]
MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
]
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.getenv('POSTGRES_DB', 'checkin'),
        'USER': os.getenv('POSTGRES_USER', 'checkin'),
        'PASSWORD': os.getenv('POSTGRES_PASSWORD', 'checkin'),
        'HOST': os.getenv('DB_HOST', 'db'),
        'PORT': '5432',
    }
} if os.getenv('DB_HOST') else {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': 'db.sqlite3',
    }
}
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True
HOSTED_DEMO = os.getenv('HOSTED_DEMO', '0') == '1'

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'checkin.demo.DemoSessionAuthentication' if HOSTED_DEMO
        else 'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.AllowAny',
    ],
    'DEFAULT_THROTTLE_RATES': {
        'recognize': os.getenv('RECOGNIZE_RATE', '30/min'),
        'create_ticket': os.getenv('CREATE_TICKET_RATE', '30/min'),
        'feedback': os.getenv('FEEDBACK_RATE', '30/min'),
        'message': os.getenv('MESSAGE_RATE', '30/min'),
        'login': os.getenv('LOGIN_RATE', '10/min'),
        'youtube_download': os.getenv('YOUTUBE_DOWNLOAD_RATE', '10/min'),
        'asl_playback': os.getenv('ASL_PLAYBACK_RATE', '20/min'),
    },
}

ASL_ASSET_DIR = Path(
    os.getenv('ASL_ASSET_DIR')
    or str(Path(__file__).resolve().parent.parent / 'asl_assets')
)

DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024

PATIENT_SESSION_HOURS = _int_env('PATIENT_SESSION_HOURS', 24)
RECOGNITION_TOKEN_MINUTES = _int_env('RECOGNITION_TOKEN_MINUTES', 60)
RETENTION_DAYS = _int_env('RETENTION_DAYS', 7)
YOUTUBE_MAX_SECONDS = max(1, _int_env('YOUTUBE_MAX_SECONDS', 60))
VIDEO_MAX_SECONDS = max(1, _int_env('VIDEO_MAX_SECONDS', 20)) if HOSTED_DEMO else None
DEMO_DAILY_LIMITS = {
    'recognition': max(0, _int_env('DEMO_DAILY_RECOGNITIONS', 30)),
    'avatar': max(0, _int_env('DEMO_DAILY_AVATARS', 20)),
    'avatar_refresh': max(0, _int_env('DEMO_DAILY_AVATAR_REFRESHES', 40)),
    'feedback': max(0, _int_env('DEMO_DAILY_FEEDBACK', 20)),
}

SESSION_COOKIE_AGE = PATIENT_SESSION_HOURS * 3600
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'
CSRF_COOKIE_SAMESITE = 'Lax'
CSRF_COOKIE_HTTPONLY = False
SECURE_COOKIES = os.getenv('DJANGO_SECURE_COOKIES', '0') == '1'
SESSION_COOKIE_SECURE = SECURE_COOKIES
CSRF_COOKIE_SECURE = SECURE_COOKIES
if HOSTED_DEMO:
    # The only ingress is the Compose frontend, which overwrites this header.
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        'CSRF_TRUSTED_ORIGINS',
        'http://localhost:5173,http://127.0.0.1:5173',
    ).split(',')
    if origin.strip()
]
