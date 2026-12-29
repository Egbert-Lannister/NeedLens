"""Exercise a real Agent run and its saved report through the local ASGI UI."""

import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar
from urllib.parse import urlsplit

import fixture_model
import httpx
import pytest
from playwright.sync_api import expect, sync_playwright
from test_agent_strategy_browser import browser_channel

from need2code.acceptance import test_environment as isolated_environment

OBJECTIVE = "门店换班时，自动汇总异常订单能减少漏单吗？仅研究中文市场。"
QUESTION = "为交接班生成待办清单，能否减少异常订单遗漏？"
RECORDS = {
    "一到晚高峰，退款申请就被群消息刷走了。上周有两笔直到第二天才被发现。": (
        "support",
        "晚高峰的退款申请容易遗漏",
    ),
    "接班时我得逐条翻聊天记录找没送到的外卖，每天要花二十分钟。": (
        "support",
        "手动查找未送达的订单需要时间",
    ),
    "我们在纸质交班表上圈出未完成的单子，接班人逐条签字，最近一个月没有漏单。": (
        "oppose",
        "签字交接也能防止遗漏",
    ),
    "门店交接规范要求每笔退款标注负责人、预计处理时间和回访结果。": (
        "context",
        "门店已有交接规范",
    ),
}
PANELS = [
    ("decision", "callout", "full"),
    ("metrics", "metrics", "full"),
    ("gaps", "donut", "half"),
    ("roles", "columns", "half"),
    ("observations", "quotes", "full"),
    ("sources", "bars", "half"),
    ("next_steps", "steps", "half"),
]


def answer(request):
    payload = json.loads(request["messages"][1]["content"])
    if "availableDatasets" in payload:
        return {
            "sections": [
                {"dataset": key, "chart": chart, "width": width}
                for key, chart, width in PANELS
            ]
        }
    reply = fixture_answer(request)
    if "candidate_id" in reply:
        reply["summary"] = "核对已获授权的交接记录，保留与假设相反的情况。"
    elif "plan" in reply:
        plan = reply["plan"]
        plan["hypotheses"][0].update(question=QUESTION, requiresDirectFeedback=False)
        plan.update(
            targetUsers="需要早晚班轮换的餐饮门店店长和值班员工",
            assumptions=["本次只分析项目内已保存的交接记录，不推断其他门店的情况。"],
        )
        frame = plan["decisionFrame"]
        frame.update(
            question=QUESTION,
            scope="中文餐饮门店交接记录",
            investmentLimit="先做小范围试用",
        )
        frame["options"][0]["label"] = "用交接清单做一次小范围验证"
        frame["options"][1]["label"] = "暂缓投入"
    elif "claims" in reply:
        quote = payload["passages"][0]["quote"]
        role, statement = RECORDS[quote]
        reply["claims"][0].update(
            semanticKey=statement,
            statement=statement,
            stance=role,
            limitations=["样本仅来自单个门店。"],
        )
    elif "citations" in reply:
        role, statement = RECORDS[payload["claim"]["citations"][0]["quote"]]
        checked = reply["citations"][0]
        if "effectiveRole" in checked:
            checked.update(effectiveRole=role, reason="引文与原始记录一致。")
        else:
            checked.update(
                role=role,
                groundedStatement=statement,
                limitations=["单店记录，尚未核实完整订单流水。"],
                reason="仅限所描述的交接场景。",
            )
    elif "judgments" in reply:
        observations = {item["ref"]: item for item in payload["observations"]}
        for gap, item in zip(payload["requiredGaps"], reply["judgments"], strict=True):
            if payload.get("draft"):
                refs = next(
                    j["observationRefs"]
                    for j in payload["draft"]["judgments"]
                    if j["gapId"] == gap["id"]
                )
                item["witnesses"] = [
                    {"ref": ref, "text": quote, "start": 0, "end": len(quote)}
                    for ref in refs
                    for quote in [observations[ref]["citation"]["quote"]]
                ]
                item["reason"] = "引文支持所述范围，保留未解答的问题。"
                continue
            roles = {
                "audience": ["support", "context"],
                "pain_intensity": ["support"],
                "counterevidence": ["oppose"],
                "alternatives": ["oppose", "context"],
            }.get(gap["kind"], [])
            item["observationRefs"] = [
                ref for ref, obs in observations.items() if obs["role"] in roles
            ]
            item["status"] = (
                "answered"
                if roles
                else "user_required"
                if gap["kind"] == "payment_behavior"
                else "open"
            )
        if "opportunity" in reply:
            reply.update(opportunity="mixed", optionId="interview")
    return reply


fixture_answer = fixture_model.answer

# No runs, snapshots, evaluations or artifacts are inserted by the test.
SEED = """
import django, json, os, sys
django.setup()
from django.core.management import call_command
from need2code.core.models import User, Project, PublicComment, DiscoveredSource, ExtractedContent
call_command('migrate', verbosity=0)
owner = User.objects.create(email='report@example.invalid', llmProvider='openai',
    llmApiKey='synthetic', llmBaseUrl=os.environ['FIXTURE_MODEL_URL'], llmModel='fixture')
owner.set_password('Synthetic-report-pass-47')
owner.save()
project = Project.objects.create(userId=owner, title='门店交接班研究', ideaDescription='异常订单跟进')
records = json.load(sys.stdin)
for text in records[:-1]:
    PublicComment.objects.create(projectId=project, sourceType='manual', content=text)
source = DiscoveredSource.objects.create(projectId=project, title='门店交接规范', url='https://example.invalid/manual')
ExtractedContent.objects.create(projectId=project, discoveredSourceId=source,
    title=source.title, url=source.url, content=records[-1])
"""


@pytest.fixture
def report_site(tmp_path, monkeypatch):
    class LocalModel(fixture_model.ModelHandler):
        calls: ClassVar[list] = []

    monkeypatch.setattr(fixture_model, "answer", answer)
    output = Path(os.environ.get("NEED2CODE_REPORT_WEB_OUTPUT", tmp_path))
    output.mkdir(parents=True, exist_ok=True)
    data = Path(tempfile.mkdtemp(prefix="session-", dir=tmp_path))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalModel) as model:
        env = dict(
            isolated_environment(),
            PYTHONUTF8="1",
            DJANGO_SETTINGS_MODULE="need2code.settings",
            NEED2CODE_DATABASE=str(data / "report.db"),
            NEED2CODE_DATA_DIR=str(data),
            NEED2CODE_SECRET_KEY="synthetic-report-browser",
            REDDIT_API_ACCESS_APPROVED="false",
            FIXTURE_MODEL_URL=f"http://127.0.0.1:{model.server_port}/v1",
        )
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        subprocess.run(
            [sys.executable, "-c", SEED],
            env=env,
            check=True,
            timeout=60,
            input=json.dumps(list(RECORDS)).encode(),
            creationflags=flags,
        )
        thread = threading.Thread(target=model.serve_forever, daemon=True)
        thread.start()
        with (data / "server.log").open("wb") as log:
            server = subprocess.Popen(
                [sys.executable, "-m", "need2code.cli", "serve", "--port", str(port)],
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                creationflags=flags,
            )
            try:
                for _ in range(150):
                    if server.poll() is not None:
                        break
                    try:
                        if (
                            httpx.get(
                                base + "/health", timeout=0.5, trust_env=False
                            ).status_code
                            == 200
                        ):
                            yield base, output, LocalModel.calls
                            return
                    except httpx.HTTPError:
                        time.sleep(0.1)
                pytest.fail((data / "server.log").read_text("utf-8", errors="replace"))
            finally:
                server.terminate()
                model.shutdown()
                thread.join(timeout=5)
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait(timeout=5)


@pytest.mark.browser
def test_report_web_flow(report_site):
    base, output, calls = report_site
    show = os.environ.get("NEED2CODE_REPORT_WEB_SHOW") == "1"
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=not show, channel=browser_channel(), slow_mo=250 if show else 0
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        context.grant_permissions(["clipboard-write"], origin=base)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "request",
            lambda req: (
                errors.append(req.url)
                if urlsplit(req.url).hostname != "127.0.0.1"
                else None
            ),
        )

        def capture(name, full=False):
            page.screenshot(path=str(output / f"{name}.png"), full_page=full)

        def jump(dataset):
            anchor = f"#report-{dataset}"
            link = page.locator(f'.vr-outline a[href="{anchor}"]')
            link.click()
            expect(page.locator(anchor)).to_be_in_viewport()
            expect(link).to_have_attribute("aria-current", "location")
            assert page.url.endswith(anchor)

        try:
            page.goto(base + "/login")
            page.locator("[name=email]").fill("report@example.invalid")
            page.locator("[name=password]").fill("Synthetic-report-pass-47")
            page.get_by_role("button", name="登录", exact=True).click()
            page.locator("[data-project-open]").click()
            page.locator("[name=objective]").fill(OBJECTIVE)
            page.locator("[name=orchestration_mode]").select_option("agent")
            page.locator("select[name=agent_runtime]").select_option("bounded")
            page.locator("[name=execution_mode]").select_option("foreground")
            for key in ("hackernews", "stackoverflow"):
                page.locator(f"[name=source_ids][value={key}]").uncheck()
            page.locator("[name=source_ids][value=reddit]").check()
            capture("01-create", True)
            page.get_by_role("button", name="创建并开始研究").click()
            approve = page.get_by_role("button", name="确认计划并继续")
            expect(approve).to_be_visible(timeout=90000)
            expect(page.locator("[data-agent-status]")).to_be_visible()
            capture("02-plan", True)
            approve.click()
            confirm = page.get_by_role("button", name="确认结论", exact=True)
            expect(confirm).to_be_visible(timeout=180000)
            report = page.locator("[data-visual-report][data-origin=agent]")
            expect(report).to_be_visible()
            expect(report.locator("blockquote")).to_have_count(len(RECORDS))
            capture("03-approval", True)
            page.locator("select[name=mode]").select_option("report")
            confirm.click()
            expect(page.locator("#research-progress")).to_have_attribute(
                "data-status-code", "completed", timeout=90000
            )
            capture("04-complete", True)
            evidence = page.locator('details[data-research-detail-key^="evidence:"]')
            expect(evidence).to_have_count(len(RECORDS))
            evidence.first.locator("summary").click()
            first_body = evidence.first.locator("pre")
            expect(first_body).to_be_visible()
            assert first_body.inner_text() in RECORDS
            page.locator('a[href$="/artifacts"]').first.click()
            expect(report).to_be_visible()
            expect(report.locator("[data-chart]")).to_have_count(len(PANELS))
            for dataset, chart, _width in PANELS:
                expect(report.locator(f'[data-dataset="{dataset}"]')).to_have_attribute(
                    "data-chart", chart
                )
            assert set(report.locator("blockquote").all_inner_texts()) == set(RECORDS)
            expect(page.locator("#artifact-title")).to_have_text(OBJECTIVE)
            expect(page.locator("#report-gaps .vr-value")).to_have_text(["4", "2", "1"])
            expect(page.locator("#report-roles .vr-value")).to_have_text(
                ["2", "1", "1"]
            )
            expect(page.locator("#report-sources .vr-value")).to_have_text(["3", "1"])
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            capture("05-reader")
            capture("06-reader-full", True)
            jump("gaps")
            capture("06a-charts")
            jump("roles")
            jump("observations")
            contrary = report.locator("#report-observations li").filter(
                has_text="签字交接也能防止遗漏"
            )
            contrary.locator(".vr-source summary").click()
            expect(contrary.locator("cite")).to_be_visible()
            expect(contrary).to_contain_text("单店记录，尚未核实完整订单流水。")
            capture("07-evidence")
            jump("text")
            expect(page.locator(".artifact-prose")).to_contain_text(QUESTION)
            capture("07a-full-text")
            with page.expect_download() as download:
                page.locator(".artifact-download").click()
            original = Path(download.value.path()).read_bytes()
            assert all(quote.encode() in original for quote in RECORDS)
            assert (
                original
                == json.loads(
                    page.locator("#artifact-original").text_content()
                ).encode()
            )
            page.locator("[data-copy-artifact]").click()
            expect(page.locator(".artifact-copy-status")).to_contain_text("已复制")
            page.locator('.artifact-tabs a[href*="/artifacts/report"]').click()
            page.reload()
            expect(report).to_be_visible()
            expect(page.locator("#report-text")).to_be_visible()
            page.set_viewport_size({"width": 390, "height": 844})
            expect(report.locator("blockquote")).to_have_count(len(RECORDS))
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            capture("08-mobile")
            capture("09-mobile-full", True)
            page.locator('.vr-title a[href="#report-text"]').click()
            expect(page.locator("#report-text")).to_be_in_viewport()
            payloads = [json.loads(call["messages"][1]["content"]) for call in calls]
            assert any(p.get("protocol") == "research-agent-v1" for p in payloads)
            assert sum("availableDatasets" in p for p in payloads) == 1
            assert not errors
        except Exception:
            capture("failure", True)
            raise
        finally:
            context.close()
            browser.close()
