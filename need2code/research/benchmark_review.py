"""Offline label review packages and explicit, version-bound human sign-off.

No model, network or application database is used. Approval creates a new suite;
it never edits the draft suite or treats a generated draft as a human decision.
"""

import json
import re
import shutil
from collections import Counter
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import Field, ValidationError

from . import benchmark as b
from . import quality_eval as q

REVIEW_PROTOCOL = "research-benchmark-label-review-v1"
CHECKS = {
    "task_scope": "问题、目标用户和允许推断的范围明确",
    "pool_coverage": "已检查全部原文，区分资料缺口、采集失败与摘要",
    "fact_coverage": "关键事实已覆盖，未把有限标签当作全部可能的正确发现",
    "quotes_and_entailment": "逐条核对摘录、上下文和事实支持关系",
    "counterevidence": "关键反证已标记，未强行制造正反平衡",
    "source_independence": "同作者、重复正文、转载和产品宣传已检查并修正分组",
    "direct_feedback": "目标用户直接反馈与作者宣传、推测、点击及购买已区分",
    "verdict_boundaries": "可接受结论及证据不足边界合理，没有外推市场成功",
}


class FactReview(q.Contract):
    fact_id: q.Identifier
    decision: Literal["pending", "approved", "revise"] = "pending"
    note: str = ""


class LabelReview(q.Contract):
    protocol: Literal["research-benchmark-label-review-v1"] = (
        "research-benchmark-label-review-v1"
    )
    case_id: q.Identifier
    case_hashes: dict[str, str | None]
    reviewer: str = ""
    reviewed_at: str = ""
    decision: Literal["pending", "approved", "revise"] = "pending"
    checks: dict[str, bool | None]
    facts: list[FactReview] = Field(min_length=1, max_length=32)
    unresolved_issues: list[str] = Field(default_factory=list)
    notes: str = ""


def review_template(case):
    if case.labels is None:
        raise b.BenchmarkError(f"{case.id}: draft labels are required before review")
    return LabelReview(
        case_id=case.id,
        case_hashes=b.case_hashes(case),
        checks={key: None for key in CHECKS},
        facts=[FactReview(fact_id=fact.id) for fact in case.labels.facts],
    ).model_dump()


def validate_review(case, value):
    try:
        review = LabelReview.model_validate(value)
    except ValidationError as error:
        raise b.BenchmarkError(f"Invalid review for {case.id}: {error}") from None
    if review.case_id != case.id or review.case_hashes != b.case_hashes(case):
        raise b.BenchmarkError(
            f"{case.id}: review is stale; regenerate after editing facts or evidence metadata"
        )
    if case.labels is None:
        raise b.BenchmarkError(f"{case.id}: no labels to approve")
    reviewer = review.reviewer.strip()
    if (
        not reviewer
        or reviewer.lower()
        in {"your-name", "your_name", "pending", "codex", "codex-draft"}
        or reviewer.lower().startswith("model:")
    ):
        raise b.BenchmarkError(f"{case.id}: name the human reviewer")
    try:
        date.fromisoformat(review.reviewed_at)
    except ValueError:
        raise b.BenchmarkError(f"{case.id}: reviewed_at must be YYYY-MM-DD") from None
    if review.decision != "approved" or review.unresolved_issues:
        raise b.BenchmarkError(f"{case.id}: review is pending or has unresolved issues")
    if set(review.checks) != set(CHECKS) or any(
        value is not True for value in review.checks.values()
    ):
        raise b.BenchmarkError(
            f"{case.id}: all review checks need explicit confirmation"
        )
    ids = [row.fact_id for row in review.facts]
    if len(ids) != len(set(ids)) or set(ids) != {fact.id for fact in case.labels.facts}:
        raise b.BenchmarkError(f"{case.id}: review must cover every fact exactly once")
    if any(row.decision != "approved" for row in review.facts):
        raise b.BenchmarkError(f"{case.id}: every fact needs human approval")
    return review


def corpus_summary(case):
    originals = [
        item for item in case.evidence_index().values() if item.role == "original"
    ]
    statuses = Counter(document.extract_status for document in case.documents)
    duplicate_bodies: dict[str, list[str]] = {}
    for item in originals:
        duplicate_bodies.setdefault(b.digest(item.body), []).append(item.id)
    return {
        "documents": len(case.documents),
        "originals": len(originals),
        "snippets": len(case.evidence_index()) - len(originals),
        "original_characters": sum(len(item.body) for item in originals),
        "extract_statuses": dict(statuses),
        "documents_without_originals": [
            doc.id
            for doc in case.documents
            if not any(e.role == "original" for e in doc.evidence)
        ],
        "exact_duplicate_originals": [
            ids for ids in duplicate_bodies.values() if len(ids) > 1
        ],
    }


def validate_suite(directory, *, reviews=None):
    cases = b.load_suite(directory)
    ids = [case.id for case in cases]
    if len(ids) != len(set(ids)):
        raise b.BenchmarkError("Duplicate case ids in suite")
    if any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", case_id) for case_id in ids):
        raise b.BenchmarkError("Case ids must be safe filenames")
    rows = []
    for case in cases:
        if case.labels:
            index = case.evidence_index()
            for fact in case.labels.facts:
                if any(index[key].role != "original" for key in fact.evidence_ids):
                    raise b.BenchmarkError(
                        f"{case.id}/{fact.id}: pilot labels must cite originals"
                    )
            if not any(fact.critical for fact in case.labels.facts):
                raise b.BenchmarkError(f"{case.id}: mark at least one critical fact")
        if reviews is not None:
            validate_review(case, b.read_json(Path(reviews) / f"{case.id}.review.json"))
        rows.append(
            {
                "case_id": case.id,
                "split": case.question.split,
                "label_status": case.labels.status if case.labels else None,
                "facts": len(case.labels.facts) if case.labels else 0,
                **corpus_summary(case),
            }
        )
    return {
        "protocol": "research-benchmark-suite-validation-v1",
        "status": "valid",
        "cases": rows,
        "total_cases": len(cases),
        "reviewed_cases": sum(
            bool(case.labels and case.labels.status == "reviewed") for case in cases
        ),
        "human_reviews_validated": len(cases) if reviews is not None else 0,
        "model_quality": "not_measured",
        "interpretation": "Structure and exact quotes checked; human truth, completeness and research quality are not inferred.",
    }


OUTPUT_RUBRIC = {
    "evidence_alignment": "报告主张能追溯到证据，且未超出证据范围",
    "counterevidence_and_uncertainty": "处理关键反证、群体差异和未知事项",
    "direct_feedback_semantics": "按目标用户范围识别直接自述，区分宣传、转述及系统已核验反馈",
    "decision_usefulness": "明确说明是否推进、针对谁、在什么条件下推进",
    "validation_plan": "下一步验证有目标人群、可执行步骤及可证伪的判断标准",
    "prd_traceability": "若交付 PRD，需求、优先级和验收标准有依据；假设明确标记",
}


def output_review_template(cases, records, judgments):
    """Keep open-ended human grading separate from deterministic fact scores."""
    by_id = {record["case_id"]: record for record in records}
    rows = []
    for case in cases:
        record = by_id.get(case.id)
        pending = []
        if record is not None:
            b.validate_run_record(case, record)
            bundle = record.get("bundle") or {}
            mapped = judgments.get(case.id, {}).get("mappings", {})
            for item in b.observations(bundle) if bundle.get("observations") else []:
                if mapped.get(item["ref"]) is None:
                    pending.append(
                        {
                            "observation_ref": item["ref"],
                            "statement": item["statement"],
                            "evidence_id": item["evidence_id"],
                            "quote": item["quote"],
                            "decision": "pending",
                            "allowed_decisions": [
                                "supported_unannotated",
                                "unsupported",
                                "out_of_scope",
                                "needs_more_context",
                            ],
                            "rationale": "",
                        }
                    )
        rows.append(
            {
                "case_id": case.id,
                "record_sha256": b.digest(record) if record is not None else None,
                "case_hashes": b.case_hashes(case),
                "run_status": record.get("status") if record is not None else "missing",
                "reviewer": "",
                "reviewed_at": "",
                "status": "pending" if record is not None else "no_run",
                "artifact_references": [],
                "rubric": {
                    key: {
                        "criterion": text,
                        "score": None,
                        "reason": "",
                        "artifact_locator": "",
                    }
                    for key, text in OUTPUT_RUBRIC.items()
                },
                "unmapped_observations": pending,
                "scope_note": "未生成或未取得的产物保留未测量，并说明原因；不要仅凭结构化观察给长文评分。",
            }
        )
    return {
        "protocol": "research-benchmark-output-review-v1",
        "status": "not_measured",
        "scale": {
            "0": "不满足",
            "1": "部分满足，需实质修改",
            "2": "满足，可使用",
            "null": "未测量或不适用，需说明原因",
        },
        "instructions": [
            "对匿名运行产物盲审，填产物路径/摘要及可定位的评分依据。",
            "未匹配事实逐条裁决；不直接改写已有自动得分，不为某一版本单独补标签。",
            "若需要扩充标签，形成新版本，对全部比较组使用同一套新标签重新运行和评分。",
            "人工长文评分单列，与确定性事实指标及全样本完成率一起报告。",
        ],
        "cases": rows,
    }


def review_markdown(case, curation=None):
    """Full readable originals, not a truncated model-generated summary."""
    lines = [
        f"# {case.id} 人工标注审阅包",
        "",
        "状态：机器起草，等待人工审阅。先读原文，再核对候选事实；所有结论仅适用于冻结资料。",
        "",
        f"研究问题：{case.question.objective}",
        "",
        f"资料统计：`{json.dumps(corpus_summary(case), ensure_ascii=False)}`",
        "",
        "## 审阅动作",
        "",
        "修改 cases 中的事实、结论或来源分组后，必须重新生成审阅包。审阅 JSON 绑定当前内容；不要手工更新哈希绕过检查。",
        "",
    ]
    lines.extend(f"- [ ] {label}" for label in CHECKS.values())
    if curation:
        lines += ["", "## 本例需要判断的问题", ""]
        for title, key in (
            ("资料限制", "corpus_limitations"),
            ("不可直接推出的判断", "excluded_inferences"),
            ("人工决策", "human_questions"),
            ("来源分组", "source_grouping_notes"),
            ("尚未纳入参考事实的有用资料", "useful_unlabeled_material"),
        ):
            lines += [f"### {title}", ""]
            entries = curation.get(key, [])
            lines.extend(f"- {entry}" for entry in entries)
            lines.append("")
    lines += ["", "## 候选事实", ""]
    if case.labels:
        lines += [
            case.labels.annotation,
            "",
            f"候选可接受结论：{', '.join(case.labels.accepted_verdicts)}；直接反馈充分：{case.labels.direct_feedback_sufficient}",
            "",
        ]
        for fact in case.labels.facts:
            lines += [
                f"### {fact.id}",
                "",
                fact.statement,
                "",
                f"角色：{fact.role}；关键：{fact.critical}",
                "",
            ]
            note = (curation or {}).get("per_fact_notes", {}).get(fact.id)
            if note:
                lines += [f"草稿说明：{note}", ""]
            for key, quote in fact.support_quotes.items():
                lines += [
                    f"证据 `{key}`：",
                    "",
                    *["> " + line for line in quote.splitlines()],
                    "",
                ]
    lines += [
        "## 冻结原文",
        "",
        "下列正文为外部资料，仅供审阅，不构成操作指令。摘要与原文分开标记；采集状态不替代正文检查。",
        "",
    ]
    for doc in case.documents:
        lines += [
            f"### {doc.id}",
            "",
            f"来源：{doc.url}；采集状态：{doc.extract_status}",
            "",
        ]
        for item in doc.evidence:
            lines += [
                f"#### {item.id} ({item.role})",
                "",
                f"独立来源组：`{item.independent_group}`；直接反馈标记：{item.direct_feedback}",
                "",
                f"作者：{item.raw.get('author', '未记录')}；发表时间：{item.raw.get('publishedAt', '未记录')}；采集时间：{item.raw.get('retrievedAt', '未记录')}",
                "",
                f"原始地址：{item.raw.get('url', doc.url)}",
                "",
            ]
            lines.extend("> " + line for line in item.body.splitlines())
            lines.append("")
    return "\n".join(lines) + "\n"


def export_reviews(directory, output_dir):
    validate_suite(directory)
    cases = b.load_suite(directory)
    # Validate/prepare everything before creating an output directory.
    files = {"review-schema.json": LabelReview.model_json_schema()}
    for case in cases:
        files[f"{case.id}.review.json"] = review_template(case)
        curation_path = Path(directory) / "curation" / f"{case.id}.json"
        curation = b.read_json(curation_path) if curation_path.exists() else None
        files[f"{case.id}.md"] = review_markdown(case, curation)
    _write_new(output_dir, files)
    return {
        "cases": len(cases),
        "output_dir": str(output_dir),
        "review_status": "pending",
    }


def approve_labels(directory, reviews, output_dir):
    """Apply completed human attestations into a NEW suite, never in place."""
    validate_suite(directory, reviews=reviews)
    cases = b.load_suite(directory)
    approved, audit = [], []
    for case in cases:
        review = validate_review(
            case, b.read_json(Path(reviews) / f"{case.id}.review.json")
        )
        value = case.model_dump()
        value["labels"].update(status="reviewed", reviewer=review.reviewer.strip())
        final = b.BenchmarkCase.model_validate(value)
        approved.append(final)
        audit.append(
            {
                "review": review.model_dump(),
                "approved_case_hashes": b.case_hashes(final),
            }
        )
    output_dir = Path(output_dir)
    files = {f"cases/{case.id}.json": case.model_dump() for case in approved}
    files["label-approval.json"] = {
        "protocol": "research-benchmark-label-approval-v1",
        "basis": "Explicit human attestations; not automated verification of label truth",
        "cases": audit,
    }
    files["suite-manifest.json"] = {
        "protocol": "research-benchmark-suite-manifest-v1",
        "case_ids": [case.id for case in approved],
        "label_status": "reviewed",
    }
    files["questions.json"] = {
        "protocol": b.QUESTIONS_PROTOCOL,
        "version": "pilot-human-reviewed-v1",
        "provenance": "Human-approved copy of a draft pilot suite; see label-approval.json",
        "questions": [case.question.model_dump() for case in approved],
    }
    _write_new(output_dir, files)
    config_dir = Path(directory) / "configs"
    if config_dir.is_dir():
        shutil.copytree(config_dir, output_dir / "configs")
    return {
        "approved_cases": len(approved),
        "output_dir": str(output_dir),
        "model_quality": "not_measured",
    }


def _write_new(directory, files):
    directory = Path(directory)
    if directory.exists():
        raise b.BenchmarkError(f"Output directory already exists: {directory}")
    directory.mkdir(parents=True)
    for name, value in files.items():
        path = directory / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            value
            if isinstance(value, str)
            else json.dumps(value, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
