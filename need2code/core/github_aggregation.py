"""Legacy cross-repository thematic heuristics with explicit attribution."""

import json
import re
from importlib.resources import files

from .http import json_value
from .signals import js_text

POLICY = json.loads(
    files(__package__).joinpath("github_patterns.json").read_text("utf-8")
)
BUCKETS = (
    "top_pain_points",
    "feature_requests",
    "switching_signals",
    "mvp_opportunities",
    "low_priority_noise",
)


def themes(repo, *, summary=True):
    values = []
    for key in BUCKETS:
        for item in repo[key]:
            if isinstance(item, str):
                values.append(item)
            elif isinstance(item, dict):
                value = next(
                    (
                        item[k]
                        for k in ("theme", "feature", "signal", "opportunity", "reason")
                        if item.get(k) is not None
                    ),
                    "",
                )
                values.append(js_text(value))
    if summary and repo["summary"]:
        values.append(repo["summary"])
    return [v for v in values if v]


def patterns(repos):
    found = []
    for definition in POLICY:
        hits = []
        for repo in repos:
            matched = [
                t
                for t in themes(repo)
                if any(re.search(rx, t, re.IGNORECASE) for rx in definition["matchers"])
            ]
            if matched:
                hits.append((repo["repo_name"], matched[:3]))
        if len(hits) >= 2:
            found.append(
                {k: definition[k] for k in ("pattern", "category", "prd_usage")}
                | {
                    "repos": [h[0] for h in hits],
                    "evidence": [e for h in hits for e in h[1]][:6],
                }
            )
    return found


def repo(source, comments, analysis):
    name = re.sub(r"\s+Issues$", "", source["name"], flags=re.IGNORECASE)
    link = re.search(
        r"https://github\.com/[^\s)]+", source.get("description") or "", re.IGNORECASE
    )
    match = re.match(r"^([^/]+/[^/]+)", name)
    url = (
        re.sub(r"/issues?/?$", "", link[0], flags=re.IGNORECASE)
        if link
        else "https://github.com/" + match[1]
        if match
        else name
    )
    metadata = [json_value(c.get("metadata"), {}) for c in comments]
    kinds = [m.get("kind") if isinstance(m, dict) else None for m in metadata]
    result = {
        "repo_name": name,
        "repo_url": url,
        "evidence_source_id": source["id"],
        "record_count": len(comments),
        "issue_body_count": kinds.count("github_issue"),
        "comment_count": kinds.count("github_issue_comment"),
        "confidence": analysis.get("confidence")
        if analysis.get("confidence") in ("low", "medium", "medium_high", "high")
        else "low",
        "summary": js_text(analysis.get("summary"))
        if analysis.get("summary") is not None
        else "No reliable public comment analysis is available yet.",
    }
    for key, original, limit in (
        ("top_pain_points", "pain_points", 5),
        ("feature_requests", "feature_requests", 5),
        ("switching_signals", "switching_signals", 3),
        ("mvp_opportunities", "mvp_opportunities", 3),
        ("low_priority_noise", "low_priority_noise", 3),
    ):
        result[key] = (
            analysis[original][:limit]
            if isinstance(analysis.get(original), list)
            else []
        )
    result["risks_and_caveats"] = [
        "Repo-specific issues are not universal market demand.",
        "Do not treat comments/records as paid demand proof.",
    ]
    return result


def aggregate(repos):
    if not repos:
        return None
    count = sum(r["record_count"] for r in repos)
    result = {
        "repo_count": len(repos),
        "total_record_count": count,
        "total_issue_body_count": sum(r["issue_body_count"] for r in repos),
        "total_comment_count": sum(r["comment_count"] for r in repos),
        "attribution_line": f"{count} GitHub records across {len(repos)} repo(s) — "
        + "; ".join(
            f"{r['repo_name']}: {r['record_count']} records ({r['issue_body_count']} issue bodies + {r['comment_count']} comments)"
            for r in repos
        ),
        "per_repo": repos,
        "cross_repo_common_patterns": patterns(repos),
    }
    for hint in ("lazygit", "bruno"):
        result[hint + "_signals"] = next(
            (r for r in repos if hint in r["repo_name"].lower()), None
        )
    for key, rx in (
        (
            "repo_specific_noise",
            r"numstat|keybind|lazygit|multipart boundary|flatpak|jwt bearer auth type|setnextrequest",
        ),
        ("bug_noise", r"crash|antivirus|dependency bump|segfault|false positive"),
    ):
        result[key] = list(
            dict.fromkeys(
                f"{r['repo_name']}: {t}"
                for r in repos
                for t in themes(r, summary=False)
                if re.search(rx, t, re.IGNORECASE)
            )
        )[:12]
    result["disclaimer"] = (
        "Use per-repo counts in github_repos_summary. Never attribute total_record_count to a single repo. Records include issue bodies and comments — do not call them all 'issues'."
    )
    return result
