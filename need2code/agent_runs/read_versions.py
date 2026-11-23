"""Cheap read generations, never authorization or a GET-side write."""

from django.db import connection


def versions(owner_id: str, run_id: str) -> tuple[int, int]:
    """Call after owner/run authorization; each lookup uses a primary-key index."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT COALESCE((SELECT version FROM agent_runs_runreadclock "
            "WHERE run_id = %s), 0), "
            "COALESCE((SELECT version FROM agent_runs_owneraccessclock "
            "WHERE owner_id = %s), 0)",
            [run_id, owner_id],
        )
        content, access = cursor.fetchone()
    return int(content), int(access)
