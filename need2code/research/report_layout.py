"""A report agent can arrange reviewed data, never author or edit its values."""

import json
from typing import Literal

from pydantic import Field, ValidationError

from .analysis import Strict
from .identity import bound_hash, text_hash
from .persistence import ResearchError
from .report_datasets import datasets

PROTOCOL = "research-report-layout-v1"
NUMERIC = {"bars", "columns", "donut"}
TONES = {"teal", "blue", "amber", "rose", "slate", "violet"}


class Section(Strict):
    dataset: str = Field(min_length=1, max_length=40)
    chart: Literal[
        "metrics",
        "bars",
        "columns",
        "donut",
        "table",
        "cards",
        "quotes",
        "steps",
        "callout",
    ]
    width: Literal["half", "full"]


class Layout(Strict):
    sections: list[Section] = Field(min_length=3, max_length=12)


def required(catalog):
    # Keep negative/contextual evidence in view even if a layout is optimistic.
    keys = [
        key
        for key in ("decision", "observations", "opposition", "failures")
        if key in catalog
    ]
    if catalog.get("next_steps", {}).get("proposal"):
        keys.append("next_steps")
    return keys


def payload(plan, result):
    """Send compact previews without evidence bodies, quotes or tool history."""
    catalog = datasets(plan, result, english=True)
    options = {}
    for key, data in catalog.items():
        rows = data["rows"]
        options[key] = {
            "title": data["title"],
            "charts": data["charts"],
            "rowCount": len(rows),
            "preview": [
                [
                    row["label"][:100],
                    "Proposed method, not evidence"
                    if data.get("proposal")
                    else f"{len(row['quote'])} characters"
                    if "quote" in row
                    else str(row["value"])[:120],
                ]
                for row in rows[:6]
            ],
        }
    return {
        "objective": plan["objective"][:600],
        "sufficiency": result["sufficiency"],
        "opportunity": result["opportunity"],
        "requiredDatasets": required(catalog),
        "availableDatasets": options,
    }


def validate(value, catalog):
    try:
        sections = Layout.model_validate(value).model_dump()["sections"]
    except ValidationError:
        raise ResearchError("INVALID_REPORT_LAYOUT", 422) from None
    used = set()
    for section in sections:
        key = section["dataset"]
        if (
            key in used
            or key not in catalog
            or section["chart"] not in catalog[key]["charts"]
        ):
            raise ResearchError("INVALID_REPORT_LAYOUT", 422)
        used.add(key)
    if not used.issuperset(required(catalog)):
        raise ResearchError("INVALID_REPORT_LAYOUT", 422)
    return {"sections": sections}


def adaptive(catalog):
    """For older reports or failed layout calls, rank available signals locally."""

    def priority(key):
        rows = catalog[key]["rows"]
        if key == "decision":
            return 0
        if key == "metrics":
            return 1
        if key == "opposition":
            return 2
        if NUMERIC.intersection(catalog[key]["charts"]):
            return 3 if sum(bool(row["value"]) for row in rows) > 1 else 5
        if key == "next_steps":
            return 7
        return 4 if key == "observations" else 6

    sections = []
    for key in sorted(catalog, key=priority):
        data = catalog[key]
        chart = data["charts"][0]
        compact = chart in NUMERIC and len(data["rows"]) <= 6
        sections.append(
            {"dataset": key, "chart": chart, "width": "half" if compact else "full"}
        )
    return {"sections": sections}


def seal(plan, result, report, revision, layout):
    catalog = datasets(plan, result, english=True)
    selected = validate(layout, catalog) if layout is not None else adaptive(catalog)
    record = {
        "protocol": PROTOCOL,
        "revision": revision,
        "evaluationHash": result["compileHash"],
        "reportHash": text_hash(report),
        "origin": "agent" if layout is not None else "adaptive",
        **selected,
    }
    return {**record, "contentHash": bound_hash(record)}


def verify(record, plan, result, report, revision):
    if not isinstance(record, dict):
        raise ResearchError("INVALID_REPORT_LAYOUT", 422)
    layout = (
        {"sections": record.get("sections")}
        if record.get("origin") == "agent"
        else None
    )
    if record != seal(plan, result, report, revision, layout):
        raise ResearchError("REPORT_LAYOUT_CHANGED", 409)


def project(snapshot, artifacts, evidence, state, language):
    """Read-only. Called after the run owner and saved materials were authorized."""
    from . import evaluation, reporting

    result = json.loads(snapshot.evaluation)
    if not isinstance(result, dict) or result.get("protocol") != evaluation.PROTOCOL:
        return None
    plan = json.loads(snapshot.plan)
    evaluation.verify(
        result, plan, evidence, expected_admission=state.get("analysisAdmission")
    )
    if (
        artifacts.get("report") != snapshot.report
        or reporting.report_text(plan, result) != snapshot.report
    ):
        raise ResearchError("DELIVERY_REPORT_CHANGED", 409)
    record = artifacts.get("reportLayout")
    if "reportLayout" in artifacts:
        verify(record, plan, result, snapshot.report, snapshot.revision)
    view = render(
        plan,
        result,
        snapshot.revision,
        record,
        english=language == "en",
        question=state.get("inputKind") == "question",
    )

    if "materialRoutesHash" in result:
        view["routes"] = _route_table(plan, result, english=language == "en")
    return view


def _route_table(plan, result, *, english):
    """Display only authorized, replay-verified metadata and local dispositions."""
    from . import material_routes

    source = result["inputSnapshot"]
    routes = material_routes.rows(source, result["reviews"])
    names = {item["id"]: item["question"] for item in plan["hypotheses"]}
    columns = [
        {
            "label": scope["hypothesisId"],
            "question": names[scope["hypothesisId"]],
            "market": " · ".join(
                scope["market"][key]
                for key in ("language", "region")
                if scope["market"].get(key)
            ),
        }
        for scope in source["analysisAdmission"]["scopes"]
    ]
    labels = {
        "not_eligible": ("范围外", "Out of scope"),
        "skipped": ("未选读", "Not selected"),
        "pending": ("待分析", "Queued"),
        "no_claim": ("无提取结果", "No claim"),
        "unverified": ("未通过核验", "Unverified"),
        "available": ("已核验", "Verified"),
        "assigned": ("待复核", "In review"),
        "omitted": ("未采用", "Omitted"),
        "rejected": ("复核未通过", "Review failed"),
        "retained": ("复核保留", "Retained"),
    }

    def label(cell):
        status = labels[cell["status"]][int(english)]
        if "propositionStatus" not in cell:
            return status
        local = labels[cell["propositionStatus"]][int(english)]
        if english:
            return f"Gaps {status} · Proposition {local}"
        return f"尽调项{status} · 命题{local}"

    rows = []
    for doc, route in zip(material_routes.originals(source), routes, strict=True):
        # Never use raw feedback, an unreviewed quote or a URL as a label.
        title = "" if route["project"] else (doc.get("title") or "")[:90]
        rows.append(
            {
                "ref": route["materialKey"],
                "short_id": route["evidenceId"][:8],
                "title": title,
                "project": route["project"],
                "source": route["sourceId"],
                "cells": [
                    {
                        "status": cell["status"],
                        "label": label(cell),
                        "retained": cell["retained"],
                        "omitted": cell["omitted"],
                    }
                    for cell in route["scopes"]
                ],
            }
        )
    # The progress page counts distinct originals with an analysis unit.
    # This ledger also includes material outside every question's scope.
    candidates = {unit["evidenceId"] for unit in source["analysisAdmission"]["units"]}
    eligible = sum(route["evidenceId"] in candidates for route in routes)
    read = sum(any(cell["read"] for cell in row["scopes"]) for row in routes)
    return {
        "columns": columns,
        "rows": rows,
        "eligible": eligible,
        "read": read,
        "outside": len(routes) - eligible,
    }


def _chart(data, section):
    chart = section["chart"]
    rows = data["rows"]
    block = {**section, "title": data["title"], "note": data["note"], "rows": rows}
    if chart in NUMERIC:
        values = [row["value"] for row in rows]
        total = sum(values)
        scale = total if chart == "donut" else max(values)
        stops = []
        offset = 0
        for row in rows:
            value = row["value"]
            row["percent"] = round(100 * value / scale) if scale else 0
            if chart == "donut" and total:
                tone = row.get("tone")
                if tone not in TONES:
                    tone = "slate"
                start = offset * 100 / total
                offset += value
                stops.append(
                    f"var(--vr-{tone}) {start:.4f}% {offset * 100 / total:.4f}%"
                )
        if stops:
            block.update(
                total=total, gradient="conic-gradient(" + ", ".join(stops) + ")"
            )
    return block


def render(plan, result, revision, record, *, english, question=False):
    catalog = datasets(plan, result, english=english, question=question)
    layout = record or adaptive(catalog)
    sections = [_chart(catalog[item["dataset"]], item) for item in layout["sections"]]
    # Preserve the requested reading order. Expand lone half-width panels.
    pending = None
    for section in sections:
        if section["width"] == "half":
            pending = section if pending is None else None
        elif pending is not None:
            pending["width"] = "full"
            pending = None
    if pending is not None:
        pending["width"] = "full"
    return {
        "origin": layout.get("origin", "adaptive"),
        "revision": revision,
        "sections": sections,
    }
