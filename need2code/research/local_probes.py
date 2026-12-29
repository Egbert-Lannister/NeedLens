"""Closed-corpus follow-up on the overlap of two completed reviews.

Search tokens stay inside the host. No title, model prediction, search snippet
or rejected quotation can contribute a token. A match only schedules a read.
"""

from .identity import stringify, text_hash
from .reading_priority import _normalize, _terms


def words(text):
    return _terms(_normalize(text))


def compile_queries(plan, claim, observations):
    """One bounded, auditable query per reviewed citation, replayable by ref."""
    if not observations:
        return []
    known = words(stringify(plan))
    queries = []
    for obs in observations:
        if obs["claimId"] != claim["id"]:
            continue
        ref = obs["ref"]
        index = int(ref.rsplit(":", 1)[1])
        spans = claim["data"]["quoteFidelity"]["citations"][index].get("quoteSpans", [])
        # No string leaves this process. Treat even URLs and commands as
        # inert data. The public vocabulary uses a separate disclosure check.
        statement = words(obs["statement"]) - known
        overlap = [statement & words(s["text"]) for s in spans]
        novel: set[str] = max(overlap, key=len, default=set())
        if novel:
            # Commit to the terms without copying private words to the manifest.
            # These digests, like the claim hash, stay inside the original scope.
            queries.append(
                {
                    "ref": ref,
                    "keys": [
                        text_hash(ref + " " + term) for term in sorted(novel)[:16]
                    ],
                }
            )
    return queries


def valid(queries):
    return (
        isinstance(queries, list)
        and bool(queries)
        and all(
            isinstance(q, dict)
            and set(q) == {"ref", "keys"}
            and isinstance(q["ref"], str)
            and isinstance(q["keys"], list)
            and 0 < len(q["keys"]) <= 16
            and all(isinstance(k, str) and len(k) == 64 for k in q["keys"])
            for q in queries
        )
    )


def match(unit, queries):
    """Do not join an anchor in one passage to a concept in another."""
    if not queries:
        return 0
    anchors = words(unit["hypothesis"]["question"])
    best = 0
    for passage in unit["passages"]:
        terms = words(passage["quote"])
        if not terms & anchors:
            continue
        for query in queries:
            keys = set(query["keys"])
            hits = sum(
                text_hash(query["ref"] + " " + t) in keys for t in terms - anchors
            )
            # One Han bigram alone is very ambiguous in a longer concept.
            if hits >= min(2, len(keys)):
                best = max(best, hits)
    return best
