/** Lightweight HTML → title/text helpers (no browser, no paid API). */

const BLOCKED_TAGS =
  /<(script|style|noscript|svg|iframe|template|object|embed)[\s\S]*?<\/\1>/gi;

function decodeEntities(input: string) {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTags(html: string) {
  return decodeEntities(html.replace(/<[^>]+>/g, " "));
}

function collapseWhitespace(text: string) {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function pickTitle(html: string) {
  const og = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  );
  if (og?.[1]) return decodeEntities(og[1]).trim();
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title?.[1]) return collapseWhitespace(stripTags(title[1]));
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1?.[1]) return collapseWhitespace(stripTags(h1[1]));
  const legacyHeading = html.match(/<span\b[^>]*class=["']h1["'][^>]*>([\s\S]*?)<\/span>/i);
  if (legacyHeading?.[1]) return collapseWhitespace(stripTags(legacyHeading[1]));
  return "";
}

function removeNavigation(html: string) {
  const stack: Array<{ tag: string; start: number; noise: boolean }> = [];
  const ranges: Array<[number, number]> = [];
  for (const token of html.matchAll(/<\/?([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const tag = token[1].toLowerCase();
    if (token[0].startsWith("</")) {
      const index = stack.map(item => item.tag).lastIndexOf(tag);
      if (index >= 0) for (const item of stack.splice(index)) {
        if (item.noise) ranges.push([item.start, token.index! + token[0].length]);
      }
    } else if (!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag) && !token[0].endsWith("/>")) {
      const attrs = Object.fromEntries([...token[0].matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
      const noise = tag === "nav" || tag === "footer" || ["navigation", "contentinfo"].includes(attrs.role) || (attrs.class ?? "").split(/\s+/).some(c => ["footer", "sphinxsidebar", "yclinks", "pagetop"].includes(c));
      stack.push({ tag, start: token.index!, noise });
    }
  }
  // Only remove closed containers; a malformed navigation tag must not erase the rest of a page.
  ranges.sort((a, b) => a[0] - b[0]);
  let result = "", cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    result += html.slice(cursor, start) + " "; cursor = end;
  }
  return result + html.slice(cursor);
}

function pickMainHtml(html: string) {
  const cleaned = removeNavigation(html.replace(/<!--[\s\S]*?-->/g, " ").replace(BLOCKED_TAGS, " "));
  // A non-greedy <div> regex stops at the first nested </div>. Match balanced
  // containers instead, including quoted > characters in attributes.
  const containers: Array<{ tag: string; opening: string; start: number; end: number }> = [];
  const stack: Array<{ tag: string; opening: string; start: number }> = [];
  const tokens = /<\/?([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  for (const token of cleaned.matchAll(tokens)) {
    const tag = token[1].toLowerCase();
    if (!["article", "main", "div", "body"].includes(tag)) continue;
    if (token[0].startsWith("</")) {
      const index = stack.map(item => item.tag).lastIndexOf(tag);
      if (index < 0) continue;
      for (const item of stack.splice(index)) containers.push({ ...item, end: token.index! });
    } else if (!token[0].endsWith("/>")) {
      stack.push({ tag, opening: token[0], start: token.index! + token[0].length });
    }
  }
  for (const item of stack) containers.push({ ...item, end: cleaned.length });
  containers.sort((a, b) => a.start - b.start);
  const candidates = [
    (item: typeof containers[number]) => item.tag === "article",
    (item: typeof containers[number]) => item.tag === "main",
    (item: typeof containers[number]) => /\brole\s*=\s*(?:"main"|'main'|main(?=\s|>))/i.test(item.opening),
    (item: typeof containers[number]) => item.tag === "body",
  ];
  for (const accepts of candidates) {
    for (const item of containers.filter(accepts)) {
      const content = cleaned.slice(item.start, item.end);
      if (content.replace(/<[^>]+>/g, "").trim().length > 80) return content;
    }
  }
  return cleaned;
}

/** Convert a chunk of HTML into rough Markdown suitable for LLM context. */
export function htmlToMarkdown(html: string): string {
  let body = pickMainHtml(html);
  body = body
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|li|tr|h[1-6])>/gi, "\n")
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => `- ${stripTags(t)}\n`)
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_, href, t) => {
        const label = collapseWhitespace(stripTags(t)) || href;
        return `[${label}](${href})`;
      }
    )
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*");

  return collapseWhitespace(stripTags(body));
}

export function extractFromHtml(html: string): { title: string; content: string } {
  const title = pickTitle(html);
  const content = htmlToMarkdown(html);
  return { title, content };
}
