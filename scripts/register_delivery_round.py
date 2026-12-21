"""Freeze a new delivery experiment; never modify an earlier round."""

import argparse
import ast
import hashlib
import json
import shutil
import zipfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DELIVERY_POLICIES = {
    "research-delivery-v1": "CONFIG",
    "research-delivery-v2": "V2_CONFIG",
    "research-delivery-v3": "V3_CONFIG",
    "research-delivery-v4": "V4_CONFIG",
    "research-delivery-v5": "V5_CONFIG",
    "research-delivery-v6": "V6_CONFIG",
}


def policy_configuration(protocol):
    """Read literal policy data without importing runtime settings or credentials."""
    if protocol not in DELIVERY_POLICIES:
        raise ValueError("Unsupported delivery policy")
    tree = ast.parse(
        (ROOT / "need2code/research/delivery_policy.py").read_text(encoding="utf-8")
    )
    constants: dict[str, dict[str, str | int]] = {}
    wanted = DELIVERY_POLICIES[protocol]
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
        elif isinstance(node, ast.AnnAssign):
            target = node.target
        else:
            continue
        if (
            not isinstance(target, ast.Name)
            or target.id not in DELIVERY_POLICIES.values()
        ):
            continue
        name = target.id
        if not isinstance(node.value, ast.Dict):
            raise TypeError("Delivery configuration must be a literal mapping")
        value = {}
        for key, item in zip(node.value.keys, node.value.values, strict=True):
            if key is None:
                if not isinstance(item, ast.Name) or item.id not in constants:
                    raise ValueError("Unrecognized delivery configuration spread")
                value.update(constants[item.id])
            else:
                value[ast.literal_eval(key)] = ast.literal_eval(item)
        constants[name] = value
        if name == wanted:
            return value
    raise ValueError("Delivery configuration is missing")


def _credential_path(path):
    names = [part.lower() for part in path.parts]
    return (
        any(
            part.startswith(".env") or part in {".git", "__pycache__", ".aws", ".codex"}
            for part in names
        )
        or path.name.lower() in {"credentials.json", "auth.json", "secrets.json"}
        or path.suffix.lower() in {".key", ".pem", ".p12", ".pfx"}
    )


def code_files():
    candidates = {
        *[
            p
            for p in (ROOT / "need2code").rglob("*")
            if p.is_file() and p.suffix in {".py", ".json", ".md"}
        ],
        *[p for p in (ROOT / "templates/research").rglob("*") if p.is_file()],
        *[p for p in (ROOT / "scripts").glob("*.py")],
    }
    result = []
    for path in sorted(candidates):
        if _credential_path(path.relative_to(ROOT)):
            continue
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("Code archive must not follow external paths")
        result.append(path)
    return result


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def register(
    destination,
    *,
    previous=None,
    round_number=4,
    endpoint=None,
    model=None,
    delivery_policy="research-delivery-v1",
):
    policy = policy_configuration(delivery_policy)
    destination = Path(destination).resolve()
    old = previous or ROOT / "data/experiments/need2code-vs-codex-20261128-r3"
    old = Path(old).resolve()
    manifest = json.loads((old / "manifest.json").read_text(encoding="utf-8"))
    prior_judge = json.loads((old / "judge-manifest.json").read_text(encoding="utf-8"))
    if (
        len(manifest.get("tasks", [])) != 6
        or len({task["case_id"] for task in manifest["tasks"]}) != 6
    ):
        raise ValueError("Expected the same six registered cases")
    if sha(old / "codex/results.json") != manifest["codex"]["results_sha256"]:
        raise ValueError("Codex baseline changed")
    old_endpoint, old_model = (
        manifest["need2code"]["endpoint"],
        manifest["need2code"]["model"],
    )
    previous_policy = manifest["need2code"].get("agent_delivery_policy")
    now = datetime.now(UTC).isoformat()
    destination.mkdir(parents=True, exist_ok=False)
    manifest.update(
        experiment_id=destination.name,
        registered_at=now,
        round=round_number,
        previous_round=manifest["experiment_id"],
    )
    manifest["need2code"].update(
        {
            "agent_delivery_policy": delivery_policy,
            "delivery_configuration": policy,
            "analysis_admission": "research-analysis-admission-v1",
            "analysis_design": "Freeze after exploration closes; select at most 8 windows by core-first scope round-robin, lexical relevance and source independence. At most one candidate claim per window; all admitted units and all claims retain required analysis/reviews. Every unread unit is retained in the sealed manifest and affected scopes remain insufficient.",
            "delivery_gate": "A verified evaluation and matching ResearchSnapshot.report under current authority; status notes never count as full reports. Insufficient evidence is a research outcome only after those gates, not a substituted exception handler.",
            "budget_reservation": "3*8 + 2*hypothesis_count*market_count + 8 model calls; exploration may close early. This is a reserve, not a guarantee against unlimited remote failures.",
            "direct_dispatch": "Existing approved source tasks and required analysis/review/evaluation execute through domain authorization without another coordinator call; optional paths remain within frozen approval.",
            "tool_structured_response_repair": {
                "protocol": "tool-contract-response-repair-v3",
                "per_turn": 1,
                "per_parent_session": 3,
                "same_model_call_budget": True,
                "eligibility": "Persisted normal-stop structural JSON/envelope errors and frozen path enum/reference/coverage errors; corrected response must pass unchanged original authority and validators.",
                "excluded": "Unknown outcomes, transport, credentials, scope expansion, duplicate keys and invented evidence are not silently retried or locally rewritten.",
            },
            "domain_structural_repair": "research-domain-response-repair-v1: one separate billed correction for whitelisted structural errors in new bounded work. Original and correction both frozen; no clipping, invented citations or bypassed review.",
            "path_contract": "Unchanged strict approval validation; bounded v3 structural repair within exact frozen allowed references. Single eligible paths dispatch locally.",
            "retry_policy": "No driver restarts, resume, budget extension or best-attempt selection. All application repairs remain billed within 100 model calls.",
            "configuration_basis": "User-authorized same gateway/model and six tasks; new delivery policy is the preregistered intervention.",
        }
    )
    manifest["judge"] = prior_judge["judge"]
    if endpoint or model:
        manifest["need2code"].update(
            {
                "endpoint": endpoint or manifest["need2code"]["endpoint"],
                "model": model or manifest["need2code"]["model"],
                "provider": "deepseek official API",
                "configuration_basis": "User authorized switching to available DeepSeek after prior gateway returned zero quota. Exact advertised model passed JSON compatibility check.",
            }
        )
        manifest["judge"].update(
            endpoint=manifest["need2code"]["endpoint"],
            model=manifest["need2code"]["model"],
            writer_model=manifest["need2code"]["model"],
        )
        manifest["condition_change"] = (
            "Gateway and exact model identifier changed; compare delivery descriptively, not as a controlled architecture-only effect. Judge scores use the newly registered model and are not pooled with older judge instruments."
        )
    if delivery_policy in {
        "research-delivery-v2",
        "research-delivery-v3",
        "research-delivery-v4",
        "research-delivery-v5",
        "research-delivery-v6",
    }:
        manifest["need2code"].update(
            {
                "configuration_basis": "User-authorized new v2 round on the same six development cases; exact approved policy configuration and code are frozen before execution.",
                "reply_transport": {
                    "protocol": "research-native-reply-v1",
                    "scope": "tool-runtime-only",
                    "function": "submit_research_reply",
                    "tool_choice": "forced_named_function",
                    "thinking": "disabled",
                    "acceptance": "Exactly one matching terminal native call; arguments unchanged through original local validators. Invalid, multiple, unknown or truncated calls never execute. Full native packet and usage remain bound to the ledger.",
                },
                "reasoning_modes": {
                    "coordinator_and_mission_tool_turns": "disabled",
                    "core_planning_analysis_semantic_fidelity_evaluation": "low",
                },
                "tool_structured_response_repair": {
                    "protocol": "tool-contract-response-repair-v4",
                    "per_turn": 1,
                    "per_parent_session": 3,
                    "same_model_call_budget": True,
                    "eligibility": "Known terminal structural JSON/envelope, frozen path coverage and mission schema failures; all corrections retain original domain and authority validation.",
                    "excluded": "Unknown transport outcomes, credentials, scope expansion, duplicate keys, invented evidence, wrong native function identity and truncated native packets are not repaired or rewritten locally.",
                },
                "path_contract": "research-path-mission-bindings-v1: deterministic complete diagnostics for approved references and structural failures; v4 correction remains bound to the same frozen turn.",
                "optional_known_failure_isolation": {
                    "protocol": "research-optional-failure-v1",
                    "max_optional_failures": policy["maxOptionalFailures"],
                    "eligible": "Optional coordinator/mission known contract failures only after the bounded paid correction is exhausted and the same strict validator re-proves failure.",
                    "excluded": "Unknown outcomes, authority changes, source failures and required analysis/review/evaluation failures are not treated as successful research.",
                    "disclosure": "Immutable failure receipts are sealed into evaluation and the full report; unresolved questions and unread coverage remain limitations.",
                },
                "completion_acceptance": {
                    "verified_evaluation_required": True,
                    "matching_snapshot_report_required": True,
                    "phase_report_counts_as_complete": False,
                    "downstream_approval_bypass": False,
                    "insufficient_evidence_allowed_only_after_full_verification": True,
                },
            }
        )
        manifest["condition_change"] = (
            "V2 changes tool-runtime transport to a forced native reply with thinking disabled, adds bounded v4 structural correction and optional known-failure isolation. Core planning, analysis, reviews and evaluation retain low reasoning. Compare these repeatedly used development cases descriptively; this is not an unseen holdout or a controlled architecture-only effect."
        )
        manifest["provider_or_model_changed_from_previous"] = (
            manifest["need2code"]["endpoint"],
            manifest["need2code"]["model"],
        ) != (old_endpoint, old_model)
        manifest["limitations"] = [
            "The six cases have been repeatedly used for diagnosis and repairs; they are development pilots, not unseen holdout cases or proof of general architecture superiority.",
            "Codex baseline reports are reused byte-identically from the prior round, not generated concurrently under this round's conditions.",
            "The judge and Need2Code writer use the same DeepSeek family; possible family preference remains a limitation. AB/BA must both validate before a case mean, and all six valid pairs are required before an overall mean.",
            "Cases without a verified full report receive no quality score. A stage summary or technical failure receipt is not a full research report. All physical requests and known/unknown usage remain included; no automatic budget enlargement or best-attempt selection.",
        ]
        manifest["baseline_reuse"] = {
            "source_round": old.name,
            "exact_codex_bytes": True,
            "codex_results_sha256": manifest["codex"]["results_sha256"],
            "task_inputs_sha256": hashlib.sha256(
                json.dumps(
                    manifest["tasks"],
                    sort_keys=True,
                    ensure_ascii=True,
                    separators=(",", ":"),
                ).encode()
            ).hexdigest(),
        }
    if delivery_policy in {
        "research-delivery-v3",
        "research-delivery-v4",
        "research-delivery-v5",
        "research-delivery-v6",
    }:
        manifest["need2code"]["direct_dispatch"] = (
            "Dispatch a ready, affordable and authorized collection task directly when several are available. "
            "Prioritize original extraction and balance completed work across sources and hypotheses. "
            "Required analysis and verification retain priority and the approved limits still apply."
        )
        manifest["need2code"]["configuration_basis"] = (
            f"Round {round_number} preregistration on the same six development cases with approved-source-first dispatch."
        )
        manifest["condition_change"] = (
            "Fresh repeat of the previous source-first research policy on six independent databases."
            if previous_policy == delivery_policy
            else "Compared with R6, R7 changes how the agent selects between approved, ready public-source tasks "
            "and labels quote-relative UTF-16 offsets in fidelity review requests. "
            "Model, endpoint, budgets, goals, Codex documents and Judge instrument are held fixed."
        )
    if delivery_policy == "research-delivery-v4":
        manifest["condition_change"] = (
            "Use registered evidence choices in the review requests, a bounded rewrite for a known malformed "
            "response, and a new report format that identifies the sources used for each decision. "
            "The same six tasks, previous Codex reports, budgets and Judge instrument are retained."
        )
    if delivery_policy == "research-delivery-v5":
        manifest["condition_change"] = (
            "Evaluate each proposed answer against its exact registered evidence roles. "
            "Keep unsupported answers open, with their original proposal and reason available "
            "for independent review. Keep per-question checked references visible as context if "
            "the scope decision fails, and request semantic qualifications in one note per citation. "
            "Decisions require the same independent verification. "
            "The same six tasks, Codex reports, budgets, model and Judge instrument are retained."
        )
    if delivery_policy == "research-delivery-v6":
        previous_draft_protocol = manifest["need2code"].get("evaluation_draft_protocol")
        draft_protocol = "evaluation-draft-unique-evidence-keys-v1"
        manifest["need2code"]["evaluation_draft_protocol"] = draft_protocol
        manifest["need2code"]["planning_response_protocol"] = policy["planningResponse"]
        manifest["need2code"]["funded_continuation_protocol"] = (
            "live-product-funded-quota-continuation-v1"
        )
        manifest["need2code"]["funded_continuation"] = {
            "protocol": policy["providerQuotaRecovery"],
            "trigger": "An explicit operator resume after a recorded provider HTTP 402 and account replenishment.",
            "originals": "Uninterrupted primary results remain unchanged. Any funded continuation uses a separate copy of the same frozen run and is reported separately.",
            "limits": "Same request, source authority, model, revision, physical-attempt ceiling and cumulative run budget. No automatic retries after a payment rejection.",
        }
        manifest["condition_change"] = (
            "Retain per-question adjudication and independent reviews. When the initial planner "
            "returns a known, normally completed but malformed candidate, allow one separately "
            "ledgered complete correction with diagnostic feedback under the same authorization. "
            "Use the verified assessment for the recommendation heading and identify proposed "
            "option labels as plan text. Retain the original candidate, the same six tasks, "
            "Codex reports, budgets and Judge."
        )
        if previous_policy == delivery_policy:
            manifest["condition_change"] = (
                "Fresh repeat of the registered evaluation-draft protocol on six independent databases."
                if previous_draft_protocol == draft_protocol
                else "New v6 runs request one entry per evidence ID across all applicable gaps. "
                "A normally completed evidence draft containing a duplicate JSON key can receive "
                "one separately charged full rewrite from the frozen inputs. The original response "
                "is retained, with strict draft validation and independent review before reporting. "
                "The six tasks, Codex documents, source permissions, budgets, model and Judge are held fixed."
            )
    manifest["preservation"] = (
        "All previous rounds remain immutable; this round is separately named, scored and reported. Codex reports are reused byte-identically, not rerun synchronously."
    )
    (destination / "codex").mkdir()
    shutil.copyfile(old / "codex/results.json", destination / "codex/results.json")
    if sha(destination / "codex/results.json") != manifest["codex"]["results_sha256"]:
        raise ValueError("Codex baseline changed")
    code = code_files()
    with zipfile.ZipFile(
        destination / "code-snapshot.zip", "x", zipfile.ZIP_DEFLATED
    ) as archive:
        for path in code:
            archive.write(path, path.relative_to(ROOT).as_posix())
    write(
        destination / "code-snapshot.json",
        {
            "protocol": "experiment-code-snapshot-v1",
            "created_at": now,
            "scope": "Production Python, research skills/templates and all experiment scripts; no environment files or credentials.",
            "archive_sha256": sha(destination / "code-snapshot.zip"),
            "files": [
                {"path": p.relative_to(ROOT).as_posix(), "sha256": sha(p)} for p in code
            ],
        },
    )
    if delivery_policy == "research-delivery-v6":
        manifest["code_snapshot_sha256"] = sha(destination / "code-snapshot.json")
        manifest["code_archive_sha256"] = sha(destination / "code-snapshot.zip")
    write(destination / "manifest.json", manifest)
    write(
        destination / "judge-manifest.json",
        {
            **manifest,
            "judge_registration": {
                "registered_at": now,
                "research_manifest_sha256": sha(destination / "manifest.json"),
                "quality_gate": "Only verified complete reports are delivered; stage summaries excluded.",
            },
        },
    )
    prior_files = []
    history_root = ROOT.resolve()
    if not old.is_relative_to(history_root):
        history_root = (
            old.parent.parent.parent
            if old.parent.name == "experiments" and old.parent.parent.name == "data"
            else old.parent
        )
    for folder in sorted(old.parent.glob("need2code-vs-codex-*-r*")):
        if folder.resolve() == destination or not folder.is_dir():
            continue
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                # History is hashed in place, including archived bytecode. The
                # executable-code ZIP filter applies only to the new snapshot.
                if path.is_symlink() or not path.resolve().is_relative_to(
                    folder.resolve()
                ):
                    raise ValueError(
                        "Experiment history must not follow external paths"
                    )
                prior_files.append(
                    {
                        "path": path.relative_to(history_root).as_posix(),
                        "bytes": path.stat().st_size,
                        "sha256": sha(path),
                    }
                )
    write(
        destination / "previous-rounds-before.json",
        {
            "checked_at": now,
            "files": prior_files,
            **(
                {"history_root": str(history_root)}
                if history_root != ROOT.resolve()
                else {}
            ),
        },
    )
    print(
        json.dumps(
            {
                "registered": destination.name,
                "code_files": len(code),
                "previous_files": len(prior_files),
            }
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--round", type=int, default=4)
    parser.add_argument("--endpoint")
    parser.add_argument("--model")
    parser.add_argument(
        "--delivery-policy", choices=DELIVERY_POLICIES, default="research-delivery-v1"
    )
    args = parser.parse_args()
    register(
        args.destination.resolve(),
        previous=args.previous.resolve() if args.previous else None,
        round_number=args.round,
        endpoint=args.endpoint,
        model=args.model,
        delivery_policy=args.delivery_policy,
    )
