"""Local proof obligations for explicit conjunctions in opt-in public studies.

The plan can suggest clauses, never evidence or authority. Only agreement on
the same clause in a single exact witness survives. The final reviewer sees
the proposed conclusion, but must independently reconstruct its proof.
"""

from typing import Literal

from pydantic import Field

from . import allocation as a
from . import reasoning as r
from .isolation import disclosure

PLAN = """Only for an explicit conjunction, add "parts": 2-3 short statements
(each <=160 characters), each necessary and together exactly the claim. Keep
speaker, subject, dates, population, units and conditions. Never split a single
comparison, causation, alternative or conditional into weaker facts."""

REVIEW = """Also give partRoles, in parts order. Use support or oppose only if
the exact attributed quote directly establishes or contradicts that necessary
clause of the original question under matching conditions. Else use context,
including for a bad split, a mere mention or missing evidence. Keep role for
the whole question separate."""

PROOF = """Set joint true ONLY if parts are individually necessary and together
exactly the claim, with matching subject, date, population, units, attribution
and conditions. Independently give proof in parts order, one cited ref per
part. For supported require direct support in partRoles for ALL. For refuted
require direct opposition to ANY necessary part, using "" elsewhere. Never
use context, absence, repetition or inference to fill a part. Otherwise omit proof."""

JUDGE = (
    """Use only verified evidence. Cite all directional records even when abstaining, address
contrary evidence, attribution, alternative and limits. Ignore tentative
reasoning as evidence. No causal or scope extrapolation. Mixed requires
real conflicting evidence. Missing proof means insufficient.
Return {"verdict":"supported|refuted|mixed|insufficient","refs":[],
"explanation":"...","joint":false,"proof":[]}."""
    + "\n"
    + PROOF
)

CHECK = (
    """Independently audit the claim, proposed conclusion, omissions and
evidence. Recompute comparison direction, dates and negation.
Reject unsupported assertions, misattribution, false conflict or
unjustified refusal. No outside facts. Return
{"accept":true,"reason":"...","joint":false,"proof":[]}."""
    + "\n"
    + PROOF
)

Role = Literal["support", "oppose", "context"]


class Answer(r.Answer):
    joint: bool = False
    proof: list[str] = Field(default_factory=list, max_length=3)


class Audit(r.Audit):
    joint: bool = False
    proof: list[str] = Field(default_factory=list, max_length=3)


def split(raw):
    """An unusable optional split grants no new route to an assertion."""
    if not isinstance(raw, dict) or "parts" not in raw:
        return raw, []
    plan = dict(raw)
    parts = plan.pop("parts")
    if (
        not isinstance(parts, list)
        or not 2 <= len(parts) <= 3
        or not all(isinstance(p, str) and 4 <= len(p.strip()) <= 160 for p in parts)
        or len({" ".join(p.casefold().split()) for p in parts}) != len(parts)
        or disclosure(*parts)
    ):
        return plan, []
    return plan, [p.strip() for p in parts]


def consensus(parts, votes):
    """Keep disagreement on a clause unresolved, not a vote for either side."""
    neutral = ["context"] * len(parts)
    if len(votes) != 2 or any(
        not v
        or not v.accept
        or len(v.partRoles) != len(parts)
        or (v.role == "support" and "oppose" in v.partRoles)
        or (v.role == "oppose" and set(v.partRoles) == {"support"})
        for v in votes
    ):
        return neutral
    return [
        x if x == y else "context"
        for x, y in zip(votes[0].partRoles, votes[1].partRoles, strict=True)
    ]


def unresolved(parts, findings):
    """Only signed observations can close a local reading target."""
    return [
        part
        for i, part in enumerate(parts)
        if len({f["partRoles"][i] for f in findings} - {"context"}) != 1
    ]


def _proven(vote, parts, cited, records, role):
    """Return exactly the clauses certified by this reviewer for this verdict."""
    if not vote.joint or len(vote.proof) != len(parts):
        return set()
    proven = set()
    for i, ref in enumerate(vote.proof):
        if role == "oppose" and not ref:
            continue
        if ref not in cited or records[ref]["partRoles"][i] != role:
            return set()
        proven.add(i)
    return proven


def close(draft, audit, parts, findings):
    if not draft or not audit:
        return None
    records = {f["ref"]: f for f in findings}
    refs = set(draft.refs)
    if (
        not 2 <= len(parts) <= 3
        or len(records) != len(findings)
        or any(len(f.get("partRoles", [])) != len(parts) for f in findings)
        or not refs <= records.keys()
        or len(refs) != len(draft.refs)
    ):
        return None
    answer = draft.model_dump(exclude={"joint", "proof"})
    directional = {
        f["ref"]
        for f in findings
        if f["role"] != "context" or set(f["partRoles"]) - {"context"}
    }
    if draft.verdict == "insufficient":
        return answer if audit.accept and directional <= refs else None
    if draft.verdict == "mixed":
        # Disagreement on a fragment cannot substitute for reviewed conflict.
        if not directional <= refs:
            return None
        return r.close(r.Answer.model_validate(answer), audit, findings)
    role = "support" if draft.verdict == "supported" else "oppose"
    contrary = "oppose" if role == "support" else "support"
    proven = _proven(draft, parts, refs, records, role) & _proven(
        audit, parts, refs, records, role
    )
    if not audit.accept:
        reason = "Independent review rejected the proposed answer. " + audit.reason
    elif not directional <= refs:
        reason = "The proposal omitted relevant signed evidence."
    elif not proven:
        reason = "The reviewers did not establish the required clauses under matching conditions."
    elif any(
        f["role"] == contrary or any(f["partRoles"][i] == contrary for i in proven)
        for f in findings
    ):
        reason = "A reviewed record conflicts with the proposed conclusion."
    else:
        return answer
    return {
        "verdict": "insufficient",
        "refs": draft.refs,
        "explanation": reason,
    }


def resolve(rt, packet):
    """Use only the usual draft and final review slots, including in ablations."""
    draft = a.parse(Answer, rt.model("answer", JUDGE, packet))
    audit = None
    if draft:
        data = {k: packet[k] for k in ("question", "parts", "verified")}
        data["answer"] = draft.model_dump(exclude={"joint", "proof"})
        audit = a.parse(Audit, rt.model("final_audit", CHECK, data))
    return draft, audit, close(draft, audit, packet["parts"], packet["verified"])
