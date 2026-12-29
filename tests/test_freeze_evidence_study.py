"""Purely synthetic tests. No benchmark data or operator configuration is loaded."""

import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from scripts import freeze_evidence_study as study


def item(index, host="www.news.example"):
    return {
        "claim": f"The city n{index} added rail{index} under policy{index} during year{index}",
        "claim_date": "2-3-2021",
        "location_ISO_code": "XY",
        "speaker": "Source",
        "label": "HIDDEN_LABEL",
        "justification": "HIDDEN_REASON",
        "fact_checking_article": f"https://{host}/HIDDEN_LINK/{index}",
    }


def write(path, data):
    path.write_text(json.dumps(data), encoding="utf8")
    return study.sha(path.read_bytes())


class EvidenceStudyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.train = root / "candidates.json"
        self.dev = root / "excluded.json"
        self.assignment = root / "review.json"
        self.output = root / "pack"
        protocol = root / "recipe.json"
        replace = patch.object(study, "PROTOCOL", protocol)
        replace.start()
        self.addCleanup(replace.stop)
        self.domains = ["one", "two", "three", "four", "five"]
        self.recipe = {
            "protocol": "public-claim-abc-v3",
            "seed": "synthetic",
            "domains": self.domains,
            "per_domain": 10,
            "budget": {"actions": 34},
            "enforce": {"no_retries": True},
        }
        self.items = [item(i) for i in range(60)]
        self.excluded = [item(i, "www.excluded.example") for i in range(60, 64)]
        self.order = sorted(
            range(60), key=lambda i: study.sha(f"synthetic/{i}".encode())
        )

    def register(self):
        self.recipe["sha256"] = write(self.train, self.items)
        self.recipe["exclude_dev_sha256"] = write(self.dev, self.excluded)
        write(study.PROTOCOL, self.recipe)
        return study.load(self.train, self.dev)

    def test_verify_both_hashes_before_decoding(self):
        for path in (self.dev, self.train):
            self.register()
            path.write_bytes(b"not even JSON")
            with self.assertRaisesRegex(ValueError, "digest"):
                study.load(self.train, self.dev)

    def test_screen_only_claim_and_index_in_seed_order(self):
        data = self.register()
        page = study.screen(data, offset=3, limit=6)
        self.assertEqual(
            page,
            [{"index": i, "claim": self.items[i]["claim"]} for i in self.order[3:9]],
        )
        out = io.StringIO()
        args = [
            "freeze",
            "screen",
            str(self.train),
            str(self.dev),
            "--offset",
            "3",
            "--limit",
            "6",
        ]
        with patch.object(sys, "argv", args), redirect_stdout(out):
            study.main()
        self.assertEqual([json.loads(s) for s in out.getvalue().splitlines()], page)
        self.assertNotIn("HIDDEN", out.getvalue())
        write(self.assignment, {str(i): "one" for i in self.order[:3]})
        self.assertEqual(study.screen(data, self.assignment, limit=6), page)
        for offset, limit in [(-1, 10), (0, 0), (1, -1)]:
            with self.assertRaisesRegex(ValueError, "bounds"):
                study.screen(data, offset=offset, limit=limit)

    def test_filter_before_paginating_and_compare_with_all_development_claims(self):
        a, b, c, d, e, f, g, h, i, j = self.order[:10]
        self.items[a]["claim"] = self.excluded[-1]["claim"].upper() + "!"
        self.items[b]["claim"] = "too short"
        self.items[c]["claim_date"] = None
        self.items[d]["claim_date"] = "31-2-2021"
        self.items[e]["claim"] = "x " * 46
        self.items[f]["claim"] += " https://www.example.com/title"
        self.items[g]["claim"] = self.excluded[0]["claim"].replace("city", "town")
        self.items[h]["claim"] = "A joint committee counted seventeen counties in June"
        self.items[i]["claim"] = (
            self.items[h]["claim"].lower() + " at a press conference"
        )
        self.items[j]["claim"] = (
            "A council issued public safety warnings about rainfall " + "x " * 37
        )
        self.assertEqual(
            [x["index"] for x in study.screen(self.register(), limit=2)], [h, j]
        )

    def test_fail_before_writing_on_skip_unknown_or_incomplete(self):
        data = self.register()
        i, j = map(str, self.order[:2])
        for decisions in (
            {j: "one"},
            {i: "six"},
            {i: "exclude:true"},
            {i: {"exclude": "reason"}},
            {i: {"exclude": "private", "label": "anything"}},
            {i: False},
            {i: "one"},
            {"-1": "one"},
            [i, j],
        ):
            write(self.assignment, decisions)
            with self.assertRaises(ValueError):
                study.freeze(data, self.assignment, self.output)
            self.assertFalse(self.output.exists())
        self.assignment.write_text('{"7": "one", "7": "two"}', encoding="utf8")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            study.screen(data, self.assignment)

    def test_freeze_private_review_and_uniform_quarantine(self):
        self.items[self.order[-1]]["fact_checking_article"] = (
            "https://web.archive.org/web/20200101/https://www.unselected.example/story"
        )
        data = self.register()
        review = {
            str(self.order[0]): "exclude:language",
            str(self.order[1]): {"exclude": "duplicate"},
        }
        review.update({str(self.order[2]): "one"})
        review.update(
            {str(i): self.domains[k // 10] for k, i in enumerate(self.order[3:53])}
        )
        # JSON key order cannot select a different first ten in a full stratum.
        original = write(self.assignment, dict(reversed(review.items())))
        lock = study.freeze(data, self.assignment, self.output)
        self.assertEqual(lock["assignment"], original)
        self.assertEqual(lock["domains"], dict.fromkeys(self.domains, 10))
        self.assertEqual(
            lock["outcomes"], {"selected": 50, "excluded": 2, "quota_full": 1}
        )
        self.assertEqual(study.screen(data, self.assignment), [])
        for name, key in (
            ("questions", "questions"),
            ("pilot", "pilot"),
            ("sealed", "key"),
        ):
            self.assertEqual(
                lock[key], study.sha((self.output / f"{name}.json").read_bytes())
            )
        raw = (self.output / "questions.json").read_text(encoding="utf8")
        public = json.loads(raw)
        pilot = json.loads((self.output / "pilot.json").read_bytes())
        key = json.loads((self.output / "sealed.json").read_bytes())
        self.assertEqual(public["blocked"], pilot["blocked"])
        self.assertLessEqual(
            {"excluded.example", "unselected.example", "news.example", "archive.org"},
            set(public["blocked"]),
        )
        self.assertEqual(
            [c["id"] for c in pilot["cases"]], [f"dev-{i}" for i in range(4)]
        )
        self.assertNotIn("HIDDEN", raw)
        self.assertNotIn("exclude:", raw)
        self.assertNotIn("domain", raw)
        self.assertNotIn("review", raw)
        self.assertNotIn("index", raw)
        self.assertEqual(len(key), 50)
        self.assertNotIn(self.order[12], {r["index"] for r in key.values()})
        for c in public["cases"]:
            self.assertEqual(c["id"], study.sha(c["input"]["claim"].encode())[:12])
            self.assertEqual(c["input"], study.public_claim(key[c["id"]]["gold"]))
        with self.assertRaises(FileExistsError):
            study.freeze(data, self.assignment, self.output)
        review[str(self.order[53])] = "one"
        write(self.assignment, review)
        with self.assertRaisesRegex(ValueError, "Extra"):
            study.screen(data, self.assignment)
