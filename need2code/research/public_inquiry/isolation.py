"""Conservative publication quarantine for blind verification studies.

The rules are evaluation hygiene only. They never infer a claim's answer, topic,
value, or search terms. Sender, reviewer, and answer writer cannot override them.
"""

import re
from urllib.parse import unquote

REVIEW = re.compile(
    r"\b(?:fact[\s_-]*check(?:ed|ing|er|ers|s)?|claim[\s_-]*review|debunk(?:ed|s|ing)?|"
    r"fake|faked|spoof(?:ed)?|misinformation|disinformation|hoax(?:es)?|"
    r"pants[\s_-]*on[\s_-]*fire|truth[\s_-]*meter|truth[\s_-]*o[\s_-]*meter|"
    r"fact[\s_-]*or[\s_-]*fiction|false[\s_-]*claim|misleading[\s_-]*claim|"
    r"averitec|averimatec)\b|"
    r"\b(?:our\s+)?(?:verdict|rating|ruling|claim|rated|conclusion)\s*(?::|is|was|[-–—])\s*"
    r"(?:mostly\s+|partly\s+)?(?:true|false|fake|correct|misleading|unproven|unsupported|"
    r"refuted|supported|cherry[\s-]?picked|not enough evidence)\b",
    re.IGNORECASE,
)
LINK = re.compile(r"\[([^\[\]\n]{1,500})\]\((https?://[^\s()]{1,2000})\)")


def disclosure(*parts):
    return any(REVIEW.search(unquote(v).replace("_", " ")) for v in parts if v)


def visible(raw):
    """Map the rendered link labels and collapsed spaces to original offsets."""
    chars: list[str] = []
    offsets: list[int] = []

    def append(begin, end):
        for i in range(begin, end):
            c = raw[i]
            if c.isspace():
                if not chars or chars[-1] == " ":
                    continue
                c = " "
            chars.append(c)
            offsets.append(i)

    previous = 0
    for m in LINK.finditer(raw):
        append(previous, m.start())
        append(*m.span(1))
        previous = m.end()
    append(previous, len(raw))
    if chars and chars[-1] == " ":
        chars.pop()
        offsets.pop()
    return "".join(chars), offsets


def trim_links(body, selected):
    """Drop clipped links at either edge without ever filling from elsewhere."""
    start, raw = selected
    end = start + len(raw)
    if not start and len(raw) == len(body):
        return selected
    for m in LINK.finditer(body):
        if m.start() >= end:
            break
        if m.start() < start < m.end():
            start = min(m.end(), end)
        if m.start() < end < m.end():
            end = max(start, m.start())
    return start, body[start:end]


def location(text, quote, occurrence=None):
    """Find the unique quote or the specific instance designated by the reader."""
    pos = text.find(quote)
    if not quote or pos < 0:
        return None
    if occurrence is None:
        if text.find(quote, pos + 1) >= 0:
            return None
    else:
        if type(occurrence) is not int or occurrence < 1 or occurrence > len(text):
            return None
        for _ in range(occurrence - 1):
            pos = text.find(quote, pos + 1)
            if pos < 0:
                return None
    return pos


def alternatives(text, quote):
    """Give reviewers at most four literal, nonoverlapping positions."""
    if not quote:
        return []
    matches: list[int] = []
    at = text.find(quote)
    while at >= 0:
        if len(matches) >= 4 or (matches and at < matches[-1] + len(quote)):
            return []
        matches.append(at)
        at = text.find(quote, at + 1)
    return matches if len(matches) >= 2 else []


def exact_segments(raw, quote, *, occurrence=None):
    """Return unique ordered raw spans, including explicit gaps between link runs."""
    text, offsets = visible(raw)
    pos = location(text, quote, occurrence)
    if pos is None:
        return None
    points = offsets[pos : pos + len(quote)]
    segments = [[points[0], points[0] + 1]]
    for i in points[1:]:
        if i != segments[-1][1] and not raw[segments[-1][1] : i].isspace():
            segments.append([i, i + 1])
        else:
            segments[-1][1] = i + 1
    recovered = "".join(raw[a:b] for a, b in segments)
    if " ".join(recovered.split()) != quote:
        return None
    return segments
