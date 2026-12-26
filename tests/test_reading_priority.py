"""Passage ranking over the same source eligibility rules as actual research."""

from copy import deepcopy

from need2code.research import adaptive_reading, analysis, reading_priority
from need2code.research.identity import bound_hash


def plan(*questions, language="en"):
    return {
        "objective": " ".join(questions),
        "hypotheses": [
            {
                "id": f"h{i}",
                "importance": "supporting" if i else "core",
                "question": question,
            }
            for i, question in enumerate(questions)
        ],
        "markets": [{"language": language}],
        "sourceIds": ["web", "v2ex"],
    }


def original(key, text, *, project=False, **extra):
    return {
        "id": key,
        "text": text,
        "hypothesisIds": ["h0", "h1"],
        "language": "en",
        "kind": "manual" if project else "article",
        "sourceId": "manual" if project else "web",
        "method": "existing_project_import" if project else "builtin",
        "independentKey": key,
        **extra,
    }


def ranked(p, materials, **kwargs):
    units = list(analysis.all_works(p, materials))
    rows = reading_priority.rank(p, materials, units, **kwargs)
    assert {r["key"] for r in rows} <= {u["key"] for u in units}
    return rows


def test_eligibility_and_body_matches_precede_ranking():
    p = plan("How do researchers organize their saved articles?")
    materials = [
        original("lead", p["objective"], kind="search_snippet"),
        original("wrong-market", p["objective"], language="es"),
        original("unverified", p["objective"], metadata={"languageVerified": False}),
        original("unapproved", p["objective"], sourceId="github"),
        original("misleading-title", "Register here.", title=p["objective"]),
        original("navigation", "https://example.com/researchers/saved/articles"),
        original("off-topic", "We never go sailing in January."),
        original("body", "Researchers organize saved articles using folders."),
    ]
    assert [r["evidenceId"] for r in ranked(p, materials)] == ["body"]


def test_replay_has_no_eight_window_limit_and_never_reuses_a_selected_copy():
    p = plan("Do nurses lose medical notes?", "Do nurses keep digital copies?")
    materials = [
        original(str(i), f"Nurses lose medical notes during visit {i}.")
        for i in range(13)
    ] + [
        original(
            "duplicate", "   Ｎｕｒｓｅｓ   LOSE medical  notes during visit 0.   "
        ),
        original("digital", "Nurses keep digital copies of charts."),
    ]
    before = deepcopy(materials)
    units = list(analysis.all_works(p, materials))
    cache = reading_priority.features(p, materials, units)
    rows = ranked(p, materials)
    assert reading_priority.rank(p, materials, units, features=cache) == rows
    assert len(rows) == 14
    assert len({r["scope"] for r in rows[:2]}) == 2
    assert "duplicate" not in {r["evidenceId"] for r in rows}
    admitted = [r["key"] for r in rows[:5]]
    remaining = ranked(p, materials, admitted=admitted, features=cache)
    assert len(remaining) == 9
    assert not {r["evidenceId"] for r in remaining} & {
        r["evidenceId"] for r in rows[:5]
    }
    assert materials == before


def test_new_independent_sources_before_more_replies_from_same_thread():
    p = plan("How often do nurses lose medical notes?")
    materials = [
        original(
            "first", "Nurses lose medical notes during shifts.", independentKey="a"
        ),
        original("reply", "Nurses lose medical notes at night.", independentKey="a"),
        original("other", "Nurses lose medical notes on call.", independentKey="b"),
    ]
    rows = ranked(p, materials)
    assert [row["independentKey"] for row in rows] == ["a", "b", "a"]
    assert ranked(p, materials, admitted=[rows[0]["key"]])[0]["evidenceId"] == "other"


def test_covered_scope_keeps_genuine_contrasts_and_direct_feedback():
    p = plan("Do nurses lose medical notes after night shifts?")
    materials = [
        original("more", "Nurses lose medical notes after night shifts."),
        original(
            "contrast",
            "Nurses never lose medical notes after night shifts at this hospital.",
        ),
        original(
            "disclaimer",
            "Nurses lose medical notes after night shifts. Never use this site.",
        ),
        original("short", "My chart vanished.", project=True),
    ]
    scope = bound_hash({"hypothesis": p["hypotheses"][0], "market": p["markets"][0]})
    rows = ranked(p, materials, sufficient={scope})
    assert {r["evidenceId"] for r in rows} == {"contrast", "short"}
    assert [r["evidenceId"] for r in rows if r["counter"]] == ["contrast"]


def test_chinese_feedback_balanced_with_external_originals_and_weak_negation():
    p = plan("门店换班时，自动汇总异常订单能减少漏单吗？", language="zh")
    p["objective"] += "请基于材料给出建议和依据。"
    samples = [
        "我们在纸质交班表上圈出未完成的单子，接班人逐条签字，最近一个月没有漏单。",
        "接班时我得逐条翻聊天记录找没送到的外卖，每天要花二十分钟。",
        "一到晚高峰，退款申请就被群消息刷走了。上周有两笔直到第二天才被发现。",
        "门店交接规范要求每笔退款标注负责人、预计处理时间和回访结果。",
    ]
    materials = (
        [
            original(str(i), t, language="zh", project=True)
            for i, t in enumerate(samples)
        ]
        + [
            original(f"web{i}", f"门店换班汇总异常订单，漏单案例{i}", language="zh")
            for i in range(12)
        ]
        + [
            original(
                "opposing",
                "门店换班后，自动汇总异常订单并没有减少漏单。",
                language="zh",
            ),
            original("weak", "有没有自己开门店的朋友，求建议和依据。", language="zh"),
        ]
    )
    rows = ranked(p, materials)
    assert sum(r["project"] for r in rows[: 2 * len(samples)]) == len(samples)
    assert [r["evidenceId"] for r in rows if r["counter"]] == ["opposing"]
    assert all(r["score"] < 30 for r in rows if r["evidenceId"] == "weak")
    assert next(r for r in rows if not r["project"])["counter"]
    assert all(0 <= r["score"] <= 100 for r in rows)


def test_second_question_and_scope_constraints_are_retained():
    p = plan("夜班护士如何交接病历？", "化验室如何核验样品标签？", language="zh")
    p["objective"] += "限于上海。"
    items = [
        original("generic", "化验室样品。", language="zh"),
        original("specific", "上海化验室样品。", language="zh"),
    ]
    rows = ranked(p, items)
    assert rows[0]["evidenceId"] == "specific"
    assert rows[0]["scope"] == bound_hash(
        {"hypothesis": p["hypotheses"][1], "market": p["markets"][0]}
    )
    assert rows[0]["score"] > rows[1]["score"]


def test_relevant_late_window_wins_without_rewriting_its_offsets():
    p = plan("Do nurses lose medical notes during night shifts?")
    text = "🪴 archiving. " * 340 + "Nurses lose medical notes during night shifts."
    materials = [original("long", text)]
    units = list(analysis.all_works(p, materials))
    assert len(units) > 1
    before = deepcopy(units)
    rows = reading_priority.rank(p, materials, units)
    assert [row["key"] for row in rows] == [units[-1]["key"]]
    assert before == units


def test_covered_chinese_question_drops_unrelated_forum_negation():
    p = plan("值班人员换班交接时，异常订单汇总能减少门店漏单吗？", language="zh")
    materials = [
        original(
            "weak", "有没有自己开门店卖手机的？门店经营人员如何招聘？", language="zh"
        ),
        original(
            "strong", "换班交接使用异常订单汇总后，门店漏单反而增加。", language="zh"
        ),
    ]
    scope = bound_hash({"hypothesis": p["hypotheses"][0], "market": p["markets"][0]})
    rows = ranked(p, materials, sufficient={scope})
    assert [row["evidenceId"] for row in rows] == ["strong"]


def test_covered_scope_still_seeks_required_verified_feedback():
    p = plan("Do nurses lose medical notes?")
    p["hypotheses"][0]["requiresDirectFeedback"] = True
    scope = bound_hash({"hypothesis": p["hypotheses"][0], "market": p["markets"][0]})
    materials = [
        original("product", "Nurses lose medical notes after late shifts."),
        original(
            "direct",
            "I lose medical notes on duty.",
            metadata={"directFeedbackVerified": True},
        ),
    ]
    rows = ranked(p, materials, sufficient={scope})
    assert [r["evidenceId"] for r in rows] == ["direct"]
    assert rows[0]["reason"] == "required_direct_feedback"
    assert not ranked(p, materials, sufficient={scope}, feedback_seen={scope})


def test_conflict_extends_reading_but_an_uncovered_question_prevents_saturation():
    p = plan("Do nurses lose medical notes?", "How do doctors use labels?")
    materials = [
        original(
            str(i), f"Nurses lose medical notes during visit {i}.", hypothesisIds=["h0"]
        )
        for i in range(6)
    ]
    units = list(analysis.all_works(p, materials))
    checkpoints = [{"capacity": 20, "outcomes": []}]
    for role in ("support", "oppose", "support"):
        keys, _, detail = adaptive_reading.select(
            p, materials, units, checkpoints, None, None
        )
        assert not detail["stopReason"]
        assert len(keys) == len(checkpoints)
        checkpoints.append(
            {
                "capacity": 20,
                "outcomes": [{"roles": [role], "claimHash": bound_hash(keys)}],
            }
        )
    keys, _, detail = adaptive_reading.select(
        p, materials, units, checkpoints, None, None
    )
    assert len(keys) == 3
    assert detail["stopReason"] == "candidates_exhausted"
