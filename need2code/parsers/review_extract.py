"""Bounded specialist HTML decoding, executed only in the source worker."""

import json
from html.parser import HTMLParser

VOID = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}


class Reviews(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.source = source
        self.stack = []
        self.captures = []
        self.scripts = []
        self.records = []
        self.title = ""
        self.description = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("id") in ("challenge-form", "captcha", "challenge-running") or any(
            marker in (attrs.get("class") or "").split()
            for marker in ("g-recaptcha", "h-captcha", "cf-turnstile")
        ):
            raise ValueError("Source returned a verification challenge")
        if len(self.stack) > 256:
            raise ValueError("HTML nesting limit exceeded")
        if tag == "meta":
            name = attrs.get("property") or attrs.get("name")
            if name == "og:title":
                self.title = attrs.get("content") or self.title
            if name in ("og:description", "description") and not self.description:
                self.description = attrs.get("content") or ""
        if tag in VOID:
            if tag == "br":
                self.handle_data("\n")
            return
        self.stack.append(tag)
        depth = len(self.stack)
        kind = None
        if tag == "script" and (
            attrs.get("id") == "__NEXT_DATA__"
            or attrs.get("type") == "application/ld+json"
        ):
            kind = "json"
        elif tag == "title":
            kind = "title"
        elif self.source != "producthunt" and (
            attrs.get("itemprop") == "reviewBody"
            or attrs.get("data-test") == "review-comment"
            or attrs.get("data-testid")
            in ("review-body", "review-comment", "review-text")
            or any(
                c in (attrs.get("class") or "").split()
                for c in ("review-body", "review-text")
            )
        ):
            kind = "review"
        if kind:
            if len(self.captures) >= 64:
                raise ValueError("Too many nested extraction targets")
            self.captures.append([depth, kind, [], attrs.get("data-review-id")])

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_data(self, value):
        for capture in self.captures:
            # JSON must retain its original escape sequences and whitespace.
            if capture[1] == "json" or not any(
                t in ("script", "style") for t in self.stack
            ):
                capture[2].append(value)

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        depth = len(self.stack) - self.stack[::-1].index(tag)
        remaining = []
        for capture in self.captures:
            if capture[0] < depth:
                remaining.append(capture)
                continue
            value = "".join(capture[2]).strip()
            if capture[1] == "json":
                if len(self.scripts) >= 32:
                    raise ValueError("Structured document limit exceeded")
                try:
                    self.scripts.append(json.loads(value))
                except (ValueError, RecursionError):
                    pass
            elif capture[1] == "title" and not self.title:
                self.title = value
            elif capture[1] == "review" and value:
                self.records.append(
                    {"text": value, "id": capture[3], "origin": "html_review_body"}
                )
        self.captures = remaining
        del self.stack[depth - 1 :]


def extract(source, raw):
    parser = Reviews(source)
    parser.feed(raw)
    parser.close()
    queue = list(reversed(parser.scripts))
    visited = 0
    records = parser.records[:80]
    while queue:
        value = queue.pop()
        visited += 1
        if visited > 100000:
            raise ValueError("Structured document traversal limit exceeded")
        if isinstance(value, list):
            queue.extend(reversed(value))
            continue
        if not isinstance(value, dict):
            continue
        queue.extend(reversed(list(value.values())))
        item_id = value.get("commentId", value.get("id", value.get("@id")))
        body = value.get("reviewBody")
        kind = value.get("@type")
        if not body and kind in ("Review", "Comment"):
            body = value.get("text") or value.get("description")
        if source == "producthunt" and item_id is not None:
            body = value.get("body") or value.get("text") or value.get("content")
            # A product or article can also have an ID and body. Require an
            # explicit comment type/key or an author-bearing comment record.
            if not (
                kind == "Comment"
                or "commentId" in value
                or isinstance(value.get("user"), dict)
            ):
                body = None
        if isinstance(body, str) and body.strip() and len(records) < 80:
            user = value.get("author", value.get("user"))
            author = (
                user.get("name") or user.get("username")
                if isinstance(user, dict)
                else None
            )
            records.append(
                {
                    "text": body.strip(),
                    "id": str(item_id)
                    if isinstance(item_id, (str, int)) and not isinstance(item_id, bool)
                    else None,
                    "author": author if isinstance(author, str) else None,
                    "publishedAt": value.get("datePublished", value.get("createdAt")),
                    "origin": "structured_review"
                    if source != "producthunt"
                    else "structured_comment",
                }
            )
    result, seen = [], set()
    for record in records:
        # Normalization is deliberately limited; quoted originals retain newlines.
        key = record["text"]
        if key not in seen and len(key) <= 30000:
            seen.add(key)
            result.append(record)
        if len(result) == 40:
            break
    return {"title": parser.title, "description": parser.description, "reviews": result}
