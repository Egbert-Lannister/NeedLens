"""Blind, deterministic screening of the registered public evidence study.

screen TRAIN DEV [--assignment FILE] [--offset N] [--limit N] prints JSON lines
with index and claim only. The offset is relative to the first unreviewed claim.
freeze TRAIN DEV ASSIGNMENT OUTPUT requires exactly the reviewed prefix ending
at the last filled stratum. Never replace a topic after inspecting evidence.

ASSIGNMENT maps decimal indices to a domain, "exclude:reason" or {"exclude":
"reason"}. Assign the true domain even after its quota fills. Reviewers must
reject same events missed by lexical screening. The private checklist belongs
outside OUTPUT, and only OUTPUT/questions.json belongs in the agent input.
"""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from itertools import islice
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.freeze_public_claims import ROOT, emit, public_claim, sha

PROTOCOL = ROOT / "benchmarks/public-claim-abc-v3/protocol.json"
EXCLUSIONS = (
    "context",
    "private",
    "accusation",
    "risk",
    "advice",
    "diagnosis",
    "verdict",
    "duplicate",
    "language",
    "not_public",
    "ambiguous",
)
QUARANTINE = {
    "huggingface.co",
    "github.com",
    "githubusercontent.com",
    "archive.org",
    "fever.ai",
}


@dataclass(frozen=True)
class Study:
    protocol_hash: str
    recipe: dict
    train: list
    dev: list


def load(train, dev):
    protocol = PROTOCOL.read_bytes()
    recipe = json.loads(protocol)
    raw, excluded = train.read_bytes(), dev.read_bytes()
    # Validate both immutable inputs before decoding even a single claim.
    if sha(raw) != recipe["sha256"] or sha(excluded) != recipe["exclude_dev_sha256"]:
        raise ValueError("Dataset digest mismatch")
    if recipe["protocol"] != "public-claim-abc-v3" or recipe["per_domain"] != 10:
        raise ValueError("Unexpected study or quota")
    return Study(sha(protocol), recipe, json.loads(raw), json.loads(excluded))


def words(text):
    return frozenset(
        re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", text).casefold())
    )


def similar(left, right):
    """Dice >= .85 or >= 90% containment of a shorter set of >= 7 words."""
    shared = len(left & right)
    shorter = min(len(left), len(right))
    return 40 * shared >= 17 * (len(left) + len(right)) or (
        shorter >= 7 and 10 * shared >= 9 * shorter
    )


def candidates(study):
    """No answer, publisher, date value, speaker or source metadata is displayed."""
    prior = [words(row["claim"]) for row in study.dev]
    seed = study.recipe["seed"]
    order = sorted(range(len(study.train)), key=lambda i: sha(f"{seed}/{i}".encode()))
    for i in order:
        item = study.train[i]
        claim = item["claim"]
        if not 8 <= len(claim.split()) <= 45 or re.search(
            r"https?://|www\.", claim, re.IGNORECASE
        ):
            continue
        try:
            datetime.strptime(item.get("claim_date") or "", "%d-%m-%Y")
        except (TypeError, ValueError):
            continue
        tokens = words(claim)
        if not tokens or any(similar(tokens, old) for old in prior):
            continue
        prior.append(tokens)
        yield {"index": i, "claim": claim}


def unique_object(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("Duplicate review key")
    return obj


def checklist(path):
    raw = path.read_bytes()
    decisions = json.loads(raw, object_pairs_hook=unique_object)
    if not isinstance(decisions, dict):
        raise ValueError("Expected a mapping of indices to decisions")  # noqa: TRY004 - malformed JSON
    return decisions, sha(raw)


def review(study, decisions):
    """Ignore JSON key order. Consume every eligible claim in the seeded order."""
    quota = study.recipe["per_domain"]
    filled = dict.fromkeys(study.recipe["domains"], 0)
    chosen, log = {}, []
    stream = candidates(study)
    for _ in range(len(decisions)):
        if min(filled.values()) >= quota:
            raise ValueError("Extra review after all strata filled")
        item = next(stream, None)
        if item is None or str(item["index"]) not in decisions:
            raise ValueError("Unknown index or gap in review prefix")
        index = item["index"]
        decision = decisions[str(index)]
        if isinstance(decision, dict) and set(decision) == {"exclude"}:
            decision = f"exclude:{decision['exclude']}"
        if not isinstance(decision, str):
            raise ValueError("Invalid review decision")  # noqa: TRY004 - invalid file content
        if decision in filled:
            if filled[decision] < quota:
                chosen[index] = decision
                filled[decision] += 1
                outcome = "selected"
            else:
                outcome = "quota_full"
        elif decision.startswith("exclude:") and decision[8:] in EXCLUSIONS:
            outcome = "excluded"
        else:
            raise ValueError("Unknown domain or exclusion reason")
        log.append((index, decision, outcome))
    return chosen, log, stream


def screen(study, assignment=None, *, offset=0, limit=40):
    if offset < 0 or limit <= 0:
        raise ValueError("Invalid page bounds")
    decisions = checklist(assignment)[0] if assignment is not None else {}
    chosen, _, stream = review(study, decisions)
    if len(chosen) == study.recipe["per_domain"] * len(study.recipe["domains"]):
        return []
    return list(islice(stream, offset, offset + limit))


def publisher(link):
    decoded = re.sub(
        r"^https?://web\.archive\.org/web/[^/]+/", "", link.strip(), flags=re.IGNORECASE
    )
    if not re.match(r"^https?://", decoded, re.IGNORECASE):
        decoded = unquote(decoded)
    parts = urlsplit(decoded)
    host = (parts.hostname or "").rstrip(".").removeprefix("www.")
    if parts.scheme not in ("http", "https") or not host or host == "web.archive.org":
        raise ValueError("Unresolved fact-checking publisher")
    return host


def freeze(study, assignment, output):
    decisions, assignment_hash = checklist(assignment)
    chosen, log, _ = review(study, decisions)
    recipe = study.recipe
    if len(chosen) != len(recipe["domains"]) * recipe["per_domain"]:
        raise ValueError("Incomplete review or underfilled stratum")

    # Build a single exclusion set over both entire files AFTER allocation.
    # The domain list cannot identify the particular selected articles.
    blocked = QUARANTINE.union(
        publisher(item["fact_checking_article"])
        for items in (study.train, study.dev)
        for item in items
    )
    common = {
        "protocol": recipe["protocol"],
        "protocol_hash": study.protocol_hash,
        "budget": recipe["budget"],
        "enforce": recipe["enforce"],
        "blocked": sorted(blocked),
    }
    cases, key = [], {}
    for index, domain in chosen.items():
        record = study.train[index]
        ref = sha(record["claim"].encode("utf8"))[:12]
        if ref in key:
            raise ValueError("Duplicate question ID")
        cases.append({"id": ref, "input": public_claim(record)})
        key[ref] = {"index": index, "domain": domain, "gold": record}
    pilot = [{"id": f"dev-{i}", "input": public_claim(study.dev[i])} for i in range(4)]
    output.mkdir(parents=True, exist_ok=False)
    lock = {
        "questions": emit(
            output / "questions.json",
            {**common, "cases": sorted(cases, key=lambda c: c["id"])},
        ),
        "key": emit(output / "sealed.json", key),
        "pilot": emit(output / "pilot.json", {**common, "cases": pilot}),
        "source": recipe["sha256"],
        "exclude_dev": recipe["exclude_dev_sha256"],
        "protocol": study.protocol_hash,
        "screening_code": sha(Path(__file__).read_bytes()),
        "assignment": assignment_hash,
        "review": sha(json.dumps(log, separators=(",", ":")).encode()),
        "outcomes": dict(Counter(row[2] for row in log)),
        "domains": dict(Counter(chosen.values())),
    }
    emit(output / "lock.json", lock)
    return lock


def main():
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="Registered exclusion reasons: " + ", ".join(EXCLUSIONS),
    )
    modes = parser.add_subparsers(dest="command", required=True)
    for name in ("screen", "freeze"):
        cmd = modes.add_parser(name)
        cmd.add_argument("train", type=Path)
        cmd.add_argument("dev", type=Path)
        if name == "screen":
            cmd.add_argument("--assignment", type=Path)
            cmd.add_argument("--offset", type=int, default=0)
            cmd.add_argument("--limit", type=int, default=40)
        else:
            cmd.add_argument("assignment", type=Path)
            cmd.add_argument("output", type=Path)
    args = parser.parse_args()
    study = load(args.train, args.dev)
    if args.command == "screen":
        for item in screen(
            study, args.assignment, offset=args.offset, limit=args.limit
        ):
            print(json.dumps(item))
    else:
        print(json.dumps(freeze(study, args.assignment, args.output), sort_keys=True))


if __name__ == "__main__":
    main()
