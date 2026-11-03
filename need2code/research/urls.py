"""The legacy WHATWG URL / URLSearchParams identity, without a Node runtime."""

import re

from ada_url import URL, URLSearchParams


def canonical_url(raw, *, sort_query=True, strip_trailing=True):
    url = URL(raw)
    url.hash = ""
    params = URLSearchParams(url.search)
    changed = False
    for key in list(params.keys()):
        if re.match(r"^(utm_|fbclid$|gclid$)", key, re.IGNORECASE):
            params.delete(key)
            changed = True
    if sort_query:
        params.sort()
        changed = True
    # JS URL.searchParams mutation reserializes the query, including spaces/~.
    # Merely reading an untouched query leaves its original encoding intact.
    if changed:
        url.search = str(params)
    result = url.href
    return result[:-1] if strip_trailing and result.endswith("/") else result
