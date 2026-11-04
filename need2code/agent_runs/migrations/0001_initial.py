import uuid
from typing import ClassVar

import django.core.validators
import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    dependencies: ClassVar[list] = [("core", "0004_extracted_provenance")]
    operations: ClassVar[list] = [
        migrations.CreateModel(
            name="AgentRunJob",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("status", models.CharField(default="queued", max_length=16)),
                ("claim_token", models.CharField(blank=True, max_length=64, null=True)),
                ("claim_until", models.DateTimeField(blank=True, null=True)),
                ("revision", models.PositiveIntegerField()),
                ("steps", models.PositiveIntegerField(default=0)),
                (
                    "step_limit",
                    models.PositiveIntegerField(
                        default=100,
                        validators=[
                            django.core.validators.MinValueValidator(1),
                            django.core.validators.MaxValueValidator(1000),
                        ],
                    ),
                ),
                (
                    "available_at",
                    models.DateTimeField(default=django.utils.timezone.now),
                ),
                ("error", models.CharField(blank=True, max_length=128, null=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("updated_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "run",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="agent_job",
                        to="core.validationrun",
                    ),
                ),
            ],
            options={
                "indexes": [
                    models.Index(
                        fields=["status", "available_at"], name="agent_job_available"
                    )
                ],
                "constraints": [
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
                ],
            },
        ),
    ]
