"""Problem-level coordination records; none of these records grants source access."""

import uuid
from typing import ClassVar

from django.db import models
from django.utils import timezone


def inquiry_id():
    return uuid.uuid4().hex


class ResearchInquiry(models.Model):
    id = models.TextField(primary_key=True, default=inquiry_id)
    runId = models.ForeignKey(
        "core.ValidationRun", on_delete=models.CASCADE, related_name="+"
    )
    revision = models.IntegerField()
    scopeKey = models.TextField()
    authorityHash = models.TextField()
    data = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ResearchInquiry"
        unique_together = (("runId", "revision", "scopeKey"),)


class ResearchMission(models.Model):
    id = models.TextField(primary_key=True, default=inquiry_id)
    inquiry = models.ForeignKey(
        ResearchInquiry, on_delete=models.CASCADE, related_name="+"
    )
    role = models.TextField()
    status = models.TextField(default="pending")
    version = models.IntegerField(default=1)
    segment = models.IntegerField(default=0)
    data = models.TextField(default="{}")
    createdAt = models.DateTimeField(default=timezone.now)
    updatedAt = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ResearchMission"
        indexes: ClassVar[list] = [
            models.Index(fields=["inquiry", "status"], name="inquiry_mission_status")
        ]


class ResearchDerivedTask(models.Model):
    id = models.TextField(primary_key=True, default=inquiry_id)
    task = models.OneToOneField(
        "core.ResearchTask", on_delete=models.CASCADE, related_name="+"
    )
    inquiry = models.ForeignKey(
        ResearchInquiry, on_delete=models.CASCADE, related_name="+"
    )
    authorityHash = models.TextField()
    specHash = models.TextField()
    kind = models.TextField(default="query")
    data = models.TextField()
    createdAt = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ResearchDerivedTask"
