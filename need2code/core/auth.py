import bcrypt
from django.contrib.auth.backends import BaseBackend
from django.contrib.auth.hashers import check_password, make_password

from .models import User


class LegacyBackend(BaseBackend):
    def authenticate(self, request, username=None, password=None, **kwargs):
        if not username or not password:
            return None
        user = User.objects.filter(email=username.strip().lower()).first()
        if user is None:
            make_password(password)
            return None
        if user.password.startswith(("$2a$", "$2b$", "$2y$")):
            # bcryptjs historically truncates at 72 UTF-8 bytes.
            try:
                valid = bcrypt.checkpw(
                    password.encode("utf-8")[:72], user.password.encode("ascii")
                )
            except (ValueError, UnicodeError):
                valid = False
            if valid:
                user.set_password(password)
                user.save(update_fields=["password"])
        else:
            valid = check_password(password, user.password)
        return user if valid else None

    def get_user(self, user_id):
        return User.objects.filter(pk=user_id).first()
