"""Use only earlier receipts on this branch to stop spending on unavailable pages."""

from dataclasses import dataclass, field
from urllib.parse import urlsplit

from need2code.sources.transport import SourceError, parse_public_url


def address(url):
    """Ignore a fragment, which never identifies a different HTTP request."""
    try:
        return str(parse_public_url(url).copy_with(fragment=None))
    except SourceError:
        return None


@dataclass
class Access:
    restricted: set[str] = field(default_factory=set)
    unusable: set[str] = field(default_factory=set)
    bodies: set[str] = field(default_factory=set)
    seen: set[str] = field(default_factory=set)

    def reason(self, url):
        from .runtime import blocked

        if blocked(url, self.restricted):
            return "restricted_origin"
        if self.unusable and address(url) in self.unusable:
            return "failed_address"
        return None

    def record(self, url, result):
        # Same host policy as an approved product inquiry. A transient transport
        # error alone is neither an access refusal nor a permanent veto.
        from ..replacement_reads import RESTRICTED

        status = result.get("status")
        local_cap = (
            status == "blocked"
            and result.get("error") == "SourceError"
            and result.get("localPageSizeLimit") is True
        )
        if status in RESTRICTED and not local_cap:
            host = (urlsplit(url).hostname or "").casefold().rstrip(".")
            if host:
                self.restricted.add(host)
            if destination := result.get("deniedHost"):
                self.restricted.add(destination)
        elif local_cap or status in ("quarantined", 400):
            if exact := address(url):
                self.unusable.add(exact)


def previous(rows):
    policy = Access()
    for row in rows:
        if row["kind"] == "page":
            policy.record(row["request"]["url"], row["result"])
            for item in row["result"].get("pages", []):
                policy.seen.update((row["request"]["url"], item["url"]))
        if row["kind"] == "window":
            policy.bodies.add(row["request"]["body"])
    return policy
