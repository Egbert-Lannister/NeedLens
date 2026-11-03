from typing import ClassVar

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies: ClassVar[list] = [("core", "0003_nullable_usage")]
    operations: ClassVar[list] = [
        migrations.AddField(
            model_name="extractedcontent",
            name="metadata",
            field=models.TextField(null=True, blank=True),
        ),
    ]
