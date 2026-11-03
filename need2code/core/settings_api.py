from cryptography.exceptions import InvalidTag
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .http import ApiError, read_json
from .settings_service import public_settings, update_settings
from .views import api_user


@api_user
@never_cache
@require_http_methods(["GET", "PUT"])
def settings_api(request):
    try:
        value = (
            update_settings(request.user.pk, read_json(request))
            if request.method == "PUT"
            else public_settings(request.user)
        )
    except ApiError:
        raise
    except InvalidTag:
        raise ApiError(
            "Credential encryption key does not match the stored credentials",
            503,
            "CREDENTIAL_DECRYPTION_FAILED",
        ) from None
    except ValueError as exc:
        raise ApiError(str(exc)) from None
    return JsonResponse({"settings": value})
