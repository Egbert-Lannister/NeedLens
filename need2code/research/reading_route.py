"""Apply a sealed test at the next real slot for its own question.

This runs after all ordinary exclusions and the existing scope allocation.
The proposal cannot create a read, undo a review, or alter a stopping rule.
"""

from need2code.compat import utf16_length

from .persistence import ResearchError

GUIDED = ("substituted", "already_selected", "focus_only")


def register(routes, step, last, rounds):
    test = step["readTest"]
    if not (
        len(last) == 1
        and rounds
        and isinstance(test, dict)
        and set(test) == {"trigger", "binding", "reviewHash", "over", "pick"}
        and test["binding"] == rounds[-1]["bindingHash"]
        and all(isinstance(test[k], str) and test[k] for k in ("trigger", "reviewHash"))
        and isinstance(test["over"], list)
        and (
            test["pick"] is None
            and not test["over"]
            or isinstance(test["pick"], str)
            and bool(test["pick"])
            and 0 < len(test["over"]) <= 5
        )
        and all(isinstance(key, str) and key != test["pick"] for key in test["over"])
        and step["outcomes"][0]["claimHash"]
    ):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    routes[last[0]["scope"]] = test


def verify_trigger(batch, step, source):
    trigger = step["readTest"]["trigger"]
    fresh = {
        c["id"]
        for c in source["claims"]
        if c["data"]["analysisWorkKey"] in batch["keys"]
    }
    if not any(
        o["claimId"] in fresh and o["ref"] == trigger for o in source["observations"]
    ):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")


def _load(unit):
    quotes = [p["quote"] for p in unit["passages"]]
    return (
        len(quotes),
        sum(map(utf16_length, quotes)),
        sum(len(t.encode()) for t in quotes),
    )


def _protected(row):
    return any(row[k] for k in ("needed", "direct", "counter", "project"))


def _choose(current, candidates, by_key, focus, seen, test):
    if test["pick"] is None:
        return current, "focus_only"
    if current["evidenceId"] == test["pick"]:
        return current, "already_selected"
    if current["evidenceId"] not in test["over"]:
        return current, "unpriced_default"
    fit = focus.fit[current["key"]]
    if (
        _protected(current)
        or fit.kind not in ("context", "procedure")
        or fit.challenge
        or fit.detail
        or fit.practices
        or fit.process
        or focus.record_priority.get(current["key"])
    ):
        return current, "protected"
    cap = _load(by_key[current["key"]])
    for other in candidates:
        if other["scope"] != current["scope"] or other["evidenceId"] != test["pick"]:
            continue
        if (
            _protected(other)
            # A documentation site can be tagged as procedural even if
            # it contains no identified steps. Keep the same evidence type.
            or fit.kind == "procedure"
            and focus.fit[other["key"]].kind != "procedure"
            or other["independentKey"] in seen
            or other["independentKey"] == current["independentKey"]
        ):
            return current, "protected_or_repeated"
        if all(
            n <= limit
            for n, limit in zip(_load(by_key[other["key"]]), cap, strict=True)
        ):
            return other, "substituted"
        # Never skip the best window of the selected document to fit a cheaper fragment.
        return current, "load"
    return current, "ineligible"


def apply(routes, selected, candidates, by_key, focus, seen):
    entries = []
    for index, current in enumerate(selected):
        scope = current["scope"]
        test = routes.pop(scope, None)
        if not test:
            continue
        replacement, status = _choose(
            current, candidates, by_key, focus, seen[scope], test
        )
        selected[index] = replacement
        entries.append(
            {
                "reviewHash": test["reviewHash"],
                "before": current["key"],
                "after": replacement["key"],
                "status": status,
            }
        )
    return entries
