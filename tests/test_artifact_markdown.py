"""Rendering is escaped, structurally useful, and bounded for untrusted text."""

import pytest
from django.template.loader import render_to_string

from need2code.research.artifact_markdown import MarkdownLimitError, blocks, safe_link


def rendered(text):
    return render_to_string("research/artifact_blocks.html", {"blocks": blocks(text)})


def test_common_structures_and_nested_lists_render_semantically():
    html = rendered(
        "# 中文 heading\n\nA **bold** and *emphasized* paragraph with \x60code\x60.\n\n"
        "- First\n  - Nested\n- Second\n\n3. Ordered\n4. Fourth\n\n"
        "> Quoted\n\n~~~python\nprint('<script>')\n~~~\n\n"
        "| Column | Value |\n| --- | --- |\n| \x60a|b\x60 | escaped \\| pipe |\n"
    )
    for tag in (
        "h2",
        "strong",
        "em",
        "p",
        "ul",
        "li",
        "blockquote",
        "table",
        "th",
        "td",
    ):
        assert f"<{tag}" in html
    assert '<ol start="3">' in html
    assert html.count("<ul>") == 2
    assert "<code>a|b</code>" in html
    assert "escaped | pipe" in html
    assert "print(&#x27;&lt;script&gt;&#x27;)" in html


@pytest.mark.parametrize(
    "url",
    [
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        "data:text/html,bad",
        "//example.invalid/track",
        "/relative",
        "file:///etc/passwd",
        "https:\\example.invalid",
        "https://example.invalid\nx",
        'https://example.invalid/" onmouseover="alert(1)',
        "https://[broken",
        "https:example.invalid",
        "java&#115;cript:alert(1)",
    ],
)
def test_unsafe_links_are_text(url):
    assert safe_link(url) is None
    assert "<a " not in rendered(f"[unsafe]({url})")


def test_html_images_and_attributes_are_not_interpreted():
    html = rendered(
        "<script>window.pwned=1</script>\n\n"
        '<img src="https://evil.invalid/a" onerror="alert(1)">\n\n'
        "<svg/onload=alert(1)>\n\n"
        "![tracking](https://evil.invalid/pixel)\n\n"
        "[safe](https://example.invalid/?a=1&b=2)"
    )
    assert "<script" not in html
    assert "<img" not in html
    assert "<svg" not in html
    assert 'src="https://evil.invalid' not in html
    assert "&lt;script&gt;" in html
    assert 'href="https://example.invalid/?a=1&amp;b=2"' in html
    assert 'rel="noopener noreferrer nofollow"' in html


def test_deep_nesting_and_unclosed_syntax_fall_back_without_recursion_errors():
    for text in ("> " * 100 + "Deep", "[" * 5000, "\x60\x60\x60\nunclosed code"):
        assert rendered(text)


@pytest.mark.parametrize("underline", ["---", "==="])
def test_setext_heading_consumes_its_underline(underline):
    parsed = blocks(f"Saved heading\n{underline}\n\nFollowing paragraph")
    assert [item["kind"] for item in parsed] == ["heading", "paragraph"]
    assert underline not in rendered(f"Saved heading\n{underline}")


def test_long_heading_whitespace_and_hashes_remain_linear():
    # Previously overlapping whitespace quantifiers backtracked catastrophically.
    # This comfortably fits the reader's size limit and must parse as one heading.
    title = "x" + " " * 30_000 + "y"
    parsed = blocks("# " + title + " ###")
    assert parsed == [
        {"kind": "heading", "level": 1, "tokens": [{"kind": "text", "text": title}]}
    ]
    assert blocks("# C#")[0]["tokens"][0]["text"] == "C#"


def test_wide_and_sparse_tables_cannot_amplify_into_unbounded_cells():
    wide = "|x" * 65 + "|\n" + "|---" * 65 + "|\n|x|\n"
    sparse = "|x" * 64 + "|\n" + "|---" * 64 + "|\n" + "|x|\n" * 400
    for value in (wide, sparse, "paragraph\n\n" * 20_001):
        with pytest.raises(MarkdownLimitError):
            blocks(value)
