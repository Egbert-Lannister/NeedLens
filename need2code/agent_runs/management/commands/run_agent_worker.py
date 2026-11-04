from django.core.management.base import BaseCommand, CommandError

from need2code.agent_runs import worker


class Command(BaseCommand):
    help = (
        "Advance explicitly queued Agent runs; requires a separately started process."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--once", action="store_true", help="Claim at most one step and exit."
        )
        parser.add_argument("--poll-interval", type=float, default=1.0)

    def handle(self, *args, **options):
        try:
            if options["once"]:
                worker.run_once()
            else:
                worker.run_forever(poll_interval=options["poll_interval"])
        except ValueError as error:
            raise CommandError(str(error)) from None
        except KeyboardInterrupt:
            self.stdout.write("Agent worker stopped.")
