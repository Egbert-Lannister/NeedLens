"""Public optimistic-concurrency envelope shared by foreground mutations."""

from django.utils.dateparse import parse_datetime

from need2code.compat import utf16_length

from .persistence import ResearchError


def mutation_identity(body):
    revision, timestamp, key = (
        body.get(name)
        for name in ("expectedRevision", "expectedUpdatedAt", "idempotencyKey")
    )
    # JSON numbers have one Number type in the original runtime; 1.0 is an int.
    if isinstance(revision, float) and revision.is_integer():
        revision = int(revision)
    if (
        type(revision) is not int
        or revision < 1
        or not isinstance(timestamp, str)
        or not isinstance(key, str)
        or not 8 <= utf16_length(key) <= 160
    ):
        raise ResearchError("INVALID_INPUT", 400)
    try:
        parsed = parse_datetime(timestamp)
    except ValueError:
        parsed = None
    if parsed is None or parsed.tzinfo is None:
        raise ResearchError("INVALID_INPUT", 400)
    return revision, parsed, key
