"""Offline diagnostics on saved discovery windows and the model-reviewed pilot.

The two inputs answer different questions. Domain hits measure source location.
The frozen corpus ranks using full text. Its label-aware oracle measures only
the opportunity to retrieve original evidence under per-case load proxies.
Neither experiment scores a conclusion or measures end-to-end resource use.
"""

import hashlib
import json
from collections import Counter
from itertools import combinations
from pathlib import Path
from urllib.parse import urlsplit

from need2code.compat import utf16_length
from need2code.sources.language import annotate
from need2code.sources.search_priority import ranked_leads

from . import benchmark

DEFAULT_SUITE = benchmark.DEFAULT_SUITE.with_name("research-pilot-model-reviewed-v1")


def _domain_hits(rows):
    counts: Counter[str] = Counter()
    for row in rows:
        domains = row["owner"].lower().split("|")
        raw = row["raw"]
        if not all(domains) or len(raw) != 10 or len({r["url"] for r in raw}) != 10:
            raise ValueError("Incomplete saved search window")

        def matches(item, domains=domains):
            host = (urlsplit(item["url"]).hostname or "").rstrip(".")
            return any(host == d or host.endswith("." + d) for d in domains)

        counts["queries"] += 1
        counts["pool_hits"] += any(map(matches, raw))
        # Only the original query and candidates are visible to the ranker.
        ranked = ranked_leads({"query": row["q"]}, [dict(item) for item in raw])
        if sorted(r["url"] for r in ranked) != sorted(r["url"] for r in raw):
            raise ValueError("Ranker changed the saved candidate pool")
        for k in (1, 2):
            before = any(map(matches, raw[:k]))
            after = any(map(matches, ranked[:k]))
            counts[f"raw_at_{k}"] += before
            counts[f"ranked_at_{k}"] += after
            counts[f"lost_at_{k}"] += before and not after
    return dict(counts)


def _ranking(directory):
    groups = {}
    queries: set[str] = set()
    # The third archive has no owner labels.
    for group in ("independent", "heldout"):
        data = (Path(directory) / f"ranking-{group}.jsonl").read_bytes()
        rows = [json.loads(line) for line in data.splitlines()]
        if len(rows) != 8:
            raise ValueError("Expected eight queries per saved search archive")
        queries.update(row["q"] for row in rows)
        groups[group] = {
            "sha256": hashlib.sha256(data).hexdigest(),
            "hits": _domain_hits(rows),
        }
    if len(queries) != 16:
        raise ValueError("Duplicate saved query")
    return {
        "groups": groups,
        "hits": _totals(group["hits"] for group in groups.values()),
    }


def _totals(rows):
    totals: Counter[str] = Counter()
    for row in rows:
        totals.update(row)
    return dict(totals)


def _originals(document):
    verified = set()
    load: Counter[str] = Counter(
        originals=0, utf16=0, windows=0, window_utf16=0, body_bytes=0, raw_bytes=0
    )
    for item in document.evidence:
        if item.role != "original":
            continue
        # Every fetched original consumes space, even if it cannot be used.
        size = utf16_length(item.body)
        starts = range(0, size, 3800)  # analysis.all_works
        load.update(
            originals=1,
            utf16=size,
            windows=len(starts),
            window_utf16=sum(min(4000, size - start) for start in starts),
            body_bytes=len(item.body.encode()),
            raw_bytes=len(json.dumps(item.raw, ensure_ascii=False).encode()),
        )
        if annotate(item.raw)["metadata"]["languageVerified"]:
            verified.add(item.id)
    return load, verified


def _novel_terms(query, candidates, k):
    """Negative control using only discovery fields. Ties keep original order."""
    remaining = benchmark.tokens(query)
    terms = [
        benchmark.tokens(f"{row['title']} {row.get('snippet') or ''}")
        for row in candidates
    ]
    selected = [0]
    while len(selected) < k:
        remaining -= terms[selected[-1]]
        selected.append(
            max(
                (i for i in range(len(terms)) if i not in selected),
                key=lambda i: len(terms[i] & remaining),
            )
        )
    return selected


def _page(case):
    query = case.question.objective
    candidates = benchmark.FrozenCorpus(case).discover(
        "hackernews", {"query": query, "language": "en"}, None
    )["candidates"]
    by_url = {d.url: d for d in case.documents}
    return [by_url[row["url"]] for row in candidates]


def _case(case, documents, k):
    query = case.question.objective
    candidates = [doc.candidate for doc in documents]
    if len(documents) < k:
        raise ValueError("Frozen first page shorter than document budget")
    page = [_originals(doc) for doc in documents]
    facts = [fact for fact in case.labels.facts if fact.critical]
    counter = {fact.id for fact in facts if fact.role == "oppose"}

    def score(indices):
        load = _totals(page[i][0] for i in indices)
        available = {eid for i in indices for eid in page[i][1]}
        hits = {f.id for f in facts if available.intersection(f.evidence_ids)}
        return load, hits

    base_load, base_hits = score(range(k))

    def over(load):
        return [name for name in load if load[name] > base_load.get(name, 0)]

    def describe(load, hits):
        return {
            "load": load,
            "exceeded": over(load),
            "facts": len(hits),
            "counter": len(hits & counter),
            "lost_facts": len(base_hits - hits),
            "lost_counter": len((base_hits - hits) & counter),
        }

    def oracle(limit, *, bounded=True, preserve=False):
        options = (score(seq) for seq in combinations(range(min(limit, len(page))), k))
        return max(
            (
                describe(load, hits)
                for load, hits in options
                if (not preserve or base_hits <= hits)
                and (not bounded or not over(load))
            ),
            key=lambda r: (r["facts"], r["counter"], -r["load"].get("utf16", 0)),
        )

    return {
        "original_order": describe(base_load, base_hits),
        "novel_terms": describe(*score(_novel_terms(query, candidates, k))),
        "oracle_first_six": oracle(6),
        "oracle_page": oracle(len(page)),
        "oracle_page_preserving_facts": oracle(len(page), preserve=True),
        "oracle_count_only": oracle(len(page), bounded=False),
    }


def _frozen(cases, pages, k):
    per_case = {case.id: _case(case, pages[case.id], k) for case in cases}
    totals = {}
    for name in next(iter(per_case.values())):
        rows = [item[name] for item in per_case.values()]
        totals[name] = {
            **{
                key: sum(r[key] for r in rows)
                for key in ("facts", "counter", "lost_facts", "lost_counter")
            },
            "load": _totals(r["load"] for r in rows),
            "cases_over_load": sum(bool(r["exceeded"]) for r in rows),
        }
    return {"totals": totals, "cases": per_case}


def evaluate(ranking_directory=None, *, suite_directory=DEFAULT_SUITE):
    """Return JSON-ready diagnostics. Omitted archives yield null, never zeros."""
    cases = benchmark.load_suite(suite_directory)
    if len(cases) != 6 or any(
        case.question.split != "development"
        or case.question.source_ids != ["hackernews"]
        or case.question.language != "en"
        or not case.labels
        or case.labels.status != "draft_model"
        for case in cases
    ):
        raise ValueError("Expected the six English model-labelled development cases")
    critical = [f for case in cases for f in case.labels.facts if f.critical]
    from . import runtime_baseline

    runtime_baseline._setup()
    from . import window_baseline

    pages = {case.id: _page(case) for case in cases}
    return {
        "protocol": "offline-retrieval-baseline-v1",
        "owner_domain": _ranking(ranking_directory)
        if ranking_directory is not None
        else None,
        "frozen": {
            "suite_sha256": benchmark.digest([benchmark.case_hashes(c) for c in cases]),
            "label_basis": "draft_model_development",
            "metric": "original_evidence_opportunities",
            "critical": len(critical),
            "counter": sum(f.role == "oppose" for f in critical),
            "k2": _frozen(cases, pages, 2),
            "k3": _frozen(cases, pages, 3),
            "window_trace": window_baseline.evaluate(cases, pages),
        },
    }
