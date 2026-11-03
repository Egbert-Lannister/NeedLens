import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "need2code.settings")
from .upload_gate import UploadGate

application = UploadGate(get_asgi_application())
