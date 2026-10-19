import type { EvidenceRecord } from "../types";
import { marketAttributionContext } from "../market-provenance";

/** Metadata is display data, not Markdown, an evidence token or an exact quote. */
function display(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "未知 / Unknown";
  return raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, c => c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .replace(/&/g, "&amp;").replace(/[<>"'\[\]()*_`#!|\\]/g, c => `&#${c.charCodeAt(0)};`);
}

function link(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return display(raw);
  try {
    const url = new URL(raw);
    if (!["https:", "http:"].includes(url.protocol)) return display(raw);
    // CommonMark rewrites [] and backslashes, corrupting IPv6 or signed URL
    // bytes. Entity display preserves the visible address without raw evidence
    // markers; encoded scheme/domain punctuation also prevents GFM autolinking.
    if (/[\[\]\\]/.test(url.href)) {
      const literal = display(raw).replace(/[:.]/g, c => `&#${c.charCodeAt(0)};`);
      return `${literal}（仅显示原地址；Markdown 会改写目标，未生成链接）`;
    }
    // Render the URL we validated: raw backslashes/whitespace can otherwise change authority.
    // Escape entities after URL serialization so Markdown cannot reinterpret &...; in a target.
    // Do not additionally rewrite serialized path/query characters such as ().
    const href = url.href.replace(/&/g, "&amp;");
    return `[${display(raw)}](<${href}>)`;
  } catch { return display(raw); }
}

const recorded = (value: unknown): value is string => typeof value === "string" && !!value.trim();
/** Machine IDs must survive artifact scanners unchanged; unsafe IDs are only display text. */
export const reportEvidenceReference = (id: string) => /^[A-Za-z0-9_-]+$/.test(id)
  ? `[evidence:${id}]` : `evidence ID（仅显示）: ${display(id)}`;
type Group = { label: string; title: string; value: string; records: EvidenceRecord[]; isUrl: boolean };

/** Exact recorded-field matches only. Never derives a parent, thread or person. */
export function buildReportSourceProvenance(evidence: EvidenceRecord[], citedIds: string[]) {
  const byId = new Map(evidence.map(e => [e.id, e]));
  const counts = new Map<string, number>();
  for (const id of citedIds) counts.set(id, (counts.get(id) || 0) + 1);
  const cited = [...counts.keys()].map(id => byId.get(id)).filter((e): e is EvidenceRecord => !!e);
  const groups: Group[] = [];
  const memberships = new Map<string, string[]>();
  const fields = [
    { key: "canonicalUrl", label: "共用已记录 Canonical URL（页面／讨论定位，不推断线程关系）", prefix: "P", isUrl: true },
    { key: "author", label: "同平台作者字符串相同（身份未认证，不等于同一人）", prefix: "A", isUrl: false },
    { key: "parentId", label: "同平台原始 parentId 保存值相同（不补全父子关系）", prefix: "R", isUrl: false },
  ] as const;
  for (const field of fields) {
    const buckets = new Map<string, EvidenceRecord[]>();
    for (const e of cited) {
      const value = e[field.key];
      // A missing platform/value must not merge otherwise unrelated records.
      if (!recorded(e.sourceId) || !recorded(value)) continue;
      const key = JSON.stringify([e.sourceId, value]);
      const bucket = buckets.get(key) || [];
      bucket.push(e); buckets.set(key, bucket);
    }
    let ordinal = 0;
    for (const records of buckets.values()) {
      if (records.length < 2) continue;
      const label = `${field.prefix}${++ordinal}`;
      groups.push({ label, title: `${field.label} · sourceId: ${display(records[0].sourceId)}`, value: records[0][field.key]!, records, isUrl: field.isUrl });
      for (const e of records) memberships.set(e.id, [...(memberships.get(e.id) || []), label]);
    }
  }
  function renderSource(e: EvidenceRecord) {
    const rawId = e.metadata?.rawExternalId;
    const rawExternalId = typeof rawId === "number" && Number.isFinite(rawId) ? String(rawId) : rawId;
    const relations = memberships.get(e.id);
    const count = counts.get(e.id) || 1;
    const attribution = marketAttributionContext(e.metadata).marketAttribution;
    const marketLabel = attribution === "user_attested" ? "用户声明，未独立验证" : attribution === "unknown" ? "未验证" : e.metadata?.marketVerified === true ? "来源标记已验证" : "未验证";
    return [
      `来源原文 URL: ${link(e.url)} · 已记录 Canonical URL（页面／讨论定位）: ${link(e.canonicalUrl)}`,
      `作者（来源字符串，身份未认证）: ${display(e.author)} · 发布日期（来源记录）: ${display(e.publishedAt)} · 采集日期: ${display(e.retrievedAt)}`,
      `原文身份: ${reportEvidenceReference(e.id)} · sourceId: ${display(e.sourceId)} · externalId（保存值）: ${display(e.externalId)} · rawExternalId（来源原始 ID）: ${display(rawExternalId)} · 原始 parentId（保存值，未提供则未知）: ${display(e.parentId)}`,
      `材料类型: ${display(e.kind)} · 语言: ${display(e.language)} · 地域记录（${marketLabel}）: ${display(e.market)} · 完整度: ${display(e.completeness)}`,
      ...(count > 1 ? [`重复引用: 此原文记录在本报告引用 ${count} 次（含 AI 核验记录）；不是 ${count} 个独立来源。`] : []),
      ...(relations ? [`来源关系索引: ${relations.join(" / ")}（共享记录字段，不是独立来源计数）。`] : []),
      ...(e.metadata?.replyRelation === "topic_parent_only" ? ["回复关系记录: 仅主题父级；没有已记录的回复对象，不从 @ 提及推断父子关系。"] : []),
    ].join("\n\n");
  }
  const relationshipIndex = groups.length ? [
    "## 来源关系索引 / Recorded source relationships",
    "仅对本报告引用的原文记录按同平台、完全相同的已保存字段列组。相同作者字符串不认证身份；相同页面或 parentId 不证明原文独立，也不补全缺失关系。不同组也不代表独立来源。",
    ...groups.map(group => `- ${group.label} · ${group.title}: ${group.isUrl ? link(group.value) : display(group.value)}\n  原文记录: ${group.records.map(e => reportEvidenceReference(e.id)).join(" ")}`),
  ].join("\n\n") : "";
  return { renderSource, relationshipIndex };
}
