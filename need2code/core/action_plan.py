"""Legacy deterministic action-plan policy, with no model calls."""


def build(title, worth, counts, summary):
    grade = worth["grade"]
    go = grade in ("STRONG_GO", "WEAK_GO")
    implications = [
        text.strip() for text in summary.get("mvp_implications", []) if text.strip()
    ]
    if go:
        steps = [
            f"Ship the narrowest slice: {implications[0]}"
            if implications
            else "Define one narrow MVP slice with a clear success metric for this week.",
            f"Validate slice #2 only if #1 lands: {implications[1]}"
            if len(implications) > 1
            else "Talk to 3 target users / maintainers about the slice before expanding scope.",
            "Write Explicitly out of scope into the PRD and refuse feature creep this week.",
        ]
        not_doing = [
            "Do not build a broad platform / multi-tenant / billing stack this week.",
            "Do not add more than 3 must-have features.",
            "Do not treat adjacent GitHub noise as core MVP scope.",
        ]
    else:
        steps = []
        if counts["github_repos"] < 2:
            steps.append(
                "Import a second comparable GitHub repo (or a different issue slice) to reduce single-repo bias."
            )
        if counts["alternatives"] < 2:
            steps.append(
                "Extract alternative/workaround signals (or paste how users cope today)."
            )
        if counts["survey_responses"] == counts["public_comments"] == 0:
            steps.append(
                "Collect direct user feedback: short survey, 3–5 interviews, or paste public comments."
            )
        if counts["search_signals"] == counts["extracted_pages"] == 0:
            steps.append(
                "Run market discovery: search + extract 3–6 high-relevance pages."
            )
        while len(steps) < 3:
            steps.append(
                "Re-run Evidence Board summary and only continue if Worth Score rises into WEAK_GO+."
            )
        steps = steps[:3]
        not_doing = [
            "Do not generate a build-oriented PRD yet.",
            "Do not start coding or expand architecture.",
            "Do not treat search snippets or marketing pages as paid-demand proof.",
        ]
    gaps = []
    if not counts["survey_responses"]:
        gaps.append("No survey / interview responses.")
    if not counts["github_records"]:
        gaps.append("No GitHub issues/comments imported.")
    elif counts["github_repos"] < 2:
        gaps.append("Only one GitHub repository supports the conclusion.")
    if not counts["alternatives"]:
        gaps.append("No workaround / alternative signals detected.")
    if not counts["public_comments"]:
        gaps.append("No public/competitor comment imports.")
    if counts["search_signals"] == counts["extracted_pages"] == 0:
        gaps.append("No search-demand or extracted-page signals.")
    if not gaps:
        gaps.append(
            "Primary gaps are qualitative: conflicts, willingness to pay, and switching cost."
        )
    mvp = implications[:3] if go else []
    sections = [
        f"# Action plan — {title}",
        "",
        f"## Verdict: {grade} ({worth['score']}/100)",
        "",
        worth["one_liner"],
        "",
        "## This week (3 steps)",
        *[f"{i + 1}. {step}" for i, step in enumerate(steps)],
        "",
        "## Explicitly NOT doing",
        *["- " + item for item in not_doing],
        "",
        "## Evidence gaps / next signals",
        *["- " + item for item in gaps],
    ]
    if mvp:
        sections.extend(["", "## MVP slice", *["- " + item for item in mvp]])
    if not go:
        tips = []
        if counts["github_repos"] < 2:
            tips.append(
                "Add a second repo → raises coverage + corroboration (and lifts the single-repo cap)."
            )
        if counts["alternatives"] < 2:
            tips.append("Capture ≥2 workaround signals → raises corroboration.")
        if counts["survey_responses"] + counts["public_comments"] < 5:
            tips.append("Add direct comments/survey responses → raises volume.")
        tips = tips or [
            "Resolve conflicts and re-summarize; demand_strength can rise only with stronger direct evidence."
        ]
        sections.extend(
            ["", "## What would change the score", *["- " + item for item in tips]]
        )
    for key, label in (
        ("risks", "Top risks"),
        ("main_evidence", "Main evidence (keep visible)"),
    ):
        if summary.get(key):
            sections.extend(
                ["", "## " + label, *["- " + item for item in summary[key][:5]]]
            )
    sections.extend(
        [
            "",
            "## Worth score breakdown",
            *[
                f"- {item['key']}: {item['points']}"
                + (f"/{item['max']}" if item["max"] > 0 else "")
                + " — "
                + item["note"]
                for item in worth["breakdown"]
            ],
            "",
        ]
    )
    return {
        "kind": "narrow_mvp" if go else "collect_evidence",
        "grade": grade,
        "score": worth["score"],
        "markdown": "\n".join(sections),
        "this_week": steps,
        "not_doing": not_doing,
        "evidence_gaps": gaps,
        "mvp_slice": mvp,
        "allows_prd": go,
        "allows_prompt": grade == "STRONG_GO",
    }
