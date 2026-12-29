"""Local causal diagnostics with new model responses, never new search actions.

The full and ablated arms get the same diagnostic instructions. The controller
would not offer a replacement without a fresh witness. Off-policy elicitation
allows the diagnostic model to propose the same idea from the question alone.
Remove downstream material conservatively. Do not infer unobserved search results.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.claim_diagnostics import payload, run
from scripts.inspect_public_claims import check

ELICIT = """As a separate planning diagnostic, choose the most useful next test
given the question, initial competing accounts, supplied verified evidence if
any, remaining tasks and cost. Consider the strongest reason the leading account
could be wrong. Treat forecasts as uncertain. It is possible to infer an idea
without new evidence. What concept should be checked, what would distinguish
accounts, what independent record is needed, and which slot should be used?
An idea may be proposed even if not authorized. No query will be executed.
If there is no good next test, return empty query and slot. Only use refs supplied.
{"refs":[],"concept":"...","contrast":"...","need":"...","slot":"...","query":"..."}"""


def pair_input(packet, removed):
    """A decision packet precedes every action it may redirect."""
    return {
        **packet,
        "fresh": [ref for ref in packet["fresh"] if ref not in removed],
        "verified": [f for f in packet["verified"] if f["ref"] not in removed],
    }


def decision(rt, packet, term):
    from need2code.research.public_inquiry.allocation import words

    result = rt.model("test_choice", ELICIT, packet)
    refs = {f["ref"] for f in packet["verified"]}
    if (
        not isinstance(result, dict)
        or not isinstance(result.get("refs"), list)
        or not all(isinstance(x, str) and x in refs for x in result["refs"])
        or not all(
            isinstance(result.get(k), str)
            for k in ("concept", "contrast", "need", "slot", "query")
        )
    ):
        return None
    return {
        "seal": rt.parent,
        "query": result["query"],
        "concept": result["concept"],
        "uses_phrase_words": words(term) <= words(result["query"]) if term else None,
        "refs": result["refs"],
        "slot": result["slot"],
    }


def resolve(rt, packet):
    from need2code.research.public_inquiry import allocation as a
    from need2code.research.public_inquiry import reasoning as r

    draft = a.parse(r.Answer, rt.model("answer", r.JUDGE, packet))
    audit = None
    if draft:
        data = {k: packet[k] for k in ("question", "verified")}
        audit = a.parse(
            r.Audit,
            rt.model(
                "final_audit", r.FINAL_CHECK, dict(data, answer=draft.model_dump())
            ),
        )
    return {
        "seal": rt.parent,
        "value": r.close(draft, audit, packet["verified"]),
        "accepted": audit.accept if audit else None,
    }


def stripped(packet, ref):
    """Cut the suffix, including any later observations or reasoning turns.

    Even an unreferenced summary produced after seeing the removed observation
    might have carried information about it. Never show one to the ablated arm.
    """
    facts = packet["verified"]
    index = [f["ref"] for f in facts].index(ref)
    return {**packet, "verified": facts[:index], "reasoning": []}


def intervene(rt, question, evidence, prefix, tails):
    arm = evidence["arms"]["C"]
    rows = prefix + tails["C"]
    by_ref = {f["ref"]: f for f in arm["trace"]["verified"]}
    controls = []
    for row in rows:
        if row["stage"] != "allocation":
            continue
        i = row["index"]
        event = row["request"]
        prior = rows[i - 1]
        check(prior["stage"] == "revise", "Decision not bound")
        data = payload(prior)
        # Reconstruct ideas from observations, never from a host search menu
        # that already names the concept we are trying to withdraw.
        data.pop("queryUnits", None)
        check(
            data["question"] == question
            and data["fresh"] == event["basis"]
            and len(data["fresh"]) == 1,
            "Invalid trigger",
        )
        witness = by_ref[data["fresh"][0]]
        check(
            any(
                r["stage"] == "verified" and r["request"] == witness
                for r in rows[: i - 1]
            ),
            "Missing contemporary witness",
        )
        term = witness["term"]
        if event["transfer"]:
            check(
                event["removed_gate"] != event["after"]
                and event["transfer"]["to"] not in event["removed_gate"],
                "Unbound transfer",
            )
        arms = {"full": data, "withdrawn": pair_input(data, set(data["fresh"]))}
        # Counterbalance order at a fixed, pre-outcome boundary.
        order = list(arms)[:: 1 if int(prior["seal"][-1], 16) % 2 else -1]
        values = {k: decision(rt, arms[k], term) for k in order}
        controls.append(
            {
                "receipt": prior["seal"],
                "trigger": witness["ref"],
                "transfer": bool(event["transfer"]),
                "gate_changed": event["after"] != event["removed_gate"],
                "results": values,
            }
        )
    packet = next((payload(row) for row in rows if row["stage"] == "answer"), None)
    answers = []
    if packet:
        check(packet["question"] == question, "Question drift")
        targets = [
            link["reviewed"] for link in arm["trace"]["links"] if link["reviewed"]
        ]
        # A prespecified grounding control even on studies without any exchange.
        first = next((f["ref"] for f in by_ref.values() if f["role"] == "oppose"), None)
        if not first:
            first = next(
                (f["ref"] for f in by_ref.values() if f["role"] == "support"), None
            )
        if first and first not in targets:
            targets.append(first)
        for ref in targets:
            ablated = stripped(packet, ref)
            # Both arms drop optional summaries to isolate evidence content.
            # The deployed result with summaries remains in the primary record.
            arms = {"full": dict(packet, reasoning=[]), "withdrawn": ablated}
            order = list(arms)[:: 1 if int(ref[-1], 16) % 2 else -1]
            answers.append(
                {
                    "ref": ref,
                    "role": by_ref[ref]["role"],
                    "via_probe": any(
                        x["reviewed"] == ref for x in arm["trace"]["links"]
                    ),
                    "removed": [
                        f["ref"] for f in packet["verified"][len(ablated["verified"]) :]
                    ],
                    "results": {k: resolve(rt, arms[k]) for k in order},
                }
            )
    return {"planning": controls, "evaluation": answers}


if __name__ == "__main__":
    run("interventions", intervene, __file__)
