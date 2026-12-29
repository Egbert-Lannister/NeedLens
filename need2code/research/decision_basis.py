"""Conservative explanations from reviewed, scope-local witnesses.

A reason can qualify a decision. It cannot change an evidence role, mark a gap
answered, import a secondary finding, or authorize a new action.
"""

import re
from typing import NamedTuple

from need2code.compat import utf16_length


def _requires_direction(reading):
    from .delivery_policy import PROCESS_VERSIONS

    return reading is not None and reading.get("profile") in PROCESS_VERSIONS


def opportunity(hypothesis, proposed, selected, *, reading=None):
    if not hypothesis.get("evidenceProfile") and not _requires_direction(reading):
        return proposed
    directions = {x["role"] for x in selected} & {"support", "oppose"}
    if not directions or (proposed == "mixed" and len(directions) != 2):
        return "unknown"
    return proposed


def aggregate(scopes, original, *, reading=None):
    # An unresolved question plus a positive answer to a different question
    # does not demonstrate contradictory evidence.
    if original != "mixed":
        return original
    core = [s for s in scopes if s["hypothesis"]["importance"] == "core"]
    if not _requires_direction(reading) and not any(
        s["hypothesis"].get("evidenceProfile") for s in core
    ):
        return original
    if any(
        s["opportunity"] == "mixed"
        and {"support", "oppose"} <= {o["role"] for o in s["observations"]}
        for s in core
    ):
        return original
    if any(s["opportunity"] == "unknown" for s in core):
        return "unknown"
    return original


class Basis(NamedTuple):
    kind: str
    ref: str
    evidence_id: str
    reason: str


_LIMITS = {
    "opposition": (
        "A reviewed counterexample challenges the core claim.",
        "已复核的反例质疑核心假设。",
    ),
    "illustration": (
        "An illustrative example cannot establish an actual effect.",
        "虚构示例不能证明实际效果。",
    ),
    "metric": (
        "Loss totals alone cannot establish a change in the event rate.",
        "损失数值本身不能证明目标事件发生率改变。",
    ),
    "counter_use": (
        "Infrequent use can still offer benefits. Frequency alone cannot establish pain.",
        "低频使用仍可能有益，频率本身不能证明痛点。",
    ),
    "simulation": (
        "A simulated case cannot establish a real outcome.",
        "合成样本不能证明真实结果。",
    ),
    "practice": (
        "A procedure alone cannot establish its comparative effect.",
        "操作建议本身不能证明相对效果。",
    ),
    "challenge_limit": (
        "The reviewed challenge provides context only. The claim remains open.",
        "反证核查材料只提供背景，仍无法判定核心假设。",
    ),
}


_ILLUSTRATION = re.compile(
    r"虚构(?:的|教学)?(?:算例|示例|案例)|\b(?:fictional|hypothetical) example\b",
    re.IGNORECASE,
)
_DISCLAIMER = re.compile(
    r"不代表实际|并非实测|not (?:actual|real|observed)", re.IGNORECASE
)
_RATE = re.compile(r"率|比例|\b(?:rate|proportion|percentage)s?\b", re.IGNORECASE)
_LOSS = re.compile(
    r"(?:月均|年均|累计|总)(?:的)?损失(?:从|为|降|达)|\b(?:annual|monthly|total) losses\b",
    re.IGNORECASE,
)
_SIMULATION = re.compile(
    r"合成(?:样本|示例|数据)|\b(?:synthetic|simulated) (?:data|sample|case)",
    re.IGNORECASE,
)


_RARE = re.compile(r"很少|低频|(?:\brarely\b|\binfrequent\w*\b)", re.IGNORECASE)
_BENEFIT = re.compile(r"仍有好处|仍有收益|\b(?:a benefit|find useful)\b", re.IGNORECASE)


def _limit(hypothesis, item, challenge, source_label, assessment):
    if item["role"] == "oppose":
        return "opposition"
    if item["role"] != "context":
        return None
    # Never render free-form reviewer prose. Restrict methodological warnings
    # to a matching qualification in the reviewed statement and original.
    text, quote = item["statement"], item["citation"]["quote"]
    if (
        challenge
        and hypothesis["evidenceProfile"] == "experience-v1"
        and all(_RARE.search(s) for s in (text, quote, assessment))
        and all(_BENEFIT.search(s) for s in (quote, assessment))
    ):
        return "counter_use"
    if hypothesis["evidenceProfile"] == "effect-v1":
        if (
            _ILLUSTRATION.search(quote)
            and _ILLUSTRATION.search(text)
            and _DISCLAIMER.search(text)
            and _DISCLAIMER.search(quote)
        ):
            return "illustration"
        if (
            _RATE.search(hypothesis["question"])
            and _LOSS.search(text)
            and _LOSS.search(quote)
            and not _RATE.search(text)
        ):
            return "metric"
        if (
            re.search(r"建议|\brecommends?\b", text, re.IGNORECASE)
            and item.get("audienceFit") == "match"
        ):
            return "practice"
    if _SIMULATION.search(source_label) and re.search(
        r"合成|synthetic|simulated", text, re.IGNORECASE
    ):
        return "simulation"
    return "challenge_limit" if challenge else None


def select(scope, entry, by_gap, zh, sources):
    """Rank only witnessed observations already used in this exact decision."""
    h = scope["hypothesis"]
    if (
        not scope["reviewAccepted"]
        or h["importance"] != "core"
        or not h.get("evidenceProfile")
        or scope["sufficiency"] != "insufficient"
    ):
        return None
    available = {o["ref"]: o for o in scope["observations"]}
    options: dict[str, Basis] = {}
    for judgment, review in zip(
        scope["judgments"], entry["review"]["judgments"], strict=True
    ):
        if judgment["gapId"] != review["gapId"] or review["verdict"] != "passed":
            continue
        assigned = set(judgment["observationRefs"])
        challenge = (
            by_gap[judgment["gapId"]] in ("counterevidence", "challenge_test")
            and judgment["status"] != "answered"
            and all(available[ref]["role"] == "context" for ref in assigned)
        )
        for witness in review["witnesses"]:
            ref = witness["ref"]
            item = available.get(ref)
            if (
                not item
                or ref not in assigned
                or witness["text"] != item["citation"]["quote"]
            ):
                continue
            doc = sources.get(item["citation"]["evidenceId"])
            if not doc:
                continue
            label = (doc.get("metadata") or {}).get("sourceName")
            kind = _limit(
                h,
                item,
                challenge,
                label if isinstance(label, str) else "",
                review["reason"],
            )
            if kind:
                options.setdefault(
                    kind,
                    Basis(kind, ref, item["citation"]["evidenceId"], _LIMITS[kind][zh]),
                )
    return next((options[k] for k in _LIMITS if k in options), None)


def explain(result, zh, prior):
    """Keep the previous size envelope and the complete citation list."""
    by_gap = {g["id"]: g["kind"] for g in result["gaps"]}
    sources = {m["id"]: m for m in result["inputSnapshot"]["evidence"]}
    candidates = []
    for scope, entry in zip(result["scopes"], result["reviews"]["scopes"], strict=True):
        basis = select(scope, entry, by_gap, zh, sources)
        if basis:
            candidates.append(basis)
    if not candidates:
        return prior
    chosen = min(candidates, key=lambda b: list(_LIMITS).index(b.kind))
    # Use a material reference already printed next to the original quote.
    note = chosen.reason + " [evidence:" + chosen.evidence_id + "]"
    options = {s["optionId"] for s in result["scopes"]}
    if (len(options) != 1 or None in options) and result["inputSnapshot"]["plan"].get(
        "decisionFrame"
    ):
        note = (
            "范围建议未获一致通过，暂缓。" if zh else "No agreed option. Defer. "
        ) + note
    if len(note.encode()) > len(prior.encode()) or utf16_length(note) > utf16_length(
        prior
    ):
        return prior
    return note
