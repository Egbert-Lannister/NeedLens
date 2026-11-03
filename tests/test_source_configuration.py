import pytest

from need2code.research.persistence import ResearchError
from need2code.sources import configuration
from need2code.sources.transport import SourceError


def test_native_collectors_do_not_require_unrelated_encrypted_credentials(monkeypatch):
    def broken(*args):
        raise ResearchError("CREDENTIAL_KEY_MISMATCH")

    monkeypatch.setattr(configuration, "source_secret", broken)
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "invalid-provider")
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "firecrawl")
    for source in (
        "hackernews",
        "stackoverflow",
        "reddit",
        "youtube",
        "v2ex",
        "discourse",
        "appstore",
        "googleplay",
        "producthunt",
        "g2",
    ):
        client = configuration.collector("owner", source_id=source, kind="extract")
        assert client.tavily_key is None and client.firecrawl_key is None
    with pytest.raises(ResearchError, match="CREDENTIAL_KEY_MISMATCH"):
        configuration.collector("owner", source_id="github", kind="extract")
    with pytest.raises(SourceError, match="Unknown WEB_SEARCH_PROVIDER"):
        configuration.collector("owner", source_id="g2", kind="discover")
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "tavily")
    with pytest.raises(ResearchError, match="CREDENTIAL_KEY_MISMATCH"):
        configuration.collector("owner", source_id="web", kind="discover")
    with pytest.raises(ResearchError, match="CREDENTIAL_KEY_MISMATCH"):
        configuration.collector("owner", source_id="web", kind="extract")
