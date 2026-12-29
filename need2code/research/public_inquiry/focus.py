"""Retain one literal interval unless a tighter comparison is available.

Use the original approved tests to identify the subject, independent of the
particular query that happened to find this URL. Only a fresh reviewed target
may add a local discriminator. A new region must improve both kinds of
proximity and retain every existing subject anchor. These are navigation
signals. No claim is made until the exact quote and attribution pass review.
"""

import re

from .isolation import LINK


def terms(value):
    return {
        w for w in re.findall(r"\w+", value.casefold()) if len(w) > 2 or w.isdigit()
    }


def select(text, topic, task, size, *, plan, target, baseline):
    if len(text) <= size:
        return baseline
    anchors = terms(topic["claim"]) & terms(" ".join(t.query for t in plan.tests))
    condition = terms(task.separates)
    if target:
        condition |= terms(
            target["missing"] + " " + " ".join(target.get("unresolvedParts", []))
        )
    if not anchors or not condition:
        return baseline

    # The contract allows 550 characters per exact quote. Compare local
    # spans at a half-length stride. Conditions need not occur in the same
    # sentence as the subjects, but must fit in the same reading window.
    def score(value):
        pieces = [terms(value[i : i + 550]) for i in range(0, len(value), 275)]
        return (
            set.union(*pieces) & anchors,
            max(len(x & anchors) for x in pieces),
            max(len(x & condition) for x in pieces),
        )

    masked = LINK.sub(
        lambda m: m[0][: m.end(1) - m.start()] + " " * (m.end() - m.end(1)), text
    )
    core, e0, c0 = score(masked[baseline[0] : baseline[0] + size])
    if e0 == len(anchors) or c0 == len(condition):
        return baseline
    best = None
    for i in range(0, len(text), 275):
        seen = terms(masked[i : i + 550])
        e = len(seen & anchors)
        # A distant, unrelated paragraph cannot supply the entire condition.
        if e <= e0 or len(seen & condition) < max(1, c0):
            continue
        start = min(max(0, i + 275 - size // 2), len(text) - size)
        sample = text[start : start + size]
        covered, _, c = score(masked[start : start + size])
        if c > c0 and core <= covered and (best is None or (e, c) > best[0]):
            best = ((e, c), (start, sample))
    return best[1] if best else baseline
