import json
import uuid
from contextlib import contextmanager
from datetime import timedelta

from django.db import transaction
from django.db.models import DateTimeField, ExpressionWrapper, F, Q, Value
from django.db.models.functions import Greatest
from django.utils import timezone

from need2code.core.models import ValidationRun


class ResearchError(Exception):
    def __init__(self, code, status=409):
        self.code, self.status = code, status
        super().__init__(code)


def next_timestamp(previous, now=None):
    """Every successful mutation invalidates the prior public millisecond CAS."""
    return max(
        now if now is not None else timezone.now(), previous + timedelta(milliseconds=1)
    )


def update_timestamp(now=None):
    """Atomic equivalent for fenced QuerySet updates, including lease claims."""
    return Greatest(
        Value(now if now is not None else timezone.now(), output_field=DateTimeField()),
        ExpressionWrapper(
            F("updatedAt") + timedelta(milliseconds=1), output_field=DateTimeField()
        ),
    )


def acquire_lease(run_id, owner_id, expected_updated_at=None, seconds=180):
    now = timezone.now()
    query = ValidationRun.objects.filter(
        pk=run_id,
        projectId__userId_id=owner_id,
        engineVersion=3,
        status__in=["pending", "running", "failed"],
    ).filter(Q(leaseUntil__isnull=True) | Q(leaseUntil__lt=now))
    if expected_updated_at is not None:
        # Legacy timestamps and the public CAS contract use milliseconds, while
        # Django timestamps may contain microseconds. Match the same visible tick.
        expected_updated_at = expected_updated_at.replace(
            microsecond=(expected_updated_at.microsecond // 1000) * 1000
        )
        query = query.filter(
            updatedAt__gte=expected_updated_at,
            updatedAt__lt=expected_updated_at + timedelta(milliseconds=1),
        )
    token = str(uuid.uuid4())
    return (
        token
        if query.update(
            leaseToken=token,
            leaseUntil=now + timedelta(seconds=seconds),
            updatedAt=update_timestamp(now),
        )
        == 1
        else None
    )


def release_lease(run_id, token):
    return ValidationRun.objects.filter(pk=run_id, leaseToken=token).update(
        leaseToken=None, leaseUntil=None, lastServerTickAt=timezone.now()
    )


def renew_lease(run_id, token, seconds=180):
    now = timezone.now()
    return (
        ValidationRun.objects.filter(
            pk=run_id,
            leaseToken=token,
            leaseUntil__gt=now,
            status__in=["pending", "running", "failed"],
        ).update(leaseUntil=now + timedelta(seconds=seconds))
        == 1
    )


def fence(run_id, owner_id, token, revision, *, allow_completed=False):
    excluded = (
        ["paused", "cancelled"]
        if allow_completed
        else ["paused", "cancelled", "completed"]
    )
    current = ValidationRun.objects.filter(
        pk=run_id,
        projectId__userId_id=owner_id,
        engineVersion=3,
        leaseToken=token,
        leaseUntil__gt=timezone.now(),
    ).exclude(status__in=excluded)
    if current.update(leaseToken=token) != 1:
        raise ResearchError("STALE_EXECUTION")
    run = current.first()
    if run is None or json.loads(run.researchState).get("revision") != revision:
        raise ResearchError("STALE_EXECUTION")
    return run


@contextmanager
def fenced(run_id, owner_id, token, revision):
    with transaction.atomic():
        run = fence(run_id, owner_id, token, revision, allow_completed=True)
        yield run
        fence(run_id, owner_id, token, revision, allow_completed=True)
