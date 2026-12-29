"""Focused reading decides from scope and verified outcomes without model calls."""

from copy import deepcopy

import pytest
from test_reading_priority import original, plan

from need2code.research import adaptive_reading, analysis, delivery_policy


def replay(p, docs, roles=None, room=40, *, profile=delivery_policy.FOCUSED):
    units = list(analysis.all_works(p, docs))
    ids = {v["key"]: v["evidenceId"] for v in units}
    checks = [{"capacity": room, "outcomes": []}]
    while True:
        keys, reasons, report = adaptive_reading.select(
            p, docs, units, checks, None, None, selection=profile
        )
        if report["stopReason"]:
            return (
                [ids[k] for k in keys],
                {ids[k]: v for k, v in reasons.items()},
                report,
            )
        selected = report["rounds"][-1]["keys"]
        checks.append(
            {
                "capacity": room - len(keys),
                "outcomes": [
                    {
                        "roles": (roles or {}).get(ids[k], ["context"]),
                        "claimHash": "a" * 64,
                    }
                    for k in selected
                ],
            }
        )


def test_long_background_requires_local_novelty_after_verified_context():
    p = plan("Do library renewal notices reduce overdue loans for students?")
    p["targetUsers"] = "library students"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "library renewal notices",
            "searchPivot": {"focus": "renewal notices"},
        }
    ]
    first = original(
        "settings",
        "Library renewal notices. Select renewal under settings before the deadline.",
        url="https://docs.lending.org/manual/renewal",
        title="Library renewal notices manual",
    )
    local = original("local", "Library renewal notices.", project=True)
    text = (
        "Library students choose renewal for overdue loans. Notices are a topic. "
        + "General introduction. " * 48
    )
    broad = original(
        "broad",
        text,
        url="https://blog.lending.org/articles/1",
        title="Library renewal",
    )
    docs = [first, local, broad]
    assert "broad" in replay(p, docs, profile="adaptive-evidence-v11")[0]
    selected, reasons, _ = replay(p, docs)
    assert set(selected) == {"local", "settings"}
    assert reasons["broad"] == "low_information_gain"
    assert "broad" in replay(p, [broad])[0]
    assert "broad" in replay(p, docs, roles={"settings": []})[0]
    for detail in (
        "Library students choose renewal notices for overdue loans.",
        "The baseline for the control group was 12%.",
        "We encountered overdue loans.",
        "Library notices did not reduce overdue loans.",
    ):
        changed = {**broad, "text": text + detail}
        assert "broad" in replay(p, [first, local, changed])[0]


def test_scoped_manual_without_audience_needs_two_distinct_local_facets():
    p = plan("Do library renewal notices reduce overdue loans?")
    p["targetUsers"] = "library visitors"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "Archivist renewal notices limits",
            "searchPivot": {
                "focus": "renewal notices limits",
                "publisher": "Archivist",
            },
        },
    ]

    def page(key, body, path="/kb/34"):
        return original(
            key,
            body,
            title="Archivist renewal settings",
            url="https://blog.archivist.org" + path,
        )

    useful = "For overdue loans, enable notices before renewal."
    docs = [
        page("manual", useful),
        page("stray", "Renewal of overdue loans must be enabled before a deadline."),
        page("query", useful + " Extra details.", "/posts/1?next=/kb/"),
        page(
            "split",
            "Enable renewal before expiry of overdue loans."
            + " Notes." * 80
            + "Notices.",
        ),
    ]
    assert replay(p, docs)[0] == ["manual"]
    p["tasks"][0]["hypothesisIds"] = ["h1"]
    assert not replay(p, docs)[0]


def test_knowledge_base_chinese_action_is_relevant_only_with_local_constraints():
    p = plan("实验室的预约提示可以减少爽约吗？", language="zh")
    p["targetUsers"] = "实验室技术人员"
    p["tasks"] = [
        {
            "hypothesisIds": ["h0"],
            "query": "明镜 预约提示 取消 冻结",
            "searchPivot": {"focus": "预约提示 取消 冻结", "publisher": "明镜"},
        }
    ]
    docs = [
        original(
            key,
            body,
            title="明镜如何设置预约提示",
            language="zh",
            url="https://blog.mingjing.org/kb/" + key,
        )
        for key, body in [
            ("manual", "启用预约提示，冻结期间不能取消。"),
            ("single", "启用预约提示，预约提示只能配置一次。"),
            ("mention", "预约提示和取消是两个词语。"),
        ]
    ]
    assert replay(p, docs)[0] == ["manual"]


def test_distinguish_shared_event_from_population_and_protect_counterexamples():
    p = plan("Do library renewal reminders reduce overdue loans?")
    p["targetUsers"] = "library visitors"
    docs = [
        original("wrong", "Insurance renewal reminders reduce overdue loans."),
        original(
            "fiction",
            "Library renewal reminders reduce overdue loans.",
            title="Sample essays",
        ),
        original(
            "unrelated",
            "This is a menu and a cookie notice.",
            title="Library renewal reminders",
        ),
        original("one", "Library renewal reminders reduce overdue loans in branch A."),
        original("two", "Library renewal reminders reduce overdue loans in branch B."),
        original("contra", "Library renewal reminders did not reduce overdue loans."),
    ]
    keep = deepcopy(docs)
    selected, reasons, _ = replay(p, docs)
    assert "contra" in selected
    assert len(set(selected) & {"one", "two"}) == 1
    assert set(selected) <= {"one", "two", "contra"}
    assert reasons["wrong"] == "outside_audience"
    assert reasons["fiction"] == "illustration_only"
    assert keep == docs


def test_shared_task_in_audience_does_not_qualify_a_different_industry():
    p = plan("Can hospital reminders reduce missed appointments?")
    p["targetUsers"] = "hospital staff sending appointment reminders"
    p["tasks"] = [
        {
            "query": "hospital reminders appointments",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "reminders appointments"},
        }
    ]
    docs = [
        original("salon", "Salon reminders reduce missed appointments."),
        original("clinic", "Hospital reminders reduce missed appointments."),
        original(
            "menu",
            "Hospital appointments\n" + "[reminders](https://library.org/items)\n" * 8,
        ),
    ]
    keep, reasons, _ = replay(p, docs)
    assert keep == ["clinic"]
    assert reasons["salon"] == "outside_audience"
    assert reasons["menu"] == "navigation_only"


def test_independent_confirmation_and_missing_detail_are_not_duplicates():
    p = plan("Do renewal reminders reduce overdue loans at libraries?")
    docs = [
        original(
            str(i),
            f"Renewal reminders reduce overdue loans at libraries in district {i}.",
        )
        for i in range(3)
    ]
    context, _, _ = replay(p, docs)
    assert len(context) == 1
    confirmation, _, report = replay(
        p, docs, roles={str(i): ["support"] for i in range(3)}
    )
    assert len(confirmation) == 2
    assert report["stopReason"] == "evidence_sufficient"
    docs.append(
        original(
            "trial",
            "Renewal reminders at libraries. In the control group 30 of 100 overdue loans required two notices.",
        )
    )
    assert "trial" in replay(p, docs)[0]


def test_illustrative_material_is_eligible_when_it_is_the_research_subject():
    docs = [
        original(
            "example",
            "研究生申请简历写作范文包含项目日期与参与角色。",
            language="zh",
            title="简历范文",
        )
    ]
    assert replay(plan("研究生申请简历范文如何描述参与角色？", language="zh"), docs)[
        0
    ] == ["example"]
    assert not replay(plan("研究生申请项目时如何明确参与角色？", language="zh"), docs)[
        0
    ]


def test_specific_original_experience_can_exceed_eight_without_changing_budget():
    p = plan("Do volunteers encounter access errors during library registration?")
    docs = [
        original(
            str(i),
            f"I encountered access errors during library registration for volunteers at branch {i}.",
        )
        for i in range(11)
    ]
    assert len(replay(p, docs)[0]) == 11
    selected, _, report = replay(p, docs, room=4)
    assert len(selected) == 4
    assert report["stopReason"] == "budget_reserved"


@pytest.mark.parametrize(
    "irrelevant", ["research methods", "about evidence", "how to use"]
)
def test_repeated_instructions_and_title_do_not_supply_a_topic(irrelevant):
    p = plan("Can automated irrigation reduce orchard drought?")
    docs = [original("nav", irrelevant * 20, title=p["objective"])]
    assert not replay(p, docs)[0]


def test_reference_site_alone_cannot_turn_shared_workflow_into_subject_match():
    p = plan("Do library renewal reminders prevent late returns?")
    p["targetUsers"] = "library staff sending renewal reminders"
    p["tasks"] = [
        {
            "query": "library reminders late returns",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "renewal reminders"},
        }
    ]
    off_topic = original(
        "wrong",
        "Insurance staff send renewal reminders to new drivers.",
        url="https://docs.publisher.org/renewal",
    )
    relevant = original(
        "manual",
        "Staff send renewal reminders to prevent late returns of borrowed books.",
        url="https://docs.publisher.org/loans",
    )
    assert replay(p, [off_topic])[0] == []
    keep, _, _ = replay(p, [off_topic, relevant])
    assert keep == ["manual"]
    units = list(analysis.all_works(p, [off_topic]))
    keys, _, _ = adaptive_reading.select(
        p,
        [off_topic],
        units,
        [{"capacity": 20, "outcomes": []}],
        None,
        None,
        selection="adaptive-evidence-v3",
    )
    assert keys  # Historical admissions retain their original policy.


def test_reference_material_cannot_borrow_actor_from_distant_paragraph():
    p = plan("Do library renewal reminders prevent late returns?")
    p["targetUsers"] = "library staff"
    text = "Staff directory. " + "Local notices. " * 30
    text += "Insurance renewal reminders prevent late returns."
    doc = original("mixed", text, url="https://docs.publisher.org/renewal")
    assert replay(p, [doc])[0] == []


def test_audience_in_a_pivot_is_still_a_subject_when_the_passage_confirms_it():
    p = plan("Can library notices prevent overdue loans?")
    p["targetUsers"] = "library members and university administrators"
    p["tasks"] = [
        {
            "query": "university library notices",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "library notices"},
        }
    ]
    docs = [
        original(
            "primary",
            "Library members return overdue loans after receiving notices.",
            title="Library overdue loans policy",
        ),
        original(
            "generic",
            "Banking notices prevent overdue loans. Library locations are listed below.",
            title="Library locations",
        ),
        original(
            "remote",
            "Library " + "collection catalogue. " * 24 + "Prevent overdue loans.",
            title="Library loans",
        ),
    ]
    assert replay(p, docs)[0] == ["primary"]
    assert not replay(p, docs[1:])[0]
    keys, _, _ = adaptive_reading.select(
        p,
        docs,
        list(analysis.all_works(p, docs)),
        [{"capacity": 20, "outcomes": []}],
        None,
        None,
        selection="adaptive-evidence-v4",
    )
    assert not keys
