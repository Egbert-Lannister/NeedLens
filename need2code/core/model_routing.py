"""Optional per-account model tiers for research steps.

Routing changes only which model name a newly prepared step uses on the
account's existing endpoint and credential. Frozen steps keep their saved model.
"""

from django.db import models
from django.utils import timezone


class ModelRoutingSettings(models.Model):
    user = models.OneToOneField("core.User", on_delete=models.CASCADE, primary_key=True)
    fast_model = models.TextField(null=True, blank=True)
    reasoning_model = models.TextField(null=True, blank=True)
    reasoning_effort = models.TextField(null=True, blank=True)
    updated_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = "core"
        db_table = "ModelRoutingSettings"
