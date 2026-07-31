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
  return "";
}

function pickMainHtml(html: string) {
  const cleaned = html.replace(BLOCKED_TAGS, " ");
  const candidates = [
    /<article\b[^>]*>([\s\S]*?)<\/article>/i,
    /<main\b[^>]*>([\s\S]*?)<\/main>/i,
    /<div[^>]+role=["']main["'][^>]*>([\s\S]*?)<\/div>/i,
    /<body\b[^>]*>([\s\S]*?)<\/body>/i,
  ];
  for (const pattern of candidates) {
    const match = cleaned.match(pattern);
    if (match?.[1] && match[1].replace(/<[^>]+>/g, "").trim().length > 80) {
      return match[1];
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
