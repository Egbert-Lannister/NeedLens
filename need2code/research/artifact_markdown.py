"""A conservative Markdown subset producing data, never trusted HTML.

Headings, paragraphs, lists, quotes, fenced code, pipe tables and common inline
marks are supported. Unsupported syntax remains text. URLs are allowlisted;
images are labels only. Templates escape every leaf, including code and URLs.
This is deliberately not a CommonMark/HTML interpreter.
"""

import re
from urllib.parse import urlsplit

INLINE = re.compile(
    r"(?P<escape>\\[\\\x60*{}\[\]()#+.!_>|~-])"
    r"|(?P<code>(?P<ticks>\x60{1,3})(?!\x60)(?P<literal>[^\x60]{1,4096}?)(?P=ticks))"
    r"|(?P<image>!\[(?P<alt>[^\]\n]{0,1024})\]\((?P<imgurl>[^)\n]{1,2048})\))"
    r"|(?P<link>\[(?P<label>[^\]\n]{1,1024})\]\((?P<url>[^)\n]{1,2048})\))"
    r"|(?P<strong>\*\*(?P<bold>[^*\n]{1,4096})\*\*|__(?P<bold2>[^_\n]{1,4096})__)"
    r"|(?P<em>\*(?P<italic>[^*\n]{1,4096})\*|(?<!\w)_(?P<italic2>[^_\n]{1,4096})_(?!\w))"
)
FENCE = re.compile(r"^ {0,3}(\x60{3,}|~{3,})(.*)$")
HEADING = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.*)$")
LIST = re.compile(r"^( *)([-+*]|\d{1,9}[.)])[ \t]+(.*)$")
RULE = re.compile(r"^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$")
DIVIDER = re.compile(r"^:?-{3,}:?$")


class MarkdownLimitError(ValueError):
    """Use the saved raw text when formatting would amplify the input."""


def consume(budget, count=1):
    budget[0] -= count
    if budget[0] < 0:
        raise MarkdownLimitError


def safe_link(value):
    """Only explicit HTTP(S) navigation, with no browser URL ambiguities."""
    if re.search(r"[\s\\<>\x00-\x1f\x7f]", value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() in {"https", "http"} and parsed.hostname:
            return value
    except ValueError:
        pass
    return None


def inline(text):
    # Bounded lookahead still becomes expensive on a huge unmatched link label.
    # Long inline spans remain escaped literal text instead of being scanned.
    if len(text) > 16_384:
        return [{"kind": "text", "text": text}]
    tokens = []
    position = 0
    for match in INLINE.finditer(text):
        if match.start() > position:
            tokens.append({"kind": "text", "text": text[position : match.start()]})
        if match["escape"]:
            token = {"kind": "text", "text": match[0][1:]}
        elif match["code"]:
            token = {"kind": "code", "text": match["literal"]}
        elif match["image"]:
            token = {"kind": "image", "text": match["alt"]}
        elif match["link"]:
            url = safe_link(match["url"])
            token = (
                {"kind": "link", "text": match["label"], "url": url}
                if url
                else {"kind": "text", "text": match[0]}
            )
        elif match["strong"]:
            token = {"kind": "strong", "text": match["bold"] or match["bold2"]}
        else:
            token = {"kind": "em", "text": match["italic"] or match["italic2"]}
        tokens.append(token)
        position = match.end()
    if position < len(text):
        tokens.append({"kind": "text", "text": text[position:]})
    return tokens


def cells(line):
    # Escaped pipes and pipes within inline code do not split table columns.
    text = line.strip().removeprefix("|")
    if text.endswith("|") and not text.endswith("\\|"):
        text = text[:-1]
    result, current, ticks = [], [], 0
    index = 0
    while index < len(text):
        char = text[index]
        if char == "\\" and index + 1 < len(text):
            current.extend(text[index : index + 2])
            index += 2
            continue
        if char == "\x60":
            end = index + 1
            while end < len(text) and text[end] == "\x60":
                end += 1
            count = end - index
            ticks = 0 if count == ticks else count if not ticks else ticks
            current.append(text[index:end])
            index = end
            continue
        if char == "|" and not ticks:
            result.append("".join(current).strip())
            current = []
        else:
            current.append(char)
        index += 1
    result.append("".join(current).strip())
    return result


def table_header(lines, index):
    if index + 1 >= len(lines) or "|" not in lines[index]:
        return None
    header, divider = cells(lines[index]), cells(lines[index + 1])
    if len(header) != len(divider) or not all(DIVIDER.fullmatch(x) for x in divider):
        return None
    return header


def blocks(text, depth=0, _budget=None):
    budget = [20_000] if _budget is None else _budget
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    result = []
    if depth >= 8:
        return [{"kind": "paragraph", "tokens": inline(text)}]
    index = 0
    while index < len(lines):
        line = lines[index]
        if not line.strip():
            index += 1
            continue
        consume(budget)
        fence = FENCE.match(line)
        heading = HEADING.match(line)
        listing = LIST.match(line)
        header = table_header(lines, index)
        if fence:
            marker, language = fence.groups()
            code = []
            index += 1
            closing = re.compile(
                r"^ {0,3}" + re.escape(marker[0]) + "{" + str(len(marker)) + r",}\s*$"
            )
            while index < len(lines) and not closing.match(lines[index]):
                code.append(lines[index])
                index += 1
            result.append(
                {
                    "kind": "code",
                    "text": "\n".join(code),
                    "language": language.strip()[:80],
                }
            )
            if index < len(lines):
                index += 1
        elif heading:
            title = heading[2].strip()
            without_hashes = title.rstrip("#")
            if without_hashes and without_hashes[-1].isspace():
                title = without_hashes.rstrip()
            result.append(
                {
                    "kind": "heading",
                    "level": len(heading[1]),
                    "tokens": inline(title),
                }
            )
            index += 1
        elif RULE.match(line):
            result.append({"kind": "rule"})
            index += 1
        elif header:
            if len(header) > 64:
                raise MarkdownLimitError
            consume(budget, len(header))
            rows = []
            index += 2
            while index < len(lines) and lines[index].strip() and "|" in lines[index]:
                consume(budget, len(header))
                row = cells(lines[index])
                row = (row + [""] * len(header))[: len(header)]
                rows.append([inline(value) for value in row])
                index += 1
            result.append(
                {
                    "kind": "table",
                    "header": [inline(value) for value in header],
                    "rows": rows,
                }
            )
        elif line.lstrip().startswith(">"):
            quote = []
            while index < len(lines) and lines[index].lstrip().startswith(">"):
                quote.append(re.sub(r"^ {0,3}> ?", "", lines[index]))
                index += 1
            result.append(
                {"kind": "quote", "blocks": blocks("\n".join(quote), depth + 1, budget)}
            )
        elif listing:
            indent = len(listing[1])
            ordered = listing[2][0].isdigit()
            items = []
            start = int(listing[2][:-1]) if ordered else 1
            while index < len(lines):
                item = LIST.match(lines[index])
                if (
                    not item
                    or len(item[1]) != indent
                    or item[2][0].isdigit() != ordered
                ):
                    break
                content = [item[3]]
                continuation_indent = len(item[1]) + len(item[2]) + 1
                index += 1
                while index < len(lines):
                    continuation = lines[index]
                    if not continuation.strip():
                        if index + 1 < len(lines) and lines[index + 1].startswith(
                            " " * continuation_indent
                        ):
                            content.append("")
                            index += 1
                            continue
                        break
                    if not continuation.startswith(" " * continuation_indent):
                        break
                    content.append(continuation[continuation_indent:])
                    index += 1
                items.append(blocks("\n".join(content), depth + 1, budget))
            result.append(
                {"kind": "list", "ordered": ordered, "start": start, "items": items}
            )
        elif index + 1 < len(lines) and re.fullmatch(
            r" {0,3}(?:=+|-+)\s*", lines[index + 1]
        ):
            result.append(
                {
                    "kind": "heading",
                    "level": 1 if "=" in lines[index + 1] else 2,
                    "tokens": inline(line),
                }
            )
            index += 2
        else:
            paragraph = [line]
            index += 1
            while index < len(lines) and lines[index].strip():
                next_line = lines[index]
                if (
                    FENCE.match(next_line)
                    or HEADING.match(next_line)
                    or LIST.match(next_line)
                    or RULE.match(next_line)
                    or next_line.lstrip().startswith(">")
                    or table_header(lines, index)
                ):
                    break
                paragraph.append(next_line)
                index += 1
            result.append({"kind": "paragraph", "tokens": inline("\n".join(paragraph))})
    return result
