"""Legacy ECMAScript JSON identities, with explicit omission semantics."""

import hashlib
import json
import math

UNDEFINED = object()


def _string(value):
    value = value.encode("utf-16-le", "surrogatepass").decode(
        "utf-16-le", "surrogatepass"
    )
    encoded = json.dumps(value, ensure_ascii=False)
    return "".join(
        f"\\u{ord(c):04x}" if 0xD800 <= ord(c) <= 0xDFFF else c for c in encoded
    )


def _number(value):
    value = float(value)
    if not math.isfinite(value):
        return "null"
    if value == 0:
        return "0"
    sign = "-" if value < 0 else ""
    value = abs(value)
    text = repr(value).lower()
    mantissa, _, exponent_text = text.partition("e")
    exponent = int(exponent_text or "0")
    integer, _, fraction = mantissa.partition(".")
    digits = (integer + fraction).rstrip("0") or "0"
    position = len(integer) + exponent
    if 1e-6 <= value < 1e21:
        if position <= 0:
            text = "0." + "0" * -position + digits
        elif position >= len(digits):
            text = digits + "0" * (position - len(digits))
        else:
            text = digits[:position] + "." + digits[position:]
    else:
        power = position - 1
        text = (
            digits[0]
            + ("." + digits[1:] if len(digits) > 1 else "")
            + "e"
            + ("+" if power >= 0 else "-")
            + str(abs(power))
        )
    return sign + text


def stringify(value):
    if value is UNDEFINED:
        raise ValueError("Undefined top-level identity")
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return _string(value)
    if isinstance(value, (int, float)):
        return _number(value)
    if isinstance(value, list):
        return (
            "["
            + ",".join(
                "null" if item is UNDEFINED else stringify(item) for item in value
            )
            + "]"
        )
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise ValueError("Identity object keys must be strings")
        indexed = [
            key
            for key in value
            if key.isascii()
            and key.isdigit()
            and str(int(key)) == key
            and int(key) < 2**32 - 1
        ]
        keys = sorted(indexed, key=int) + [key for key in value if key not in indexed]
        return (
            "{"
            + ",".join(
                _string(key) + ":" + stringify(value[key])
                for key in keys
                if value[key] is not UNDEFINED
            )
            + "}"
        )
    raise TypeError("Unsupported identity value")


def text_hash(value):
    # Node UTF-8 replaces unpaired surrogates with U+FFFD.
    value = value.encode("utf-16-le", "surrogatepass").decode(
        "utf-16-le", "surrogatepass"
    )
    clean = "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in value)
    return hashlib.sha256(clean.encode("utf-8")).hexdigest()


def bound_hash(value):
    return text_hash(stringify(value))
