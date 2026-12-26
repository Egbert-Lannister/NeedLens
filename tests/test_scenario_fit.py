"""The same workflow can occur in unrelated settings. Compare at fixed inputs."""

from copy import deepcopy
from types import SimpleNamespace

from django.template.loader import render_to_string
from test_focused_reading import replay
from test_reading_priority import original, plan

from need2code.research import adaptive_reading, analysis, report_layout


def _audience_plan():
    p = plan("Do hospital renewal reminders prevent overdue loans?")
    p["targetUsers"] = "hospital staff sending renewal reminders"
    p["tasks"] = [
        {
            "query": "hospital renewal reminders",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "renewal reminders"},
        }
    ]
    return p


def test_repeated_subject_and_unrelated_denial_do_not_establish_population():
    p = _audience_plan()
    docs = [
        original(
            "bank",
            "Bank renewal reminders prevent overdue loans. "
            "Renewal reminders have no color. Staff check supplies.",
            title="Renewal reminders for overdue loans",
        )
    ]
    old, _, _ = adaptive_reading.select(
        p,
        docs,
        list(analysis.all_works(p, docs)),
        [{"capacity": 8, "outcomes": []}],
        None,
        None,
        selection="adaptive-evidence-v8",
    )
    assert old
    selected, reasons, _ = replay(p, docs)
    assert not selected
    assert reasons["bank"] == "outside_audience"


def test_subject_fallback_protects_local_actor_counterevidence_and_measurements():
    p = _audience_plan()
    for text in (
        "Staff send renewal reminders to prevent overdue loans.",
        "Renewal reminders did not prevent overdue loans.",
        "In the control group 20 of 100 renewal reminders concerned overdue loans.",
        "I tested renewal reminders to prevent overdue loans.",
    ):
        doc = original("doc", text, title="Renewal reminders for overdue loans")
        assert replay(p, [doc])[0] == ["doc"]


def test_distinct_numbered_changes_cannot_jointly_supply_a_control():
    p = _audience_plan()
    unrelated = original(
        "list",
        "1. Hospital staff: enable renewal before noon. "
        "2. Pharmacy: configure reminders. "
        "3. Suppliers: record overdue loans.",
        title="Hospital software updates",
    )
    linked = original(
        "rule",
        "1. Hospital staff: enable renewal reminders before noon. "
        "2. Pharmacy: select opening hours. "
        "3. Suppliers: record overdue loans.",
        title="Hospital software updates",
    )
    assert replay(p, [unrelated])[0] == []
    assert replay(p, [linked])[0] == ["rule"]


def test_same_setting_and_explicit_control_outrank_general_background():
    p = _audience_plan()
    intro = "Hospital staff use renewal reminders to prevent overdue loans. "
    docs = [
        original("overview", intro + "Introduction."),
        original("rule", intro + "Configure the reminders before renewal."),
    ]
    assert replay(p, docs, room=1)[0] == ["rule"]


def test_full_query_word_survives_an_incidental_population_fragment():
    p = plan("书店定期盘点能减少错架吗？", language="zh")
    p["targetUsers"] = "中文市场中有理货任务的书店主管"
    p["hypotheses"][0]["question"] = "在中文市场书店定期盘点是否减少错架？"
    p["tasks"] = [
        {
            "query": "书店 盘点 错架",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "书店 盘点 错架"},
        }
    ]
    docs = [
        original(
            "rule",
            "书店在盘点时逐项核对未完成的上架记录。",
            title="书店如何减少错架？",
            language="zh",
        ),
        original(
            "stray",
            "库房盘点时逐项核对未完成的入库记录，减少错架。",
            language="zh",
        ),
    ]
    old, _, _ = adaptive_reading.select(
        p,
        docs,
        list(analysis.all_works(p, docs)),
        [{"capacity": 8, "outcomes": []}],
        None,
        None,
        selection="adaptive-evidence-v9",
    )
    assert not old
    assert replay(p, docs)[0] == ["rule"]


def test_specific_record_check_takes_precedence_over_topic_overlap():
    p = _audience_plan()
    common = "Hospital staff use renewal reminders to prevent overdue loans. "
    docs = [
        original("intro", common, title="Hospital renewal reminders"),
        original(
            "rule",
            common + "Verify pending renewal reminders before closing.",
            title="Hospital renewal reminders",
        ),
    ]
    assert replay(p, docs, room=1)[0] == ["rule"]


def test_product_walkthrough_requires_the_named_operation_in_the_original():
    p = _audience_plan()

    def item(key, body, host="news.lumina.org", title="Renewal reminders | Lumina"):
        return original(key, body, title=title, url=f"https://{host}/blog/updates")

    step = "Use Lumina to review pending renewal reminders before closing."
    docs = [
        item("rule", step),
        item("host", step, "lumina.publisher.org"),
        item("fragment", step, title="Renewal | Lumina"),
        item("mention", "Lumina renewal reminders. Review staff assignments."),
        item("none", "Review pending renewal reminders."),
        item("invalid", step, "lumina.invalid"),
    ]
    assert replay(p, docs)[0] == ["rule"]
    assert replay(p, docs[1:])[0] == []


def test_generic_audience_word_in_a_manual_does_not_establish_a_setting():
    p = plan("Can hospital notices reduce missed appointments?")
    p["targetUsers"] = "hospital administrators using a workflow"
    unrelated = original(
        "guide",
        "Salon workflow. Notices reduce missed appointments. Select appointments.",
        url="https://docs.publisher.org/scheduling",
    )
    units = list(analysis.all_works(p, [unrelated]))
    old, _, _ = adaptive_reading.select(
        p,
        [unrelated],
        units,
        [{"capacity": 8, "outcomes": []}],
        None,
        None,
        selection="adaptive-evidence-v5",
    )
    assert old
    assert not replay(p, [unrelated])[0]


def test_complementary_operational_controls_survive_overlapping_topic_terms():
    p = plan("Can hospital notices reduce missed appointments?")
    p["targetUsers"] = "hospital staff"
    common = "Hospital notices reduce missed appointments. "
    guide = original(
        "controls",
        common + "Select default notices before a deadline.",
        url="https://help.vendor.org/settings",
    )
    audit = original(
        "audit",
        common + "Verify the assigned status for each mismatch.",
        title="Troubleshooting errors",
    )
    docs = [
        original("note", common + "General advice."),
        original("copy", common + "General advice."),
        guide,
        audit,
        original(
            "generic", "Parking authorization. Select a new status.", title=common
        ),
    ]
    before = deepcopy(docs)
    selected, _, _ = replay(p, docs)
    assert {"controls", "audit"} <= set(selected)
    assert len(set(selected) & {"note", "copy"}) <= 1
    assert "generic" not in selected
    assert docs == before


def test_verified_report_route_table_is_localized_and_never_uses_private_body():
    plan_data = {"hypotheses": [{"id": "a", "question": "Check"}]}
    scope = {"hypothesisId": "a", "market": {"language": "zh", "region": "CN"}}
    src = {
        "evidence": [
            {
                "id": "feedback001",
                "sourceId": "manual",
                "kind": "manual",
                "title": "private title",
                "text": "private material",
            },
            {
                "id": "lead",
                "sourceId": "web",
                "kind": "search_snippet",
                "title": "lead title",
            },
            {"id": "abc", "sourceId": "web", "kind": "article", "title": "<unsafe>"},
        ],
        "analysisAdmission": {
            "scopes": [scope],
            "units": [
                {**scope, "evidenceId": "feedback001", "key": "w", "admitted": True}
            ],
        },
        "processedKeys": ["w"],
    }
    for lang in ("en", "zh"):
        view = report_layout._route_table(
            plan_data, {"inputSnapshot": src, "reviews": {}}, english=lang == "en"
        )
        assert len(view["rows"]) == 2
        assert (view["read"], view["eligible"], view["outside"]) == (1, 1, 1)
        data = {"request": SimpleNamespace(session={"language": lang}), "routes": view}
        html = render_to_string("research/material_routes.html", data)
        assert "feedback" in html and "&lt;unsafe&gt;" in html
        assert "private" not in html and "lead title" not in html
        assert "1 / 1" in html
        assert (
            "outside all question scopes" if lang == "en" else "不在任何问题"
        ) in html
        assert ("No claim" if lang == "en" else "无提取结果") in html
        assert ("Out of scope" if lang == "en" else "范围外") in html
