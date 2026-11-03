from typing import ClassVar

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies: ClassVar[list] = [("core", "0002_memory_fts")]
    operations: ClassVar[list] = [
        migrations.AlterField(
            model_name="researchusage",
            name=name,
            field=models.IntegerField(null=True, blank=True),
        )
        for name in ("inputTokens", "outputTokens", "totalTokens")
    ]
