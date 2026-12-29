"""Exact-span attrition in the frozen pilot, separate from delivered recall."""

from collections import Counter, defaultdict

from need2code.sources.language import annotate

from . import analysis, reading_priority
from .focused_reading import FocusedReading


def _windows(question, documents):
    # One fixed question, no generated plan or prior feedback. Ranking receives
    # no labels, evidence mappings or results of other runs.
    plan = {
        "objective": question.objective,
        "sourceIds": question.source_ids,
        "markets": [{"language": question.language, "priority": 1}],
        "hypotheses": [
            {
                "id": "test",
                "question": question.objective,
                "importance": "core",
                "requiresDirectFeedback": False,
            }
        ],
    }
    materials = [
        dict(
            annotate(e.raw),
            id=e.id,
            hypothesisIds=["test"],
            independentKey=e.raw.get("author") or e.raw["url"],
        )
        for document in documents
        for e in document.evidence
        if e.role == "original"
    ]
    units = list(analysis.all_works(plan, materials))
    features = reading_priority.features(plan, materials, units)
    focus = FocusedReading(
        plan,
        materials,
        units,
        features,
        contextual=True,
        task_context=True,
        chain_context=True,
        operation_context=True,
        passage_context=True,
        distinct_background=True,
    )
    allowed = focus.eligible(features, defaultdict(int), set(), set())
    rows = focus.prioritize(
        reading_priority.rank(plan, materials, units, features=allowed)
    )
    by_key = {u["key"]: u for u in units}
    ranked = [by_key[r["key"]] for r in rows]

    def spans(group):
        return [
            (u["evidenceId"], "".join(p["quote"] for p in u["passages"])) for u in group
        ]

    return {
        "originals": [(m["id"], m["text"]) for m in materials],
        "eligible": spans(units),
        "lexical": spans(by_key[f.key] for f in features),
        "ranked": spans(ranked),
        "first_four": spans(ranked[:4]),
    }


def _score(facts, stages):
    """Count a fact once, and a window once even if it covers multiple facts."""
    prior = {fact.id for fact in facts}
    opposed = {fact.id for fact in facts if fact.role == "oppose"}
    counts = {}
    lost = {}
    for stage, spans in stages.items():
        hits: set[str] = set()
        useful = 0
        for eid, text in spans:
            matched = {
                f.id
                for f in facts
                if (quote := f.support_quotes.get(eid)) and quote in text
            }
            hits.update(matched)
            useful += bool(matched)
        if not hits <= prior:
            raise ValueError("Evidence appeared outside the earlier reading pool")
        counts[stage] = {
            "items": len(spans),
            "with_critical": useful,
            "critical": len(hits),
            "counter": len(hits & opposed),
        }
        lost[stage] = sorted(prior - hits)
        prior = hits
    return {"counts": counts, "lost_critical": lost, "counter_ids": sorted(opposed)}


def evaluate(cases, pages):
    result: dict = {
        "method": "Static one-question ranking on frozen originals. First four available windows, no adaptive scheduling, review or verdict. An exact labelled span is only an opportunity to read.",
    }
    for key, limit in (("top_two", 2), ("top_three", 3), ("entire_pool", None)):
        totals: dict[str, Counter[str]] = defaultdict(Counter)
        details = {}
        for case in cases:
            docs = pages[case.id][:limit] if limit else case.documents
            stages = _windows(case.question, docs)
            facts = [f for f in case.labels.facts if f.critical]
            row = _score(facts, stages)
            details[case.id] = row
            for stage, values in row["counts"].items():
                totals[stage].update(values)
        result[key] = {"cases": details, "totals": dict(totals)}
    return result
