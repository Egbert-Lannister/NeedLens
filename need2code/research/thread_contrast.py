"""Recover a short firsthand reply hidden by topical filtering.

A common parent only locates the discussion. Read the reply on its own, with
its own author and citation offsets. Never infer the product, stance, price
or actual transaction from the parent, siblings or matching rules.
"""

import re
from collections import defaultdict

from need2code.compat import utf16_length

from .identity import stringify
from .reading_priority import _normalize, _terms, passage_digest

_QUESTION = re.compile(
    r"\b(pay|paying|pricing|prices?|subscriptions?|willingness to pay)\b"
)
_CUSTOMER = re.compile(
    r"\b(?:i|we)(?:'m| am| are|'re) (?:a |an )?(?:paying|paid) (?:[\w-]+ ){0,2}(?:customers?|users?|subscribers?)\b"
    r"|\b(?:i|we) (?:currently )?pay (?:[$€£]\d|\d+ (?:dollars|euros))"
)
_EXIT = re.compile(
    r"\b(?:i|we) (?:switched|moved|migrated|went) to (?:the |a )?free\b"
    r"|\bfree (?:tier|plan|version)\b.{0,70}\b(?:i|we) (?:switched|moved|migrated)(?! from)\b"
    r"|\b(?:i|we) (?:won't|wouldn't|refuse to|cannot afford to) pay\b"
)
_PROTECT = re.compile(
    r"[$£€]|\b(?:pay\w*|paid|free|costs?|pric\w*|revenue|churn|sold|cancel\w*|subscri\w*|"
    r"switch\w*|bought|customer\w*|never|instead|without|failed|not|(?:i|we) (?:use|used|tried|built))\b"
)


def _signal(text):
    text = _normalize(text).replace("’", "'")
    # Do not count quotations as the replier's own payment or cancellation.
    if re.search(r"""(?m)^\s*>|["“”‘?]|(?<!\w)'""", text):
        return None
    # A conditional in another sentence doesn't qualify the whole account.
    # Keep a barrier at discarded sentences so nearby claims cannot fuse.
    text = " ".join(text.split())
    text = ". ".join(
        "\n" if re.search(r"\b(?:if|suppose|assuming|imagine)\b", part) else part
        for part in re.split(r"[.!]\s+", text)
    )
    payer, exit_ = bool(_CUSTOMER.search(text)), bool(_EXIT.search(text))
    if payer == exit_:
        return None
    return "payer" if payer else "exit"


def _fits(old, new, docs, profile, plan):
    from .analysis import _reading_goal, citable_passages
    from .delivery_policy import GAP_VERSIONS

    if profile in GAP_VERSIONS and _reading_goal(
        plan, old, docs[old["evidenceId"]]
    ) != _reading_goal(plan, new, docs[new["evidenceId"]]):
        return False

    def sizes(unit):
        item = docs[unit["evidenceId"]]
        passages = citable_passages(unit, profile)
        # Both openings are entirely in a single registered excerpt. No
        # extra references or later-window provenance can enter this read.
        if len(passages) != 1 or passages[0]["quote"] != item["text"]:
            return None
        source = {
            k: item.get(k)
            for k in ("title", "url", "sourceId", "kind", "completeness", "metadata")
        }
        view = stringify([source, passages[0]["quote"]])
        return (
            len(view.encode()),
            utf16_length(view),
            len(item["text"].encode()),
            utf16_length(item["text"]),
            len(stringify(item).encode()),
            len(stringify(unit).encode()),
        )

    before, after = sizes(old), sizes(new)
    return before and after and all(y <= x for x, y in zip(before, after, strict=True))


class ReplyPairs:
    """One substitution per opted-in scope, only in an existing reading slot."""

    def __init__(self, plan, materials, units, profile):
        self.plan = plan
        self.docs = {d["id"]: d for d in materials}
        self.units = {u["key"]: u for u in units}
        self.profile = profile
        self.groups = defaultdict(list)
        self.used: set[str] = set()
        self.retired: set[str] = set()
        for u in units:
            h = u["hypothesis"]
            if (
                h.get("readingStrategy") != "thread-contrast-v1"
                or u["market"]["language"] != "en"
                or not _QUESTION.search(_normalize(h["question"]))
            ):
                continue
            doc = self.docs[u["evidenceId"]]
            if (
                doc["sourceId"] != "hackernews"
                or doc["kind"] != "discussion"
                or not all(
                    doc.get(k)
                    for k in (
                        "parentId",
                        "externalId",
                        "author",
                        "independentKey",
                        "canonicalUrl",
                    )
                )
                or doc.get("method")
                in {"existing_page_import", "existing_project_import"}
                or (doc.get("metadata") or {}).get("memory")
                or len(u["passages"]) != 1
                or u["passages"][0]["quote"] != doc["text"]
            ):
                continue
            self.groups[self._group(u)].append(u)

    def _group(self, unit):
        doc = self.docs[unit["evidenceId"]]
        return (
            unit["hypothesis"]["id"],
            stringify(unit["market"]),
            doc["sourceId"],
            doc.get("canonicalUrl"),
            doc.get("parentId"),
        )

    def pick(self, row, selected, skipped):
        if row["scope"] in self.used or any(
            row[k] for k in ("needed", "project", "direct", "counter")
        ):
            return None
        old = self.units[row["key"]]
        group = self.groups.get(self._group(old), ())
        if len(group) < 3 or old not in group:
            return None
        doc = self.docs[old["evidenceId"]]
        text = _normalize(doc["text"])
        # A topical, non-personal discussion slot is the only expendable
        # position. Never displace a known account, price or possible counter.
        if (
            _PROTECT.search(text)
            or len(_terms(text) & _terms(_normalize(old["hypothesis"]["question"]))) < 2
        ):
            return None
        taken = [self.docs[self.units[k]["evidenceId"]] for k in selected]
        digests = {passage_digest(self.units[k]) for k in selected}
        recorded = {d["independentKey"] for d in taken}
        by_kind = defaultdict(list)
        for unit in group:
            item = self.docs[unit["evidenceId"]]
            if (
                skipped.get(unit["key"]) not in (None, "no_local_match")
                or item["author"] == doc["author"]
                or item["externalId"] == doc["externalId"]
            ):
                continue
            kind = _signal(item["text"])
            if kind:
                by_kind[kind].append(unit)
        for kind, other in (("payer", "exit"), ("exit", "payer")):
            if any(u["key"] in selected for u in by_kind[kind]):
                continue
            for u in by_kind[kind]:
                d = self.docs[u["evidenceId"]]
                # Multiple people in one HN thread remain one independent
                # source. Never upgrade independence by counting authors.
                if (
                    d["independentKey"] != doc["independentKey"]
                    and d["independentKey"] in recorded
                    or passage_digest(u) in digests
                    or any(d["author"] == x.get("author") for x in taken)
                ):
                    continue
                if not any(
                    all(
                        self.docs[v["evidenceId"]][k] != d[k]
                        for k in ("author", "externalId")
                    )
                    for v in by_kind[other]
                ) or not _fits(old, u, self.docs, self.profile, self.plan):
                    continue
                self.used.add(row["scope"])
                self.retired.add(row["key"])
                return u
        return None
