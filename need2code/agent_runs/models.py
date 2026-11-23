import uuid
from typing import ClassVar

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone


class AgentRunJob(models.Model):
    """Scheduling state only; research state and physical-call receipts stay in core."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.OneToOneField(
        "core.ValidationRun", on_delete=models.CASCADE, related_name="agent_job"
    )
    status = models.CharField(max_length=16, default="queued")
    claim_token = models.CharField(max_length=64, null=True, blank=True)
    claim_until = models.DateTimeField(null=True, blank=True)
    revision = models.PositiveIntegerField()
    steps = models.PositiveIntegerField(default=0)
    step_limit = models.PositiveIntegerField(
        default=100, validators=[MinValueValidator(1), MaxValueValidator(1000)]
    )
    available_at = models.DateTimeField(default=timezone.now)
    error = models.CharField(max_length=128, null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes: ClassVar[list] = [
            models.Index(fields=["status", "available_at"], name="agent_job_available")
        ]
        constraints: ClassVar[list] = [
            models.CheckConstraint(
                condition=models.Q(step_limit__gte=1, step_limit__lte=1000),
                name="agent_job_step_limit",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    status__in=[
                        "queued",
                        "running",
                        "waiting",
                        "paused",
                        "cancelled",
                        "completed",
                        "failed",
                        "interrupted",
                    ]
                ),
                name="agent_job_status",
            ),
        ]


class RunReadClock(models.Model):
    """Database-maintained content generation; reading never creates a row."""

    run = models.OneToOneField(
        "core.ValidationRun",
        primary_key=True,
        on_delete=models.CASCADE,
        related_name="read_clock",
    )
    version = models.PositiveBigIntegerField(default=1)


class OwnerAccessClock(models.Model):
    """Conservative owner-wide invalidation for current and historical sources."""

    owner = models.OneToOneField(
        "core.User",
        primary_key=True,
        on_delete=models.CASCADE,
        related_name="access_clock",
    )
    version = models.PositiveBigIntegerField(default=1)


class WorkerHeartbeat(models.Model):
    """Process liveness only; never carries a claim token or business content."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    state = models.CharField(max_length=16, default="idle")
    last_seen = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes: ClassVar[list] = [
            models.Index(fields=["expires_at"], name="agent_heartbeat_expiry")
        ]
