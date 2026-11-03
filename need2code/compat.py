"""Explicit UTF-16 boundaries for legacy evidence locators.

JSON fingerprint compatibility is intentionally not inferred from json.dumps.
"""

import re
from datetime import UTC, datetime

# ECMAScript WhiteSpace + LineTerminator; Python str.strip()/\s additionally
# consume control characters that JavaScript preserves and omit U+FEFF.
JS_WHITESPACE = "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
JS_SPACE_PATTERN = re.compile("[" + JS_WHITESPACE + "]+")


def js_trim(value: str) -> str:
    return value.strip(JS_WHITESPACE)


def utf16_length(text: str) -> int:
    return len(text.encode("utf-16-le", errors="surrogatepass")) // 2


def utf16_slice(text: str, start: int, end: int | None = None) -> str:
    raw = text.encode("utf-16-le", errors="surrogatepass")
    length = len(raw) // 2

    def bound(value: int) -> int:
        return min(value, length) if value >= 0 else max(length + value, 0)

    left = bound(start)
    right = length if end is None else bound(end)
    return raw[left * 2 : max(left, right) * 2].decode(
        "utf-16-le", errors="surrogatepass"
    )


def iso_milliseconds(value: datetime) -> str:
    if value.tzinfo is None:
        raise ValueError("Timezone required for research identity")
    return (
        value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    )


def epoch_milliseconds(value: datetime) -> int:
    if value.tzinfo is None:
        raise ValueError("Timezone required for research identity")
    delta = value.astimezone(UTC) - datetime(1970, 1, 1, tzinfo=UTC)
    return delta.days * 86_400_000 + delta.seconds * 1000 + delta.microseconds // 1000
