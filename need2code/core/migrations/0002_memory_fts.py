from typing import ClassVar

from django.db import migrations


class Migration(migrations.Migration):
    dependencies: ClassVar[list] = [("core", "0001_initial")]
    operations: ClassVar[list] = [
        migrations.RunSQL(
            'CREATE VIRTUAL TABLE "ResearchMemoryFts" USING fts5(versionId UNINDEXED, tokens, tokenize="unicode61")',
            'DROP TABLE "ResearchMemoryFts"',
        )
    ]
