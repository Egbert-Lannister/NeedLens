"""Offline human calibration tied to exact labels and run observations."""

import copy
import re

from . import benchmark as b

HUMAN_PROTOCOL = "research-benchmark-human-mappings-v2"
JUDGMENTS_PROTOCOL = "research-benchmark-judgments-v1"
_HASH_FIELDS = (
    "question_sha256",
    "pool_sha256",
    "labels_sha256",
    "record_sha256",
    "observations_sha256",
)


def _binding(case_id, value):
    keys = {"protocol", "case_id", *_HASH_FIELDS}
    if (
        not isinstance(value, dict)
        or set(value) != keys
        or value.get("protocol") != "research-benchmark-judgment-binding-v1"
        or value.get("case_id") != case_id
        or any(
            not isinstance(value.get(key), str)
            or not re.fullmatch(r"[0-9a-f]{64}", value[key])
            for key in _HASH_FIELDS
        )
    ):
        raise b.BenchmarkError(f"{case_id}: missing or invalid calibration binding")
    return value


def calibration_template(cases, records, judgments):
    """Prepare blinded human work without copying the judge's predictions."""
    by_case = {case.id: case for case in cases}
    by_record = {record["case_id"]: record for record in records}
    if len(by_case) != len(cases) or len(by_record) != len(records):
        raise b.BenchmarkError("Calibration inputs contain duplicate case ids")
    if not isinstance(judgments, dict) or set(judgments) - set(by_record):
        raise b.BenchmarkError("Calibration judgments refer to unknown run cases")
    rows = {}
    for case_id, judged in judgments.items():
        case = by_case.get(case_id)
        if case is None or case.labels is None:
            raise b.BenchmarkError(f"{case_id}: calibration needs a labeled case")
        record = by_record[case_id]
        b.validate_judgment(case, record, judged)
        observations = (record.get("bundle") or {}).get("observations", [])
        if not observations:
            continue
        labels = case.labels.model_dump()
        rows[case_id] = {
            "binding": copy.deepcopy(judged["binding"]),
            "reference_facts": labels.pop("facts"),
            "reference_label_context": labels,
            "observations": copy.deepcopy(observations),
            "mappings": {},
        }
    return {
        "protocol": HUMAN_PROTOCOL,
        "reviewer": "",
        "instructions": [
            "填写真实人工审阅者姓名；只在 mappings 中填写实际审阅过的观察子集。",
            "每个键为 observation ref，值为参考 fact id；明确不匹配时填 null。未审阅的观察不要填。",
            "不要修改 binding、reference_facts、reference_label_context 或 observations；变化后重新生成模板。",
            "模板不包含模型评审判断，人工映射完成前不要查看对应的 judgments 文件。",
        ],
        "cases": rows,
    }


def _mapping(value, *, case_id, refs, facts):
    if not isinstance(value, dict):
        raise b.BenchmarkError(f"{case_id}: mappings must be an object")
    if any(not isinstance(key, str) or key not in refs for key in value):
        raise b.BenchmarkError(f"{case_id}: mapping names an unknown observation")
    if any(
        item is not None and (not isinstance(item, str) or item not in facts)
        for item in value.values()
    ):
        raise b.BenchmarkError(
            f"{case_id}: mapping values must be known fact ids or null"
        )
    return value


def calibrate_human(judgments_document, human_document):
    """Compare explicitly sampled human mappings with the same frozen judge run."""
    if (
        not isinstance(judgments_document, dict)
        or judgments_document.get("protocol") != JUDGMENTS_PROTOCOL
        or not isinstance(judgments_document.get("cases"), dict)
    ):
        raise b.BenchmarkError("Invalid saved judgment protocol or cases")
    if (
        not isinstance(human_document, dict)
        or human_document.get("protocol") != HUMAN_PROTOCOL
        or not isinstance(human_document.get("cases"), dict)
    ):
        raise b.BenchmarkError(
            "Human mappings need the bound v2 protocol; generate a new calibration template"
        )
    reviewer = human_document.get("reviewer")
    if (
        not isinstance(reviewer, str)
        or not 1 <= len(reviewer.strip()) <= 160
        or reviewer.strip().lower()
        in {
            "your-name",
            "your_name",
            "pending",
            "codex",
            "codex-draft",
            "assistant",
            "chatgpt",
            "ai",
        }
        or reviewer.strip().lower().startswith("model:")
    ):
        raise b.BenchmarkError("Name the human reviewer before calibrating")
    judged_cases = judgments_document["cases"]
    human_cases = human_document["cases"]
    if set(human_cases) - set(judged_cases):
        raise b.BenchmarkError("Human mappings contain unknown cases")
    pairs, bindings, unreviewed = [], {}, []
    for case_id, human in human_cases.items():
        judged = judged_cases[case_id]
        if not isinstance(human, dict) or not isinstance(judged, dict):
            raise b.BenchmarkError(f"{case_id}: invalid calibration case")
        binding = _binding(case_id, human.get("binding"))
        if binding != _binding(case_id, judged.get("binding")):
            raise b.BenchmarkError(
                f"{case_id}: calibration binding is stale or belongs to another run"
            )
        facts = human.get("reference_facts")
        context = human.get("reference_label_context")
        observations = human.get("observations")
        if (
            not isinstance(facts, list)
            or not facts
            or not isinstance(context, dict)
            or "facts" in context
            or b.digest({**context, "facts": facts}) != binding["labels_sha256"]
        ):
            raise b.BenchmarkError(
                f"{case_id}: reference labels changed; generate a new template"
            )
        if (
            not isinstance(observations, list)
            or b.digest(observations) != binding["observations_sha256"]
        ):
            raise b.BenchmarkError(
                f"{case_id}: observations changed; generate a new template"
            )
        if any(
            not isinstance(fact, dict) or not isinstance(fact.get("id"), str)
            for fact in facts
        ):
            raise b.BenchmarkError(f"{case_id}: invalid reference facts")
        if any(
            not isinstance(item, dict) or not isinstance(item.get("ref"), str)
            for item in observations
        ):
            raise b.BenchmarkError(f"{case_id}: invalid observations")
        fact_ids = {fact["id"] for fact in facts}
        refs = {item["ref"] for item in observations}
        if len(fact_ids) != len(facts) or len(refs) != len(observations):
            raise b.BenchmarkError(f"{case_id}: duplicate facts or observations")
        prediction = _mapping(
            judged.get("mappings"), case_id=case_id, refs=refs, facts=fact_ids
        )
        if set(prediction) != refs:
            raise b.BenchmarkError(f"{case_id}: judge must map every observation")
        sampled = _mapping(
            human.get("mappings"), case_id=case_id, refs=refs, facts=fact_ids
        )
        if not sampled:
            unreviewed.append(case_id)
            continue
        pairs.append((case_id, prediction, sampled))
        bindings[case_id] = binding
    if not pairs:
        raise b.BenchmarkError(
            "No human-reviewed observations; fill a reviewed subset of mappings"
        )
    return {
        **b.calibrate(pairs),
        "reviewer": reviewer.strip(),
        "human_mapping_protocol": HUMAN_PROTOCOL,
        "reviewed_cases": len(pairs),
        "unreviewed_cases": unreviewed,
        "case_bindings": bindings,
        "judgments_sha256": b.digest(judgments_document),
        "human_mappings_sha256": b.digest(human_document),
    }
