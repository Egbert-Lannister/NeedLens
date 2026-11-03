import os
from pathlib import Path

os.environ["NEED2CODE_SECRET_KEY"] = "synthetic-suite-key-never-use-for-runtime"
os.environ["NEED2CODE_DATABASE"] = ":memory:"
os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
import django

django.setup()
import pytest
from django.core.management import call_command


@pytest.fixture(scope="session", autouse=True)
def isolated_database(request):
    expected = os.environ.get("NEED2CODE_EXPECT_PACKAGE_ROOT")
    if expected:
        import need2code

        assert (
            Path(need2code.__file__).resolve().is_relative_to(Path(expected).resolve())
        ), (
            "Wheel acceptance imported the source checkout instead of the installed distribution"
        )
    if request.config.pluginmanager.hasplugin("django"):
        blocker = request.getfixturevalue("django_db_blocker")
        with blocker.unblock():
            call_command("migrate", verbosity=0)
            yield
    else:
        call_command("migrate", verbosity=0)
        yield
