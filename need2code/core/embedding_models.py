"""Independent embedding settings and owner-scoped, rebuildable search data."""

import uuid
from typing import ClassVar

from django.db import models
from django.utils import timezone


class EmbeddingSettings(models.Model):
    user = models.OneToOneField("core.User", on_delete=models.CASCADE, primary_key=True)
    base_url = models.TextField(null=True, blank=True)
    model = models.TextField(null=True, blank=True)
    api_key = models.TextField(null=True, blank=True)
    version = models.TextField(blank=True, default="")
    query_prefix = models.TextField(blank=True, default="")
    document_prefix = models.TextField(blank=True, default="")
    batch_size = models.IntegerField(default=32)
    updated_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "EmbeddingSettings"


class ResearchEmbeddingChunk(models.Model):
    id = models.TextField(primary_key=True)
    owner = models.ForeignKey("core.User", on_delete=models.CASCADE)
    run = models.ForeignKey("core.ValidationRun", on_delete=models.CASCADE)
    revision = models.IntegerField()
    namespace = models.TextField()
    evidence_id = models.TextField()
    material_hash = models.TextField()
    start = models.IntegerField()
    end = models.IntegerField()
    text = models.TextField()
    text_hash = models.TextField()
    dimensions = models.IntegerField(default=0)
    vector = models.BinaryField(null=True)
    batch_id = models.TextField(null=True)
    updated_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ResearchEmbeddingChunk"
        indexes: ClassVar[list] = [
            models.Index(fields=["run", "revision", "namespace"])
        ]


class ResearchEmbeddingBatch(models.Model):
    id = models.TextField(primary_key=True, default=uuid.uuid4)
    owner = models.ForeignKey("core.User", on_delete=models.CASCADE)
    run = models.ForeignKey("core.ValidationRun", on_delete=models.CASCADE)
    revision = models.IntegerField()
    work_hash = models.TextField()
    logical_task_key = models.TextField()
    ordinal = models.IntegerField()
    purpose = models.TextField()
    request = models.TextField()
    target = models.TextField()
    bindings = models.TextField()
    record_hash = models.TextField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ResearchEmbeddingBatch"
        indexes: ClassVar[list] = [
            models.Index(fields=["run", "revision", "work_hash"])
        ]
