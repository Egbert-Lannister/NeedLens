"""LLM judge for benchmark runs, and model-drafted labels for human review.

The judge only decides which reviewed fact (if any) an observation states. It
never sees the configuration under test, cannot change citations or verdicts,
and every request/response is saved for audit and calibration against people.
"""

import json
import os
import random
import time

import httpx

from . import benchmark as b
from . import quality_eval as q
from .http_tls import verified_context

JUDGE_PROTOCOL = "research-benchmark-judge-v1"
JUDGE_INSTRUCTIONS = """You are a strict research-evaluation judge.
You receive reviewed reference facts and observations produced by a research agent.
For EACH observation decide which single reference fact it states, or null when it
states none of them. Map only on meaning: same subject, same claim, same polarity
(support vs oppose) and no broader scope than the fact. A vague, partial,
contradicting or merely related statement maps to null. Do not reward wording.
Return JSON: {"mappings":[{"observation_ref":"...","fact_id":"..."|null,"rationale":"one sentence"}]}
with exactly one entry per observation."""
DRAFT_INSTRUCTIONS = """You draft reference labels for a product-research benchmark.
Read the question and the numbered real materials. Write 3-12 atomic facts a
careful researcher should report: demand, pain, workarounds, objections,
alternatives and counterevidence. Every fact must cite material ids and give,
for each cited id, a SHORT exact quotation (copied verbatim, 3-25 words) that
supports it. Mark role support/oppose/context and critical=true for facts the
conclusion depends on (include critical opposing facts when they exist). Choose
accepted_verdicts from promising, unpromising, mixed, insufficient. Set
direct_feedback_sufficient true only if materials contain direct statements from
target users answering the question. Return JSON:
{"annotation":"...","facts":[{"id":"snake_case","statement":"...","evidence_ids":["d001:0"],
"support_quotes":{"d001:0":"..."},"role":"support","critical":true}],
"accepted_verdicts":["mixed"],"direct_feedback_sufficient":false}"""


def _server_prefix():
    provider = (os.environ.get("AI_PROVIDER") or "auto").strip() or "auto"
    if provider == "custom":
        return "CUSTOM"
    if provider == "deepseek" or (
        provider == "auto"
        and os.environ.get("DEEPSEEK_API_KEY")
        and not os.environ.get("OPENAI_API_KEY")
    ):
        return "DEEPSEEK"
    if (
        provider == "auto"
        and os.environ.get("CUSTOM_API_KEY")
        and not os.environ.get("OPENAI_API_KEY")
    ):
        return "CUSTOM"
    return "OPENAI"


def judge_target():
    """Judge model from BENCHMARK_JUDGE_* or the server's model settings."""
    prefix = _server_prefix()
    default = {
        "DEEPSEEK": "https://api.deepseek.com",
        "OPENAI": "https://api.openai.com/v1",
    }.get(prefix)
    endpoint = (
        os.environ.get("BENCHMARK_JUDGE_BASE_URL")
        or (os.environ.get(prefix + "_BASE_URL") or "").strip()
        or default
    )
    key = os.environ.get("BENCHMARK_JUDGE_API_KEY") or os.environ.get(
        prefix + "_API_KEY"
    )
    model = (
        os.environ.get("BENCHMARK_JUDGE_MODEL")
        or (os.environ.get(prefix + "_MODEL") or "").strip()
    )
    if not key or not model or not endpoint:
        raise b.BenchmarkError(
            "Set BENCHMARK_JUDGE_MODEL and BENCHMARK_JUDGE_API_KEY (or the server model settings)"
        )
    return {"endpoint": endpoint.rstrip("/"), "model": model, "key": key}


def complete(target, system, payload, *, timeout=180, send=None):
    """One JSON chat completion; returns (value, audit record)."""
    request = {
        "model": target["model"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0,
    }
    started = time.monotonic()
    if send is None:
        with httpx.Client(
            timeout=timeout, verify=verified_context(), trust_env=False
        ) as client:
            response = client.post(
                target["endpoint"] + "/chat/completions",
                headers={"Authorization": "Bearer " + target["key"]},
                json=request,
            )
            response.raise_for_status()
            envelope = response.json()
    else:
        envelope = send(request)
    content = envelope["choices"][0]["message"]["content"]
    audit = {
        "request_sha256": b.digest(request),
        "model": target["model"],
        "usage": envelope.get("usage"),
        "duration_ms": int((time.monotonic() - started) * 1000),
        "response": content,
    }
    return json.loads(content), audit


def judge_case(case, record, target, *, send=None, seed=0):
    """Map each observation of one run to a reviewed fact id or null."""
    binding = b.judgment_binding(case, record)
    if case.labels is None:
        raise b.BenchmarkError(f"Case {case.id} has no labels to judge against")
    bundle = record.get("bundle") or {}
    items = b.observations(bundle) if bundle.get("observations") else []
    if not items:
        return {
            "mappings": {},
            "binding": binding,
            "judge": {"protocol": JUDGE_PROTOCOL, "calls": []},
        }
    shuffled = list(items)
    # Fixed order independent of the configuration under test.
    random.Random(f"{seed}:{case.id}").shuffle(shuffled)
    payload = {
        "question": case.question.objective,
        "reference_facts": [
            {"id": fact.id, "statement": fact.statement, "role": fact.role}
            for fact in case.labels.facts
        ],
        "observations": [
            {
                "observation_ref": item["ref"],
                "statement": item["statement"],
                "quote": item["quote"],
            }
            for item in shuffled
        ],
    }
    value, audit = complete(target, JUDGE_INSTRUCTIONS, payload, send=send)
    facts = {fact.id for fact in case.labels.facts}
    refs = {item["ref"] for item in items}
    rows = value.get("mappings") if isinstance(value, dict) else None
    if not isinstance(rows, list):
        raise b.BenchmarkError(f"Judge returned no mappings for {case.id}")
    mappings, rationales = {}, {}
    for row in rows:
        ref, fact = row.get("observation_ref"), row.get("fact_id")
        if (
            ref not in refs
            or ref in mappings
            or (fact is not None and fact not in facts)
        ):
            raise b.BenchmarkError(f"Judge mapping is invalid for {case.id}: {row}")
        mappings[ref] = fact
        rationales[ref] = str(row.get("rationale", ""))[:500]
    if set(mappings) != refs:
        raise b.BenchmarkError(f"Judge did not map every observation for {case.id}")
    return {
        "mappings": mappings,
        "binding": binding,
        "judge": {
            "protocol": JUDGE_PROTOCOL,
            "labels_sha256": b.case_hashes(case)["labels_sha256"],
            "rationales": rationales,
            "calls": [audit],
        },
    }


def draft_labels(case, target, *, send=None, max_chars=1500, max_items=160):
    """Ask a model to propose labels; invalid facts are dropped, never repaired."""
    pool = list(case.evidence_index().values())[:max_items]
    payload = {
        "question": case.question.objective,
        "materials": [
            {
                "id": item.id,
                "source": item.raw.get("sourceId"),
                "text": item.body[:max_chars],
            }
            for item in pool
        ],
    }
    value, audit = complete(target, DRAFT_INSTRUCTIONS, payload, send=send)
    index = case.evidence_index()
    facts, dropped = [], []
    for row in value.get("facts", []) if isinstance(value, dict) else []:
        try:
            fact = q.Fact.model_validate(row)
        except Exception:  # noqa: BLE001 - recorded as dropped
            dropped.append({"fact": row, "reason": "invalid_shape"})
            continue
        if (
            not set(fact.evidence_ids) <= index.keys()
            or any(
                quote not in index[key].body
                for key, quote in fact.support_quotes.items()
            )
            or set(fact.support_quotes) != set(fact.evidence_ids)
        ):
            dropped.append({"fact": row, "reason": "quote_not_verbatim"})
            continue
        facts.append(fact)
    if not facts:
        raise b.BenchmarkError(f"No valid drafted facts for {case.id}")
    labels = b.Labels(
        status="draft_model",
        reviewer="model:" + target["model"],
        annotation=str(value.get("annotation") or "Model-drafted; requires review.")[
            :8000
        ],
        facts=facts[:32],
        accepted_verdicts=[
            v
            for v in value.get("accepted_verdicts", [])
            if v in ("promising", "unpromising", "mixed", "insufficient")
        ][:4]
        or ["insufficient"],
        direct_feedback_sufficient=value.get("direct_feedback_sufficient") is True,
    )
    return labels, {"dropped": dropped, "calls": [audit]}
