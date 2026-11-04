"""Isolated development settings; never discovers the legacy business database."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PACKAGE_DIR = Path(__file__).resolve().parent
# Anchor runtime paths to the application location, regardless of the launch directory.
DATA_DIR = (BASE_DIR / os.environ.get("NEED2CODE_DATA_DIR", "data")).resolve()
SECRET_KEY = os.environ.get("NEED2CODE_SECRET_KEY", "")
if not SECRET_KEY:
    from django.core.exceptions import ImproperlyConfigured

    raise ImproperlyConfigured("Set NEED2CODE_SECRET_KEY explicitly")
DEBUG = False
ALLOWED_HOSTS = os.environ.get(
    "NEED2CODE_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]"
).split(",")
ROOT_URLCONF = "need2code.urls"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "need2code.core",
    "need2code.agent_runs",
]
AUTH_USER_MODEL = "core.User"
AUTHENTICATION_BACKENDS = ["need2code.core.auth.LegacyBackend"]
LOGIN_URL = "/login"
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
_database = os.environ.get("NEED2CODE_DATABASE", str(DATA_DIR / "python.db"))
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": (
            _database
            if _database == ":memory:"
            else str((BASE_DIR / _database).resolve())
        ),
        "OPTIONS": {"timeout": 15},
    }
}
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates", PACKAGE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
            ]
        },
    }
]
STATIC_URL = "/static/"
STATIC_ROOT = DATA_DIR / "staticfiles"
WHITENOISE_USE_FINDERS = True
DATA_UPLOAD_MAX_MEMORY_SIZE = 11 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 256 * 1024
USE_TZ = True
TIME_ZONE = "UTC"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = os.environ.get("NEED2CODE_HTTPS") == "1"
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
CSRF_TRUSTED_ORIGINS = [
    v for v in os.environ.get("NEED2CODE_CSRF_ORIGINS", "").split(",") if v
]
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
