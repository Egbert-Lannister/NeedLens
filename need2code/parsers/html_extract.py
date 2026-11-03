"""Offline pilot. JSON stdin/stdout only; no network, credentials or database access."""

from html.parser import HTMLParser
from urllib.parse import urlsplit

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
BLOCKED = {
    "script",
    "style",
    "noscript",
    "svg",
    "iframe",
    "template",
    "object",
    "embed",
    "head",
    "nav",
    "footer",
}
BLOCKS = {
    "p",
    "div",
    "section",
    "article",
    "main",
    "li",
    "ul",
    "ol",
    "tr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "pre",
    "blockquote",
}


class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.children = tag, attrs or {}, []
        classes = set((self.attrs.get("class") or "").split())
        hidden = (
            tag in BLOCKED - {"head"}
            or self.attrs.get("role") in {"navigation", "contentinfo"}
            or bool(classes & {"footer", "sphinxsidebar", "yclinks", "pagetop"})
            or "hidden" in self.attrs
            or (self.attrs.get("aria-hidden") or "").lower() == "true"
        )
        # Candidate selection must retain ancestor exclusions, even when a node
        # is rendered independently. Head metadata remains eligible for titles.
        self.metadata_excluded = hidden or bool(parent and parent.metadata_excluded)
        self.excluded = hidden or tag == "head" or bool(parent and parent.excluded)


class DocumentParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]
        self.nodes = []

    def handle_starttag(self, tag, attrs):
        if len(self.nodes) >= 100_000 or len(self.stack) >= 128:
            raise ValueError("HTML structure exceeds processing limits")
        node = Node(tag, dict(attrs), self.stack[-1])
        self.stack[-1].children.append(node)
        self.nodes.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def render(node, plain=False):
    if isinstance(node, str):
        return node
    if not plain and node.excluded:
        return ""
    text = "".join(render(child, plain) for child in node.children)
    if plain:
        return text
    if node.tag == "a":
        href = (node.attrs.get("href") or "").strip()
        # Keep relative links as supplied; the caller retains the source URL.
        try:
            allowed = urlsplit(href).scheme.lower() in {"", "http", "https", "mailto"}
        except ValueError:
            allowed = False
        if href and allowed:
            href = href.replace(" ", "%20").replace("(", "%28").replace(")", "%29")
            return (
                "["
                + text.strip().replace("[", r"\[").replace("]", r"\]")
                + "]("
                + href
                + ")"
            )
    if node.tag in {"br", "hr"}:
        return "\n"
    if node.tag in BLOCKS:
        return "\n" + text + "\n"
    return text


def extract(html):
    parser = DocumentParser()
    parser.feed(html)
    parser.close()
    selected = parser.root
    predicates = [
        lambda n: n.tag == "article",
        lambda n: n.tag == "main",
        lambda n: n.attrs.get("role") == "main",
        lambda n: n.tag == "body",
    ]
    for predicate in predicates:
        candidates = [
            n
            for n in parser.nodes
            if not n.excluded and predicate(n) and len(render(n).strip()) > 80
        ]
        if candidates:
            selected = candidates[0]
            break
    title = next(
        (
            n.attrs.get("content", "")
            for n in parser.nodes
            if not n.metadata_excluded
            and n.tag == "meta"
            and n.attrs.get("property") == "og:title"
        ),
        "",
    )
    if not title:
        for tag in ("title", "h1"):
            title = next(
                (
                    render(n, True)
                    for n in parser.nodes
                    if n.tag == tag
                    and not (n.metadata_excluded if tag == "title" else n.excluded)
                ),
                "",
            )
            if title:
                break
    if not title:
        title = next(
            (
                render(n, True)
                for n in parser.nodes
                if not n.excluded and n.tag == "span" and n.attrs.get("class") == "h1"
            ),
            "",
        )
    content = "\n".join(
        " ".join(line.split()) for line in render(selected).splitlines() if line.strip()
    )
    return {"title": " ".join(title.split()), "content": content}
