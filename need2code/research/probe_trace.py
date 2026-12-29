"""Link a chosen task to its own returned originals, reviews and accepted refs."""

import json

from need2code.core.inquiry_models import ResearchDerivedTask

from . import agent_policy, analysis
from .identity import text_hash
from .reading_route import GUIDED


def reading_test(run, state, unit):
    """Only the assigned analysis sees the test. Keep both reviews blind."""
    from need2code.core.models import ResearchTask

    from . import delivery_policy, inquiries, prediction_review

    scope = [
        unit["hypothesis"]["id"],
        unit["market"]["language"],
        unit["market"].get("region") or "",
    ]
    policy = state.get("deliveryPolicy") or {}
    directed = policy.get("config", {}).get("reviewLoop") == delivery_policy.TEST_LOOP
    batches = policy.get("reviewBatches", [])
    # The next scope test may have been refined after the original search.
    for batch in reversed(batches) if directed else batches:
        if batch["scope"] != scope:
            continue
        if directed:
            manifest = state["analysisAdmission"]
            for decision in _read_tests(batch, manifest):
                if decision["after"] == unit["key"] and decision["status"] in GUIDED:
                    prediction_review.check_steps(state, manifest)
                    return prediction_review.prediction(batch["choice"])
        if batch["status"] != "queued" and not (
            directed and batch["status"] == "prefer"
        ):
            continue
        for page in batch.get("returns", []):
            if unit["evidenceId"] not in page["new"]:
                continue
            task = ResearchTask.objects.get(
                runId=run, revision=state["revision"], pk=page["task"]
            )
            # A continued source can replace its last result. Do not attribute
            # an older return to a later page of that task.
            if text_hash(task.result or "") != page["resultHash"]:
                continue
            inquiries.authorize_task(run, state, task)
            if directed:
                prediction_review.verify(batch)
            return prediction_review.prediction(batch["choice"])
    return None


def record_page(run, state, task, previous, saved):
    """Only a committed collection page can establish retrieval. Count no snippets."""
    batches = state["deliveryPolicy"]["reviewBatches"]
    spec = json.loads(task.spec)
    root = task.pk
    if spec["kind"] == "extract" and not any(
        (b["choice"].get("pagePair") or b["choice"].get("lead"))
        and b.get("selected") == task.pk
        and b.get("dispatch")
        for b in batches
    ):
        proof = ResearchDerivedTask.objects.filter(
            task=task,
            kind="source_followup",
            inquiry__runId=run,
            inquiry__revision=state["revision"],
        ).first()
        if not proof:
            return
        root = json.loads(proof.data)["parentTaskId"]
    batch = next(
        (b for b in batches if b.get("selected") == root and b.get("dispatch")), None
    )
    if not batch:
        return
    current = {
        m["id"] for m in analysis.originals(run, state) if m["kind"] != "search_snippet"
    }
    returned = sorted(current.intersection(saved))
    after = agent_policy.usage(run, state)
    if batch.get("transfer") and task.pk == batch["selected"]:
        before = batch["dispatch"]["before"]
        spent = {k: v - before[k] for k, v in after.items()}
        # Before the first selected collection page no other job is allowed to
        # run. A test fixture or missing physical attempt is not zero-cost I/O.
        if spent["source_pages"] > 0 and all(v >= 0 for v in spent.values()):
            batch["transfer"]["spent"] = spent
    batch.setdefault("returns", []).append(
        {
            "task": task.pk,
            "kind": spec["kind"],
            "page": task.attempts,
            "resultHash": text_hash(task.result),
            "status": task.status,
            "originals": returned,
            "new": sorted(set(returned).difference(m["id"] for m in previous)),
            "after": after,
        }
    )


def _transfer(batch):
    value = batch.get("transfer")
    if not value:
        return value
    fields = (
        "task",
        "trigger",
        "specHash",
        "reserved",
        "receiver",
        "released",
        "spent",
        "basis",
        "reviewHash",
        "bindingHash",
        "provenanceHash",
        "marginalCost",
    )
    return {k: value[k] for k in fields if k in value}


def _comparison(choice):
    if not choice.get("releaseTask") or not choice.get("proposedValue"):
        return {}

    def interval(value):
        return {k: value[k] for k in ("low", "high", "task") if k in value}

    return {
        "comparison": {
            "proposed": interval(choice["proposedValue"]),
            "retained": [interval(v) for v in (choice.get("retainedValues") or [])],
        }
    }


def _read_tests(batch, manifest):
    return [
        test
        for row in manifest.get("rounds", [])
        for test in row.get("readTests", [])
        if test["reviewHash"] == batch.get("reviewHash")
    ]


def project(batches, evaluation):
    """Run only on the verified evaluation. Assignment is not a correctness label."""
    source = evaluation["inputSnapshot"]
    accepted = {
        o["ref"]
        for s in evaluation["scopes"]
        if s["reviewAccepted"]
        for o in s["observations"]
    }
    judgments: dict[str, list[dict]] = {}
    local = {
        ref: s["proposition"]["direction"]
        for s in evaluation["scopes"]
        if s.get("proposition")
        for ref in s["proposition"]["refs"]
    }
    for scope in evaluation["scopes"]:
        for row in scope["judgments"]:
            for ref in row["observationRefs"]:
                judgments.setdefault(ref, []).append(
                    {
                        "gap": row["gapId"],
                        "status": row["status"],
                        "reviewAccepted": scope["reviewAccepted"],
                    }
                )
    result = []
    for batch in batches:
        docs = {i for p in batch.get("returns", []) for i in p["new"]}
        tests = _read_tests(batch, source["analysisAdmission"])
        selected = {t["after"] for t in tests if t["status"] in GUIDED}
        routed_docs = {
            u["evidenceId"]
            for u in source["analysisAdmission"]["units"]
            if u["key"] in selected
        }
        routed_claims = {
            c["id"]
            for c in source.get("claims", [])
            if c["data"]["analysisWorkKey"] in selected
        }
        admitted = {
            u["evidenceId"]
            for u in source["analysisAdmission"]["units"]
            if u["admitted"]
            and batch["scope"]
            and u["hypothesisId"] == batch["scope"][0]
            and u["market"]["language"] == batch["scope"][1]
            and (u["market"].get("region") or "") == batch["scope"][2]
        }
        observations = [
            o
            for o in source["observations"]
            if (o["citation"]["evidenceId"] in docs or o["claimId"] in routed_claims)
            and [o["hypothesisId"], o["language"], o.get("region") or ""]
            == batch["scope"]
        ]
        result.append(
            {
                "trigger": batch["choice"].get("trigger"),
                "decision": batch["choice"]["decision"],
                "status": batch["status"],
                **(
                    _test_trace(batch, tests, routed_docs)
                    if "update" in batch["choice"]
                    else {}
                ),
                "dispatched": bool(batch.get("dispatch")),
                "decisionUsage": {
                    k: v - batch["reviewed"][k] for k, v in batch["decided"].items()
                },
                "readingUsage": {
                    k: v - batch["before"][k] for k, v in batch["reviewed"].items()
                },
                "allocation": batch.get("dispatch"),
                **(
                    {"reconsidered": batch["choice"]["lead"]}
                    if batch["choice"].get("lead")
                    else {}
                ),
                **({"timing": batch["timing"]} if "timing" in batch else {}),
                "transfer": _transfer(batch),
                **_comparison(batch["choice"]),
                "returnedPages": len(batch.get("returns", [])),
                "newOriginals": sorted(docs),
                "admitted": sorted(docs & admitted),
                "reviewed": [
                    {
                        "ref": o["ref"],
                        "role": o["role"],
                        "acceptedScope": o["ref"] in accepted,
                        **(
                            {"acceptedProposition": local[o["ref"]]}
                            if o["ref"] in local
                            else {}
                        ),
                        "judgments": judgments.get(o["ref"], []),
                    }
                    for o in observations
                ],
            }
        )
    return result


def _test_trace(batch, tests, docs):
    from .prediction_review import decision_digest

    choice = batch["choice"]
    return {
        "reviewHash": batch["reviewHash"],
        "predictionHash": decision_digest(choice),
        "provisionalEffect": choice["update"]["effect"],
        "compared": choice["update"]["compared"],
        "readingDecisions": tests,
        "guidedOriginals": sorted(docs),
    }
