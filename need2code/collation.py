"""ECMAScript en-US collation via the OS ICU library, without a Node runtime.

Windows 10+ supplies ICU; Linux deployment explicitly installs libicu.
These keys are for sorting only, never persisted hashes.
"""

import ctypes
import ctypes.util
import functools
import os
import re


@functools.lru_cache(maxsize=1)
def _api():
    path = ctypes.util.find_library("icu" if os.name == "nt" else "icui18n")
    if not path:
        raise RuntimeError("LEGACY_ICU_COLLATION_UNAVAILABLE")
    library = ctypes.CDLL(path)
    suffixes = [""] + ["_" + v for v in re.findall(r"\d+", path)[::-1]]

    def function(name):
        for suffix in suffixes:
            value = getattr(library, name + suffix, None)
            if value is not None:
                return value
        raise RuntimeError("LEGACY_ICU_COLLATION_UNAVAILABLE")

    opening, attribute, sort_key = (
        function(name) for name in ("ucol_open", "ucol_setAttribute", "ucol_getSortKey")
    )
    opening.argtypes = [ctypes.c_char_p, ctypes.POINTER(ctypes.c_int32)]
    opening.restype = ctypes.c_void_p
    attribute.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int32,
        ctypes.c_int32,
        ctypes.POINTER(ctypes.c_int32),
    ]
    attribute.restype = None
    sort_key.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_uint16),
        ctypes.c_int32,
        ctypes.POINTER(ctypes.c_uint8),
        ctypes.c_int32,
    ]
    sort_key.restype = ctypes.c_int32
    status = ctypes.c_int32(0)
    collator = opening(b"en_US", ctypes.byref(status))
    if not collator or status.value > 0:
        raise RuntimeError("LEGACY_ICU_COLLATION_UNAVAILABLE")
    # Intl.Collator sort/variant/non-numeric/default case order. ICU warnings
    # (negative UErrorCode values) do not mean initialization failed.
    for option, value in ((1, 21), (2, 16), (4, 17), (5, 2), (7, 16)):
        status.value = 0
        attribute(collator, option, value, ctypes.byref(status))
        if status.value > 0:
            function("ucol_close")(ctypes.c_void_p(collator))
            raise RuntimeError("LEGACY_ICU_COLLATION_UNAVAILABLE")
    return library, collator, sort_key


def key(value):
    """Stable ICU sort key of a complete string, including UTF-16 surrogates."""
    _, collator, sort_key = _api()
    raw = value.encode("utf-16-le", "surrogatepass")
    units = (ctypes.c_uint16 * (len(raw) // 2)).from_buffer_copy(raw)
    size = sort_key(collator, units, len(units), None, 0)
    if size < 1:
        raise RuntimeError("LEGACY_ICU_COLLATION_FAILED")
    result = (ctypes.c_uint8 * size)()
    if sort_key(collator, units, len(units), result, size) != size:
        raise RuntimeError("LEGACY_ICU_COLLATION_FAILED")
    return bytes(result)
