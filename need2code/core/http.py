"""Shared API boundaries. No database work or credentials in error responses."""

import json
from datetime import datetime
from functools import wraps

from django.core.exceptions import RequestDataTooBig
from django.http import Http404, JsonResponse

from need2code.compat import iso_milliseconds


class ApiError(ValueError):
    def __init__(self, message, status=400, code=None):
        super().__init__(message)
        self.status = status
        self.code = code


def research_errors(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        from need2code.research.persistence import ResearchError

        try:
            return view(*args, **kwargs)
        except ResearchError as error:
            return JsonResponse(
                {"error": error.code, "code": error.code}, status=error.status
            )

    return wrapped


def api_errors(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        try:
            return view(*args, **kwargs)
        except Http404:
            return JsonResponse({"error": "Not found"}, status=404)
        except RequestDataTooBig:
            return JsonResponse({"error": "Request too large"}, status=413)
        except ApiError as exc:
            body = {"error": str(exc)}
            if exc.code:
                body["code"] = exc.code
            response = JsonResponse(body, status=exc.status)
            if exc.status == 503:
                response["Retry-After"] = "1"
            return response
        except (json.JSONDecodeError, UnicodeDecodeError):
            return JsonResponse({"error": "Invalid JSON"}, status=400)

    return wrapped


def read_json(request, maximum=1024 * 1024):
    try:
        length = int(request.META.get("CONTENT_LENGTH") or 0)
    except ValueError:
        raise ApiError("Invalid Content-Length") from None
    if length > maximum:
        raise ApiError("Request too large", 413)
    # Bounded even without Content-Length. Django also limits ASGI's upload spool.
    body = request.read(maximum + 1)
    if len(body) > maximum:
        raise ApiError("Request too large", 413)

    def reject_constant(_value):
        raise ApiError("Invalid JSON")

    try:
        value = json.loads(body or b"{}", parse_constant=reject_constant)
    except RecursionError:
        raise ApiError("JSON nesting exceeds the request limit") from None
    if not isinstance(value, dict):
        raise ApiError("Expected JSON object")
    return value


def row_data(row):
    result = {}
    for field in row._meta.fields:
        value = getattr(row, field.attname)
        result[field.name] = (
            iso_milliseconds(value) if isinstance(value, datetime) else value
        )
    return result


def json_value(value, fallback=None):
    try:
        return json.loads(value) if value else fallback
    except (ValueError, TypeError):
        return fallback
