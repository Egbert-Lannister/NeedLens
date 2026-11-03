import re
import unicodedata
from typing import Any

from need2code.compat import js_trim, utf16_length

from ..identity import bound_hash, stringify
from ..persistence import ResearchError


def require(condition, code):
    if not condition:
        raise ResearchError(code)


def present(value, code) -> Any:
    require(value is not None, code)
    return value


def object_fields(value, required, optional=(), code="BOUND_REVIEW_STALE_OR_INVALID"):
    require(
        isinstance(value, dict)
        and set(required) <= value.keys()
        and value.keys() <= set(required) | set(optional),
        code,
    )
    return value


def string(value, minimum=1, maximum=256, trim=False):
    if not isinstance(value, str):
        return False
    return minimum <= utf16_length(js_trim(value) if trim else value) <= maximum


def digest(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def integer(value, minimum=0, maximum=2**53 - 1):
    return type(value) is int and minimum <= value <= maximum


def array(value, minimum=0, maximum=100_000):
    return isinstance(value, list) and minimum <= len(value) <= maximum


def region(value=None):
    return js_trim(unicodedata.normalize("NFKC", value or "")).lower()


def market(value):
    return stringify([value["language"], region(value.get("region"))])


def canonical(value):
    # Legacy canonicalization uses localeCompare; proof object field names are
    # ASCII schema identifiers. Do not use this for arbitrary user-keyed maps.
    if isinstance(value, list):
        return [canonical(item) for item in value]
    if isinstance(value, dict):
        return {key: canonical(value[key]) for key in sorted(value)}
    return value


def canonical_hash(value):
    return bound_hash(canonical(value))
