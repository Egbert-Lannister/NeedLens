"""Page-only projections of rejected, already-authorized insight form input."""

from copy import deepcopy


def card_for_version(row, version):
    """Never apply positional submitted rules to a different saved metric list."""
    try:
        version = int(version)
    except (TypeError, ValueError):
        return None
    if row["version"] == version:
        return deepcopy(row["data"])
    return next(
        (
            deepcopy(item["data"])
            for item in row.get("versions", [])
            if item["version"] == version
        ),
        None,
    )


def metric_fields(post, card, *, result=False):
    metrics = card.get("metrics", []) if card else []
    saved_metrics = {str(index): metric for index, metric in enumerate(metrics)}
    indices = list(saved_metrics)
    prefixes = (
        ("metric_name_", "metric_value_", "sample_size_")
        if result
        else ("decision_rule_",)
    )
    for key in post or {}:
        for prefix in prefixes:
            if key.startswith(prefix) and key[len(prefix) :] not in indices:
                indices.append(key[len(prefix) :])
    fields = []
    for index in indices:
        saved = saved_metrics.get(index, {})
        item = {"index": index, "name": saved.get("name", index)}
        if result:
            item.update(
                name=post.get("metric_name_" + index, "")
                if post is not None
                else item["name"],
                value=post.get("metric_value_" + index, "") if post is not None else "",
                sample_size=post.get("sample_size_" + index, "")
                if post is not None
                else "",
            )
        else:
            item["decision_rule"] = (
                post.get("decision_rule_" + index, "")
                if post is not None
                else saved.get("decisionRule", "")
            )
        fields.append(item)
    return fields


def project_forms(run, insight_data, submitted, operation_key):
    """Called only after the complete owner/content-checked snapshot is read."""
    if not run or insight_data is None:
        return {}
    editable = run["status"] in ("awaiting_approval", "completed")
    research = run.get("research", {})
    action = submitted.get("action") if submitted else None
    current_envelope = {
        "revision": research.get("revision"),
        "updated_at": run["updated_at"],
        "operation_key": operation_key,
    }

    def envelope(post):
        return (
            {key: post.get(key, "") for key in current_envelope}
            if post is not None
            else current_envelope
        )

    correction_post = submitted if action == "draftCorrections" else None
    hypotheses = (
        research.get("plan", {}).get("hypotheses", []) if research.get("plan") else []
    )
    correction = {
        "hypothesis_id": hypotheses[0]["id"] if hypotheses else "",
        "evidence_id": "",
        "kind": "interpretation",
        "reason": "",
        "envelope": envelope(correction_post),
        "draft": correction_post is not None,
    }
    if correction_post is not None:
        correction.update(
            {
                key: correction_post.get(key, "")
                for key in ("hypothesis_id", "evidence_id", "kind", "reason")
            }
        )
    correction["unknown_hypothesis"] = correction["hypothesis_id"] not in {
        h["id"] for h in hypotheses
    }
    correction["unknown_evidence"] = bool(correction["evidence_id"]) and correction[
        "evidence_id"
    ] not in {e["id"] for e in research.get("evidence", [])}
    correction["unknown_kind"] = correction["kind"] not in (
        "interpretation",
        "audience",
        "marketing",
        "repost",
        "outdated",
        "irrelevant",
        "restore",
    )
    recovered = correction_post is not None and editable
    for row in insight_data.get("experiments", []):
        matching = submitted is not None and submitted.get("experiment_id") == row["id"]
        for form_action, name in (
            ("saveExperiment", "edit_form"),
            ("submitExperimentResult", "result_form"),
        ):
            post = submitted if matching and action == form_action else None
            version = (
                post.get("experiment_version", "")
                if post is not None
                else str(row["version"])
            )
            card = card_for_version(row, version)
            ready = form_action != "submitExperimentResult" or row["status"] == "ready"
            form = {
                "envelope": envelope(post),
                "experiment_version": version,
                "draft": post is not None,
                "editable": editable and ready and card is not None,
            }
            if name == "edit_form":
                form.update(
                    {
                        key: post.get(key, "")
                        if post is not None
                        else (card or {}).get(key, "")
                        for key in ("title", "audience", "recruitment")
                    }
                )
                form["thresholds_confirmed"] = (
                    post.get("thresholds_confirmed") == "yes"
                    if post is not None
                    else row["status"] == "ready"
                )
            else:
                for key in (
                    "result_kind",
                    "observations",
                    "language",
                    "region",
                    "source_label",
                    "limitations",
                ):
                    form[key] = (
                        post.get(key, "")
                        if post is not None
                        else "self_report"
                        if key == "result_kind"
                        else ""
                    )
                form["direct_observation"] = (
                    post is not None and post.get("direct_observation") == "yes"
                )
                form["attested"] = post is not None and post.get("attested") == "yes"
                form["unknown_kind"] = form["result_kind"] not in (
                    "self_report",
                    "observed",
                )
                form["unknown_language"] = form["language"] not in ("", "zh", "en")
                form["unknown_region"] = bool(form["region"]) and form[
                    "region"
                ] not in {
                    m.get("region")
                    for m in (research.get("plan") or {}).get("markets", [])
                }
            form["metrics"] = metric_fields(post, card, result=name == "result_form")
            row[name] = form
            if post is not None and form["editable"]:
                recovered = True
    readonly = None
    if (
        submitted is not None
        and action in ("draftCorrections", "saveExperiment", "submitExperimentResult")
        and not recovered
    ):
        allowed = {
            "draftCorrections": ("hypothesis_id", "evidence_id", "kind", "reason"),
            "saveExperiment": (
                "experiment_id",
                "experiment_version",
                "title",
                "audience",
                "recruitment",
                "thresholds_confirmed",
            ),
            "submitExperimentResult": (
                "experiment_id",
                "experiment_version",
                "result_kind",
                "observations",
                "language",
                "region",
                "source_label",
                "limitations",
                "direct_observation",
                "attested",
            ),
        }[action]
        keys = [*allowed, "revision", "updated_at", "operation_key"]
        keys.extend(
            key
            for key in submitted
            if key.startswith(
                ("decision_rule_", "metric_name_", "metric_value_", "sample_size_")
            )
            and key not in keys
        )
        readonly = [{"name": key, "value": submitted.get(key, "")} for key in keys]
    return {"correction_form": correction, "unsaved_insight_draft": readonly}
