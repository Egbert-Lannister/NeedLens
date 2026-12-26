"""Read first-party candidates earlier without changing evidence eligibility."""

import json
from copy import deepcopy

import pytest

from need2code.sources.deep import NativeCollector, collect_page
from need2code.sources.search_priority import ranked_leads
from need2code.sources.transport import SourceResponse
from need2code.sources.web import search


def lead(path, title, snippet=""):
    return {"url": "https://" + path, "title": title, "snippet": snippet}


def test_developer_community_does_not_get_a_documentation_bonus():
    discussion = lead("developer.acme.org/article/31", "calendar export")
    manual = lead("docs.acme.org/calendar", "calendar export")
    assert ranked_leads({"query": "calendar export"}, [discussion, manual])[0] == manual


def test_primary_sources_are_topical_diverse_and_do_not_change_candidate_data():
    rows = [
        lead("ads.example/deal", "电子病历 导出 立即咨询 免费试用"),
        lead("docs.unrelated.example/contact", "官方 操作指南 帮助中心"),
        lead("help.example.org/one", "电子病历导出 操作指南"),
        lead("help.example.org/two", "电子病历导出 操作指南"),
        lead("agency.gov.cn/notice", "电子病历导出适用范围"),
    ]
    before = deepcopy(rows)
    ranked = ranked_leads({"query": "电子病历 导出 官方 帮助中心"}, rows)
    assert ranked[:2] == [rows[2], rows[4]]
    assert rows == before
    assert sorted(r["url"] for r in ranked) == sorted(r["url"] for r in rows)


def test_challenge_queries_find_related_exceptions_not_generic_disclaimers():
    rows = [
        lead(
            "docs.example.com/b", "calendar sync", "Standard setup. Cookie limitations."
        ),
        lead("docs.example.org/a", "Calendar sync limitations"),
    ]
    request = {"query": "calendar sync"}
    assert ranked_leads(request, rows) == rows
    assert ranked_leads({**request, "intent": "challenge"}, rows)[0] == rows[1]


def test_syndicated_results_do_not_fill_both_first_slots():
    text = "Battery capacity measurements and temperature in the laboratory."
    rows = [
        lead("example.org/1", "Battery capacity", text),
        lead("example.com/2", "Battery capacity", "   " + text.upper()),
        lead("example.net/3", "Battery capacity estimates"),
    ]
    assert ranked_leads({"query": "battery capacity"}, rows)[:2] == [rows[0], rows[2]]


def test_web_search_widens_single_request_and_freezes_only_checked_leads(monkeypatch):
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    client = NativeCollector()
    calls = []
    doc = lead("research.example.org/dataset?id=9", "Glacier thickness dataset")
    rows = [
        lead("127.0.0.1/docs", "Glacier thickness dataset"),
        lead("192.168.1.7/guide", "Glacier thickness dataset"),
        *[lead(f"news{i}.example/item", "Glacier thickness") for i in range(7)],
        doc,
    ]

    def response(url, *, content, **kwargs):
        calls.append(json.loads(content))
        return SourceResponse(url, 200, {}, json.dumps({"results": rows}).encode())

    monkeypatch.setattr(client, "response", response)
    got = search(client, "web", {"query": "glacier thickness", "language": "en"}, {})
    assert calls == [{"max_results": 10, "query": "glacier thickness"}]
    assert len(got["candidates"]) == 5
    assert got["candidates"][0]["url"] == doc["url"]
    assert all(".example" in r["url"] for r in got["candidates"])
    assert not got.get("evidence")


def test_publisher_platform_precedes_download_sites_even_with_rich_snippets():
    rows = [
        lead(
            "mirrors.example/apps",
            "云脉音乐app下载官方版",
            "云脉音乐 创作者 播放统计 开放平台",
        ),
        lead("open.publisher.example/", "云脉音乐开放平台"),
        lead("open.unrelated.example/", "校园管理开放平台"),
    ]
    assert ranked_leads({"query": "云脉音乐 创作者 播放统计"}, rows)[0] == rows[1]


def test_site_followup_rejects_provider_results_outside_the_observed_site(monkeypatch):
    monkeypatch.setenv("WEB_SEARCH_PROVIDER", "keenable")
    client = NativeCollector()
    rows = [
        lead(host + "/terms", "Energy metering")
        for host in ("data.org", "otherdata.org", "data.org.other.net", "docs.data.org")
    ]

    def response(url, **kwargs):
        return SourceResponse(url, 200, {}, json.dumps({"results": rows}).encode())

    monkeypatch.setattr(client, "response", response)
    request = {
        "id": "derived-00",
        "query": "site:data.org energy metering",
        "language": "en",
    }
    result = search(client, "web", request, {})
    assert {c["url"] for c in result["candidates"]} == {rows[i]["url"] for i in (0, 3)}


@pytest.mark.parametrize(
    ("start", "end", "status", "requested"),
    [
        ("data.org", "docs.data.org", "partial", True),
        ("docs.data.org", "otherdata.org", "blocked", True),
        ("data.org", "data.org.other.net", "blocked", True),
        ("other.org", "data.org", "blocked", False),
    ],
)
def test_site_followup_bounds_the_original_redirects_and_final_url(
    monkeypatch, start, end, status, requested
):
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    client = NativeCollector()
    calls = []

    def response(url, *, accepts):
        calls.append(url)
        assert accepts(url)
        assert accepts("https://docs.data.org/manual")
        assert not accepts("https://data.org.other.net/terms")
        # Even a provider ignoring the redirect predicate cannot admit an
        # unrelated page as a record from this site.
        return SourceResponse(
            f"https://{end}/manual", 200, {}, b"<p>Select a metering interval.</p>"
        )

    monkeypatch.setattr(client, "response", response)
    request = {
        "id": "derived-00:original:1",
        "kind": "extract",
        "query": "site:data.org energy metering",
        "language": "en",
        "url": f"https://{start}/terms",
    }
    result = collect_page("web", "owner", request, collector=client)
    assert bool(calls) == requested
    assert result["status"] == status
    assert bool(result["evidence"]) == (status == "partial")


def test_publisher_name_in_host_counts_but_not_query_parameters():
    rows = [
        lead("aggregator.example/page?source=inkwriter", "Developer integrations"),
        lead("inkwriter.example/home", "Developer integrations"),
    ]
    assert ranked_leads({"query": "inkwriter integrations"}, rows)[0] == rows[1]


def test_primary_data_with_a_short_title_beats_a_keyword_rich_roundup():
    dataset = lead(
        "data.example.org/annual",
        "年度观测表",
        "日照时间 城市 观测 数据集",
    )
    roundup = lead("news.example.com/post", "日照时间 城市 观测 数据集 说明")
    assert (
        ranked_leads({"query": "日照时间 城市 观测 数据集"}, [dataset, roundup])[0]
        == dataset
    )


def test_help_in_a_lookalike_domain_is_not_a_documentation_signal():
    mirror = lead("calendars-help.example/post", "Calendar sync restrictions")
    manual = lead("docs.example.org/page", "Calendar sync restrictions")
    assert ranked_leads({"query": "calendar sync"}, [mirror, manual])[0] == manual


def test_documented_steps_beat_landing_page_and_unrelated_release_history():
    query = "云间 共享笔记 权限 到期 帮助中心"
    rows = [
        lead(
            "docs.example.org/notes",
            "云间 共享笔记 权限 到期 更新日志",
            "点击开通免费试用。" + "已知问题列表。" * 60 + "权限设置。",
        ),
        lead("cloud.example.org/", "云间笔记帮助中心", "云间共享笔记产品介绍。"),
        lead(
            "docs.example.org/expire",
            "权限到期",
            "点击共享笔记，进入权限设置，选择到期时间。",
        ),
    ]
    assert ranked_leads({"query": query}, rows)[0] == rows[2]


def test_related_terms_close_together_win_over_separate_keyword_clusters():
    rows = [
        lead(
            "support.example.org/list",
            "Features",
            "Bluetooth. Connectivity. Search. Privacy. Update. Policies. Sharing.",
        ),
        lead(
            "support.example.org/item",
            "Features",
            "Bluetooth sharing privacy policies apply when offline.",
        ),
    ]
    request = {"query": "bluetooth sharing privacy policies"}
    assert ranked_leads(request, rows)[0] == rows[1]


def test_a_matching_publisher_only_is_weaker_than_the_requested_operation():
    rows = [
        lead(
            "support.solarwind.example/", "Solar Wind help center", "Select Solar Wind."
        ),
        lead("docs.solarwind.example/key", "Rotate key", "Select rotate key."),
    ]
    request = {
        "query": "Solar Wind rotate key",
        "searchPivot": {"publisher": "Solar Wind", "focus": "rotate key"},
    }
    assert ranked_leads(request, rows)[0] == rows[1]


def test_synthetic_uri_title_cannot_collect_query_parameter_points():
    rows = [
        lead("docs.example.org/a?c=ice", "docs.example.org/a?c=ice"),
        lead("lab.example.org/b", "Ice"),
    ]
    assert ranked_leads({"query": "ice"}, rows)[0] == rows[1]


def test_user_guide_path_is_distinct_from_similarly_named_mirror():
    rows = [
        lead("user-guides.example.org/a", "Daily minimum", "Select daily minimum."),
        lead(
            "science.example.org/user-guides/b",
            "Daily minimum",
            "Select daily minimum.",
        ),
    ]
    assert ranked_leads({"query": "daily minimum"}, rows)[0] == rows[1]


@pytest.mark.parametrize("phrase", ['"access log"', "“access log”"])
def test_quoted_phrase_preserved_when_narrowing_a_search(phrase):
    rows = [
        lead("docs.example.org/a", "Log access permission"),
        lead("docs.example.org/b", "Access log permission"),
    ]
    query = f"site:docs.example.org {phrase} permission"
    assert ranked_leads({"query": query}, rows)[0] == rows[1]


def test_data_search_prioritizes_primary_data_over_walkthrough():
    rows = [
        lead(
            "help.example.org/chart",
            "Daily precipitation",
            "Select a station for daily precipitation.",
        ),
        lead(
            "data.example.org/table",
            "Observations",
            "Daily precipitation dataset, 2000–2025.",
        ),
    ]
    request = {"query": "daily precipitation dataset"}
    assert ranked_leads(request, rows)[0] == rows[1]


def test_first_person_search_prioritizes_experience_over_official_instructions():
    rows = [
        lead(
            "docs.example.org/assist",
            "Offline dictation user guide",
            "Select offline dictation from Settings.",
        ),
        lead(
            "community.example.org/post",
            "Offline dictation",
            "I tried offline dictation in three noisy rooms.",
        ),
    ]
    request = {"query": "offline dictation first-hand"}
    assert ranked_leads(request, rows)[0] == rows[1]
    assert ranked_leads({"query": "offline dictation manual"}, rows)[0] == rows[0]


@pytest.mark.parametrize(
    ("source", "body", "status"),
    [
        (
            "wechat",
            "环境异常\n当前环境异常，完成验证后即可继续访问。\n去验证",
            "blocked",
        ),
        ("web", "请先登录后查看全文", "blocked"),
        ("web", "Sign in to continue", "blocked"),
        (
            "web",
            "正在进行安全检测...\n为保障您的访问安全，系统正在检测当前网络环境，请耐心等待",
            "blocked",
        ),
        ("web", "页面显示正在进行安全检测时，操作记录仍保留。", "partial"),
        ("web", "合作咨询\n关注我们", "empty"),
        ("web", "[Home](/) [Contact us](/about)", "empty"),
        ("web", "You need to enable JavaScript to run this app.", "empty"),
        ("web", "[��ҳ](/)[��׿��Ϸ](/azyx/r_1_1.html)", "empty"),
        ("web", "登录后可以修改密码。", "partial"),
        ("web", "Use the Home button.", "partial"),
        ("wechat", "今日停运。", "partial"),
    ],
)
def test_only_usable_bodies_become_originals(monkeypatch, source, body, status):
    monkeypatch.setenv("WEB_SCRAPE_PROVIDER", "builtin")
    monkeypatch.setattr(
        "need2code.sources.web.extract_document",
        lambda raw: {"title": "标题", "content": body},
    )
    client = NativeCollector()
    calls = []

    def response(url, **kwargs):
        calls.append(url)
        return SourceResponse(url, 200, {}, b"fixture")

    monkeypatch.setattr(client, "response", response)
    url = (
        "https://mp.weixin.qq.com/s/abcdef"
        if source == "wechat"
        else "https://example.com/news"
    )
    result = collect_page(
        source,
        "owner",
        {"kind": "extract", "language": "zh", "url": url},
        collector=client,
    )
    assert result["status"] == status
    assert calls == [url]
    if status == "partial":
        assert result["evidence"][0]["text"] == body
    else:
        assert result["evidence"] == []
        assert "continuation" not in result
