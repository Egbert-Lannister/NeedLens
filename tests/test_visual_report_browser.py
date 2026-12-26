"""Offline visual report smoke test with a synthetic, already-authorized projection."""

import os
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import expect, sync_playwright
from test_agent_strategy_browser import browser_channel

import need2code
from need2code.research import approval, artifact_views, report_layout
from need2code.research.identity import bound_hash

OBJECTIVE = "门店交接班时，自动汇总异常订单能减少漏单吗？"
REPORT = """## 交接班的关键在于确认谁来跟进

晚班店员反馈，群聊中的异常订单容易被新消息淹没。也有门店通过纸质签字表明确责任人，现有样本不足以判断自动汇总能否降低漏单率。

## 建议做一次对照试验

邀请三家门店连续两周记录交接情况。对比现有流程与自动汇总的漏单数、处理时长和重复提醒次数，再由店长评估是否值得付费。
"""
PANELS = [
    ("decision", "callout", "full"),
    ("metrics", "metrics", "full"),
    ("gaps", "donut", "half"),
    ("roles", "columns", "half"),
    ("questions", "bars", "half"),
    ("sources", "donut", "half"),
    ("scopes", "table", "full"),
    ("observations", "quotes", "full"),
    ("opposition", "quotes", "full"),
    ("next_steps", "steps", "full"),
]


def synthetic_report():
    market = {"language": "zh", "region": "华东"}
    questions = [
        "哪些异常订单最容易在换班时遗漏？",
        "现有交接表能否让接班人及时跟进？",
        "店长愿意为自动提醒付费吗？",
    ]
    hypotheses = [
        {"id": f"h{i}", "question": text, "importance": "core"}
        for i, text in enumerate(questions)
    ]
    plan = {
        "objective": OBJECTIVE,
        "markets": [market],
        "hypotheses": hypotheses,
        "decisionFrame": {
            "options": [
                {"id": "defer", "action": "hold", "label": "暂缓投入"},
                {"id": "pilot", "action": "user_validation", "label": "门店试用"},
            ]
        },
    }
    materials = [
        {
            "id": f"doc-{i:02}",
            "sourceId": source,
            "kind": "page",
            "title": f"门店交接记录 {i + 1:02}",
        }
        for i, source in enumerate(
            ["问卷"] * 8 + ["知乎"] * 5 + ["门店访谈"] * 3 + ["小红书"] * 2
        )
    ]
    samples = [
        (0, "support", "退款消息容易被淹没", "一到晚高峰，退款申请就被群消息刷走了。"),
        (
            0,
            "support",
            "跨班次需要提醒",
            "外卖少送了一份餐，等我第二天回来才知道没人处理。",
        ),
        (
            1,
            "oppose",
            "缺少明确的接手人",
            "表格里有订单号，可我不知道上个班有没有给顾客回电话。",
        ),
        (1, "support", "纸质流程仍有效", "每班要签字，没处理完的单子会用红笔圈出来。"),
        (2, "context", "采购需要总部确认", "门店可以提需求，买软件要等总部批预算。"),
        (
            2,
            "oppose",
            "额外订阅意愿有限",
            "收银系统已经按年收费，再买一个提醒工具就不划算了。",
        ),
        (
            0,
            "oppose",
            "小店交接频率较低",
            "我们夫妻俩轮班，碰面说清楚就行，一天也没几笔退款。" * 12,
        ),
    ]
    # The last citation has an unbroken ID wider than a mobile evidence card.
    materials[len(samples) - 1]["id"] = bound_hash(samples[-1][-1])
    observations = [
        {
            **market,
            "ref": f"obs-{i}",
            "hypothesisId": f"h{question}",
            "statement": statement,
            "role": role,
            "limitations": ["单店自述，尚未核对订单流水。"],
            "citation": {"evidenceId": materials[i]["id"], "quote": quote},
        }
        for i, (question, role, statement, quote) in enumerate(samples)
    ]
    requirements = list(approval.gaps(plan))
    for i, gap in enumerate(requirements):
        answered = i % 7 < (6, 4, 2)[i // 7]
        gap["status"] = (
            "answered"
            if answered
            else "user_required"
            if gap["kind"] == "payment_behavior"
            else "open"
        )
        gap["reviewVerdict"] = "passed"
    result = {
        "sufficiency": "insufficient",
        "opportunity": "mixed",
        "inputSnapshot": {"evidence": materials, "observations": observations},
        "sourceStatuses": [],
        "createdAt": "2026-12-18T10:00:00Z",
        "gaps": requirements,
        "scopes": [
            {
                "hypothesis": hypothesis,
                "market": market,
                "optionId": "pilot",
                "reviewAccepted": True,
                "observations": observations[2 * i : 2 * i + 2],
                "sufficiency": "insufficient",
                "opportunity": opportunity,
            }
            for i, (hypothesis, opportunity) in enumerate(
                zip(hypotheses, ["promising", "mixed", "unknown"], strict=True)
            )
        ],
    }
    result["compileHash"] = bound_hash(result)
    layout = {
        "sections": [
            {"dataset": dataset, "chart": chart, "width": width}
            for dataset, chart, width in PANELS
        ]
    }
    record = report_layout.seal(plan, result, REPORT, 7, layout)
    return report_layout.render(plan, result, 7, record, english=False)


@pytest.mark.browser
@pytest.mark.parametrize("width", [1440, 390])
def test_chinese_visual_report(rf, monkeypatch, tmp_path, width):
    report = synthetic_report()
    detail = {
        "objective": OBJECTIVE,
        "research": {
            "revision": 7,
            "snapshotId": "sample",
            "visualReport": report,
            "artifacts": {"report": REPORT},
        },
    }
    monkeypatch.setattr(artifact_views.reads, "run_detail", lambda *args: detail)
    request = rf.get("/projects/demo/research/sample/artifacts/report")
    request.session = {"language": "zh"}
    request.user = SimpleNamespace(is_authenticated=True, pk="reader")
    response = artifact_views.reader(request, "demo", "sample", "report")
    assert response.status_code == 200
    base = "http://127.0.0.1:18744"
    static = Path(need2code.__file__).resolve().parent / "core" / "static"
    errors = []

    def respond(route):
        url = urlsplit(route.request.url)
        if route.request.url == base + request.path:
            route.fulfill(body=response.content, headers=dict(response.items()))
        elif url.netloc == "127.0.0.1:18744" and url.path.startswith("/static/"):
            asset = (static / url.path.removeprefix("/static/")).resolve()
            assert asset.is_relative_to(static) and asset.is_file()
            route.fulfill(path=asset)
        else:
            errors.append(route.request.url)
            route.abort()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel=browser_channel())
        try:
            page = browser.new_page(viewport={"width": width, "height": 960})
            page.route("**/*", respond)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(base + request.path)
            sheet = page.locator("[data-visual-report][data-origin=agent]")
            expect(sheet).to_be_visible()
            expect(sheet.locator("script, iframe, img")).to_have_count(0)
            assert page.locator("script[src]").evaluate_all(
                "scripts => scripts.every(s => new URL(s.src).origin === location.origin)"
            )
            expect(sheet.locator("[data-chart]")).to_have_count(len(PANELS))
            for panel in report["sections"]:
                node = sheet.locator(f'[data-dataset="{panel["dataset"]}"]')
                expect(node).to_have_attribute("data-chart", panel["chart"])
                text = node.inner_text()
                assert panel["title"] in text and panel["note"] in text
                for row in panel["rows"]:
                    if panel["chart"] == "callout":
                        assert row["action"] in text
                    else:
                        assert row["label"] in text
                    assert str(row["value"]) in text
                    for key in ("quote", "detail"):
                        if row.get(key):
                            if key == "quote" and len(row[key]) > 220:
                                assert row[key] not in text
                                expect(
                                    node.locator("details blockquote")
                                ).to_be_hidden()
                            else:
                                assert row[key] in text
            assert sheet.locator(".vr-ring").evaluate_all(
                "rings => rings.length === 2 && rings.every(n => getComputedStyle(n).backgroundImage.includes('conic-gradient'))"
            )
            first = sheet.locator("[data-dataset=gaps]").bounding_box()
            second = sheet.locator("[data-dataset=roles]").bounding_box()
            assert (first["y"] == second["y"]) == (width == 1440)
            output = Path(os.environ.get("NEED2CODE_READER_SCREENSHOTS", tmp_path))
            output.mkdir(parents=True, exist_ok=True)
            if width == 1440 and "NEED2CODE_READER_SCREENSHOTS" in os.environ:
                clip = sheet.bounding_box()
                clip["height"] = first["y"] + first["height"] - clip["y"] + 10
                page.screenshot(
                    path=str(output / "visual-report-preview.png"),
                    full_page=True,
                    clip=clip,
                )
            sheet.locator("summary").first.click()
            expect(sheet.locator("cite").first).to_be_visible()
            expect(sheet.locator("cite")).to_have_text(
                [
                    row["citation"]
                    for panel in report["sections"]
                    for row in panel["rows"]
                    if "citation" in row
                ]
            )
            expect(sheet.locator("details[open]")).to_contain_text("尚未核对订单流水")
            contrary = sheet.locator("[data-dataset=opposition] summary")
            expect(contrary).to_contain_text("查看完整引文")
            contrary.click()
            quote = sheet.locator("[data-dataset=opposition] blockquote")
            expect(quote).to_be_visible()
            assert quote.text_content() == next(
                panel["rows"][0]["quote"]
                for panel in report["sections"]
                if panel["dataset"] == "opposition"
            )
            expect(sheet.locator("cite").last).to_be_visible()
            page.locator('.vr-title a[href="#report-next_steps"]').click()
            expect(page.locator("#report-next_steps")).to_be_in_viewport()
            expect(page.locator("#report-text")).to_be_visible()
            expect(page.locator(".artifact-prose")).to_contain_text(
                "建议做一次对照试验"
            )
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert sheet.locator(
                "[data-chart], blockquote, details, td, th"
            ).evaluate_all(
                "nodes => nodes.every(n => n.scrollWidth <= n.clientWidth + 1)"
            )
            assert not errors
            contrary.click()
            page.screenshot(
                path=str(output / f"visual-report-zh-{width}.png"), full_page=True
            )
        finally:
            browser.close()
