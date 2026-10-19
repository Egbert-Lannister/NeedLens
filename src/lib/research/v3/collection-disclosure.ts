import { createHash } from "node:crypto";
import { canonicalEvidenceUrl } from "../evidence";
import { profileEvidenceMaterial } from "../source-material-profile";
import type { EvidenceRecord, ResearchPlan, SourceStatus } from "../types";
import { isExcluded } from "./types";

type TaskRow = { id: string; spec: string; status: string; attempts: number; result: string | null; startedAt?: Date | null };
type CheckpointRow = { id: string; sourceId: string; request: string; status: string; pagesRead: number };
type Target = { identity: string; url: string | null; redacted: boolean };
type Scope = { language: string; region: string; hypothesisIds: string[] };
type MaterialLink = Scope & { id: string; completeness: string; languageVerified: boolean; marketVerified: boolean };
type TaskDisclosure = Scope & {
  id: string; sourceId: string; kind: string; query: string; targets: Target[];
  status: string; attempts: number; attempted: boolean; resultStatus: string;
  body: string; replies: string; malformed: boolean;
};
type Lead = Scope & {
  id: string; materialId: string; sourceId: string; title: string; target: Target;
  snippetPreview: string; originalChars: number; previewChars: number; previewRedacted: boolean;
  languageVerified: boolean; marketVerified: boolean;
  taskIds: string[]; matchedMaterials: MaterialLink[];
  collectionState: "material_recorded" | "attempted_without_matching_material" | "queued" | "not_scheduled";
};

/** Server-only report metadata. This is not a model input, finding or citation registry. */
export type CollectionDisclosure = {
  protocol: "server_collection_disclosure_v1";
  stopReason: string;
  materialCount: number; excludedCount: number; languageUnverifiedCount: number; regionUnverifiedCount: number;
  leads: Lead[]; tasks: TaskDisclosure[];
  discoveryIndexes?: Array<Scope & { materialId: string; sourceId: string; target: Target; title: string;
    classification: string; reasons: string[]; storedCharacters: number; upstreamTruncated: boolean;
    rejectedGithubUrls: number; pullRequestUrls: number;
    linkedOriginals: Array<{ target: Target; taskIds: string[]; materialIds: string[]; collectionState: Lead["collectionState"] }> }>;
  sources: Array<{ sourceId: string; approved: boolean; attemptedDiscover: number; attemptedExtract: number;
    materialCount: number; nonSnippetCount: number; languageUnverifiedCount: number; regionUnverifiedCount: number;
    latestStatus: string; discovery: string; detail: string; replies: string }>;
  remaining: Array<Scope & { id: string; sourceId: string; query: string; targets: Target[]; pagesRead: number; malformed: boolean }>;
};

const statuses = new Set(["available", "needs_configuration", "needs_login", "access_denied", "rate_limited", "blocked", "partial", "empty", "unsupported", "failed", "unverified"]);
const taskStatuses = new Set(["pending", "running", "completed", "failed", "cancelled", "paused"]);
const bodyStatuses = new Set(["complete", "partial", "unavailable", "unknown"]);
const replyStatuses = new Set(["none_confirmed", "unavailable", "partial", "complete_for_requested_scope", "unknown"]);
const stops = new Set(["questions_answered", "user_evidence_required", "no_new_evidence", "actionable_sources_exhausted"]);
const value = (x: unknown): string => typeof x === "string" ? x : "";
const allowed = (x: unknown, set: Set<string>) => typeof x === "string" && set.has(x) ? x : "unknown";
const count = (x: number) => Number.isSafeInteger(x) && x >= 0 ? x : 0;
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function object(x: unknown): Record<string, unknown> | null { return x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null; }
function parse(x: string | null) { try { return object(JSON.parse(x || "null")); } catch { return null; } }
function http(raw: string) { try { const u = new URL(raw); return ["https:", "http:"].includes(u.protocol) ? u : null; } catch { return null; } }
function identity(raw: string) { return http(raw) ? canonicalEvidenceUrl(raw) : null; }
function target(raw: string): Target {
  const original = identity(raw), url = http(raw);
  // Matching uses the unredacted identity. Display sanitization cannot merge targets.
  const result: Target = { identity: hash(original || raw), url: null, redacted: true };
  if (!url) return result;
  url.username = ""; url.password = ""; url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/token|key|secret|auth|sig|session|cookie|credential|passw|passwd|pwd|code|jwt|bearer|sas/i.test(key)) url.searchParams.delete(key);
  result.url = url.toString(); result.redacted = result.url !== raw;
  return result;
}
function displayData(raw: string) {
  // Queries/titles can themselves contain copied URLs; they are display data,
  // never originals used for an exact quotation or target-identity comparison.
  return raw.replace(/https?:\/\/[^\s<>"']+/gi, url => target(url).url || "[URL omitted]")
    .replace(/\bauthorization\s*[:=]\s*(?:bearer|basic)\s+[^\s,;]+/gi, "authorization=[redacted]")
    .replace(/\b((?:api[_-]?)?key|access[_-]?token|token|secret|password|passwd|pwd|authorization|cookie|sig)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]");
}
function scope(record: Record<string, unknown>, hypothesisIds: Set<string>): Scope {
  return { language: value(record.language) || "unknown", region: value(record.region) || "unspecified",
    hypothesisIds: Array.isArray(record.hypothesisIds) ? [...new Set(record.hypothesisIds.filter((id): id is string => typeof id === "string" && hypothesisIds.has(id)))] : [] };
}
function urls(spec: Record<string, unknown>) { return [...new Set([value(spec.url), ...(Array.isArray(spec.urls) ? spec.urls.map(value) : [])].filter(Boolean))]; }

/** Reads all authorized, non-excluded materials, not the evaluator's bounded window.
 * A matching stored document only proves collection, never semantic qualification.
 * Raw connector errors/warnings/reasons/headers are deliberately not read.
 */
export function buildCollectionDisclosure(input: {
  plan: ResearchPlan; evidence: EvidenceRecord[]; tasks: TaskRow[]; checkpoints?: CheckpointRow[];
  sourceStatuses?: SourceStatus[]; stopReason?: string | null;
}): CollectionDisclosure {
  const hypotheses = new Set(input.plan.hypotheses.map(h => h.id));
  const evidence = input.evidence.filter(e => !isExcluded(e));
  const rawTasks = input.tasks.map(row => {
    const spec = parse(row.spec), result = parse(row.result), coverage = object(result?.coverage);
    const rawUrls = urls(spec || {});
    const disclosure: TaskDisclosure = {
      id: row.id, sourceId: value(spec?.sourceId) || "unknown", kind: allowed(spec?.kind, new Set(["discover", "extract"])),
      query: displayData(value(spec?.query)), ...scope(spec || {}, hypotheses), targets: rawUrls.map(target),
      status: allowed(row.status, taskStatuses), attempts: count(row.attempts), attempted: count(row.attempts) > 0 || !!row.startedAt,
      resultStatus: allowed(result?.status, statuses), body: allowed(coverage?.body, bodyStatuses), replies: allowed(coverage?.replies, replyStatuses),
      malformed: !spec || (!!row.result && !result),
    };
    return { disclosure, identities: rawUrls.map(identity).filter((u): u is string => u !== null) };
  });
  const leads: Lead[] = evidence.filter(e => e.kind === "search_snippet").map(e => {
    const key = identity(e.canonicalUrl || e.url);
    const tasks = rawTasks.filter(t => key && t.disclosure.sourceId === e.sourceId && t.disclosure.kind === "extract" && t.identities.includes(key));
    const matched = evidence.filter(other => key && other.sourceId === e.sourceId && other.kind !== "search_snippet" && other.text.trim() && identity(other.canonicalUrl || other.url) === key);
    const rawPreview = e.text.slice(0, 600), snippetPreview = displayData(rawPreview);
    return {
      id: `lead-${hash(e.sourceId + "\0" + e.id).slice(0, 20)}`, materialId: e.id, sourceId: e.sourceId, title: displayData(e.title || "（无标题）"), target: target(e.url),
      snippetPreview, originalChars: e.text.length, previewChars: rawPreview.length, previewRedacted: snippetPreview !== rawPreview,
      ...scope({ language: e.language, region: e.market, hypothesisIds: e.hypothesisIds }, hypotheses),
      languageVerified: e.metadata?.languageVerified === true, marketVerified: e.metadata?.marketVerified === true,
      taskIds: tasks.map(t => t.disclosure.id),
      matchedMaterials: matched.map(m => ({ id: m.id, completeness: m.completeness, ...scope({ language: m.language, region: m.market, hypothesisIds: m.hypothesisIds }, hypotheses), languageVerified: m.metadata?.languageVerified === true, marketVerified: m.metadata?.marketVerified === true })),
      collectionState: matched.length ? "material_recorded" : tasks.some(t => t.disclosure.attempted) ? "attempted_without_matching_material" : tasks.length ? "queued" : "not_scheduled",
    };
  });
  const sourceIds = [...new Set([...input.plan.sourceIds, ...evidence.map(e => e.sourceId), ...rawTasks.map(t => t.disclosure.sourceId)])];
  return {
    protocol: "server_collection_disclosure_v1", stopReason: input.stopReason ? allowed(input.stopReason, stops) : "awaiting_confirmation",
    materialCount: evidence.length, excludedCount: input.evidence.length - evidence.length,
    languageUnverifiedCount: evidence.filter(e => e.metadata?.languageVerified !== true).length,
    regionUnverifiedCount: evidence.filter(e => !e.market || e.metadata?.marketVerified !== true).length,
    leads, tasks: rawTasks.map(t => t.disclosure),
    discoveryIndexes: evidence.flatMap(e => {
      const profile = profileEvidenceMaterial(e);
      if (!profile.discoveryOnly) return [];
      return [{ materialId: e.id, sourceId: e.sourceId, target: target(e.url), title: displayData(e.title || "（无标题）"),
        ...scope({ language: e.language, region: e.market, hypothesisIds: e.hypothesisIds }, hypotheses),
        classification: profile.classification, reasons: profile.reasons, storedCharacters: e.text.length,
        upstreamTruncated: profile.upstreamTruncated, rejectedGithubUrls: profile.counts.rejectedGithubUrls, pullRequestUrls: profile.counts.pullRequestUrls,
        linkedOriginals: profile.upstreamLeads.map(lead => {
          const key = identity(lead.url), tasks = rawTasks.filter(t => key && t.disclosure.sourceId === lead.sourceId && t.disclosure.kind === "extract" && t.identities.includes(key));
          const matched = evidence.filter(other => key && other.sourceId === lead.sourceId && other.kind !== "search_snippet" && other.text.trim() && identity(other.canonicalUrl || other.url) === key);
          return { target: target(lead.url), taskIds: tasks.map(t => t.disclosure.id), materialIds: matched.map(m => m.id),
            collectionState: matched.length ? "material_recorded" as const : tasks.some(t => t.disclosure.attempted) ? "attempted_without_matching_material" as const : tasks.length ? "queued" as const : "not_scheduled" as const };
        }) }];
    }),
    sources: sourceIds.map(sourceId => {
      const records = evidence.filter(e => e.sourceId === sourceId), tasks = rawTasks.filter(t => t.disclosure.sourceId === sourceId).map(t => t.disclosure);
      const latest = input.sourceStatuses?.find(s => s.sourceId === sourceId);
      return { sourceId, approved: input.plan.sourceIds.includes(sourceId), attemptedDiscover: tasks.filter(t => t.kind === "discover" && t.attempted).length,
        attemptedExtract: tasks.filter(t => t.kind === "extract" && t.attempted).length, materialCount: records.length, nonSnippetCount: records.filter(e => e.kind !== "search_snippet").length,
        languageUnverifiedCount: records.filter(e => e.metadata?.languageVerified !== true).length, regionUnverifiedCount: records.filter(e => !e.market || e.metadata?.marketVerified !== true).length,
        latestStatus: allowed(latest?.status, statuses), discovery: allowed(latest?.discovery, statuses), detail: allowed(latest?.detail, statuses), replies: allowed(latest?.replies, statuses) };
    }),
    remaining: (input.checkpoints || []).filter(c => c.status === "available").map(c => {
      const spec = parse(c.request);
      return { id: c.id, sourceId: c.sourceId, query: displayData(value(spec?.query)), targets: urls(spec || {}).map(target), pagesRead: count(c.pagesRead), malformed: !spec, ...scope(spec || {}, hypotheses) };
    }),
  };
}

/** Data labels cannot inject Markdown, HTML or the report's [evidence:ID] syntax. */
function text(raw: string) {
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/&/g, "&amp;").replace(/[<>"'\[\]()*_`#!|\\]/g, c => `&#${c.charCodeAt(0)};`);
}
function link(t: Target) {
  const label = `目标 ${t.identity}`;
  if (!t.url) return `${label}（非 HTTP(S) 或无效 URL，未展示）`;
  const href = t.url.replace(/[<>()[\]"'`\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${label} · [${text(t.url)}](<${href}>)${t.redacted ? "（显示 URL 已规范化／移除敏感参数）" : ""}`;
}
const formatScope = (s: Scope) => `请求／材料语言: ${text(s.language)} · 地域: ${text(s.region)} · 关联假设: ${s.hypothesisIds.map(text).join(", ") || "未登记"}`;
const verified = (language: boolean, market: boolean) => `采集元数据语言: ${language ? "标记已核验" : "未验证"} · 地域: ${market ? "标记已核验" : "未验证"}`;
const leadStates = {
  material_recorded: "相同来源及 URL 存有非搜索摘要材料；不表示正文完整、回复完整或事实合格",
  attempted_without_matching_material: "已尝试目标抽取，但无匹配的非搜索摘要材料",
  queued: "已登记目标抽取任务，尚未尝试",
  not_scheduled: "未登记匹配的目标抽取任务",
};

export function renderCollectionDisclosure(disclosure: CollectionDisclosure) {
  const d = disclosure;
  const lines = ["## 采集披露与剩余范围 / Collection disclosure and remaining scope",
    "以下由服务器根据采集记录生成，不是模型结论。发现线索、访问状态和存有材料均不构成支持／反对、付费或市场充分度证据；来源访问失败不等于需求不存在。语言不是地域来源证明。",
    `停止原因: ${text(d.stopReason)}。已盘点本研究版本 ${d.materialCount} 项授权且未排除材料的采集元数据（不是正文／语义全检）；已排除或撤回材料不在披露范围内，此处不统计其总数。语言未验证 ${d.languageUnverifiedCount} 项，地域未验证 ${d.regionUnverifiedCount} 项（缺少明确核验标记也按未验证披露）。材料条数不代表独立来源数。`,
    "### 尚待核验的发现线索 / Discovery leads",
    "以下仅为搜索发现记录，不是正文引用或已审核事实。即使同一 URL 已存材料，仍需按语言、地域、完整度及具体论断核验；不同市场不互相填补缺口。"];
  if (!d.leads.length) lines.push("没有记录到搜索发现线索；这不表示没有相关内容。");
  for (const lead of d.leads) {
    lines.push(`- 线索 ${text(lead.id)} · 原始材料 ID: ${text(lead.materialId)} · 来源: ${text(lead.sourceId)} · 标题（来源数据）: ${text(lead.title)}`,
      `  ${link(lead.target)} · ${formatScope(lead)} · ${verified(lead.languageVerified, lead.marketVerified)}`,
      `  搜索结果摘要预览（非已核验正文，不用于结论）：${text(lead.snippetPreview)}。原摘要 ${lead.originalChars} 字符，显示其前 ${lead.previewChars} 字符${lead.previewChars < lead.originalChars ? "（已截断）" : ""}${lead.previewRedacted ? "；显示已脱敏，不是逐字引用" : ""}；Markdown／HTML 按数据转义。`,
      `  采集状态: ${leadStates[lead.collectionState]}。匹配任务: ${lead.taskIds.map(text).join(", ") || "无"}。`);
    for (const m of lead.matchedMaterials) lines.push(`  已存材料 ID: ${text(m.id)} · 完整度: ${text(m.completeness)} · ${formatScope(m)} · ${verified(m.languageVerified, m.marketVerified)}`);
  }
  if (d.discoveryIndexes?.length) {
    lines.push("### 聚合索引与未访问原文 / Aggregate indexes and unvisited originals",
      "以下来源因明确生成标记与跨项目汇总结构，只用作发现索引，不作为用户／维护者原话或独立事实。保留完整已采文本；这不是对底层 AI 身份的鉴定。源中链接的描述不是已取得的原文，也不能用来推断需求不存在。未调度、失败或已存材料逐项区分；已存不代表语义验收。含不可见字符的地址不修复后擅自访问，PR 地址不冒充 issue 抽取能力。");
    for (const index of d.discoveryIndexes) {
      lines.push(`- 原始材料 ID: ${text(index.materialId)} · ${text(index.title)} · ${link(index.target)} · ${formatScope(index)}`,
        `  分类=${text(index.classification)}；原文结构依据=${index.reasons.map(text).join(", ")}；已存 ${index.storedCharacters} 字符；上游明确截断=${index.upstreamTruncated ? "是（已采部分不等于完整报告）" : "未检出声明（不额外保证完整）"}；合法 issue 链接 ${index.linkedOriginals.length}；PR 链接 ${index.pullRequestUrls}；拒绝解析的 GitHub 地址 ${index.rejectedGithubUrls}。`);
      for (const linked of index.linkedOriginals) lines.push(`  - ${link(linked.target)} · ${leadStates[linked.collectionState]} · 任务 ${linked.taskIds.map(text).join(", ") || "无"} · 已存材料 ${linked.materialIds.map(text).join(", ") || "无"}`);
    }
  }
  lines.push("### 来源覆盖 / Source coverage", "任务次数仅表示本研究版本的实际尝试；最近状态可能来自检查或某个任务，不代表该来源所有目标可用。已有导入材料也不证明本轮访问成功。");
  for (const s of d.sources) lines.push(`- 来源 ${text(s.sourceId)} · ${s.approved ? "计划内" : "已有材料／任务"} · 尝试发现 ${s.attemptedDiscover} / 抽取 ${s.attemptedExtract}${!s.attemptedDiscover && !s.attemptedExtract ? "（本版本尚未尝试）" : ""} · 材料 ${s.materialCount}（非搜索摘要 ${s.nonSnippetCount}，非合格事实计数） · 语言未验证 ${s.languageUnverifiedCount} / 地域未验证 ${s.regionUnverifiedCount} · 最近状态 ${s.latestStatus}; discover=${s.discovery}; extract=${s.detail}; replies=${s.replies}`);
  lines.push("### 逐任务实际范围 / Task-level collection status", "completed 仅表示任务结束；available 不是事实核验。多 URL 任务状态为整批状态，不能赋给每个目标；目标是否存有材料见上方精确匹配。回复 none_confirmed=确认无回复，unknown=未知，unavailable=不可访问，partial=部分，complete_for_requested_scope=请求范围内完成。失败原因只显示安全状态码，不复制原始错误、请求头或响应。查询是来源数据。");
  for (const t of d.tasks) lines.push(`- 任务 ${text(t.id)} · 来源 ${text(t.sourceId)} · ${t.kind} · ${formatScope(t)} · 查询: ${text(t.query) || "未登记"}`,
    `  任务状态=${t.status}; 尝试次数=${t.attempts}; ${t.attempted ? "已尝试" : "未尝试"}; 采集返回=${t.resultStatus}; 正文=${t.body}; 回复=${t.replies}${t.malformed ? "; 记录不可解析，范围未知" : ""}`,
    ...t.targets.map(u => "  " + link(u)));
  if (!d.tasks.length) lines.push("没有登记采集任务，不能据此声称来源已穷尽。");
  lines.push("### 尚未完成的续采 / Remaining registered batches");
  for (const c of d.remaining) lines.push(`- 检查点 ${text(c.id)} · 来源 ${text(c.sourceId)} · 已提交 ${c.pagesRead} 批 · ${formatScope(c)} · 查询: ${text(c.query) || "未登记"}${c.malformed ? " · 记录不可解析，范围未知" : ""}`, ...c.targets.map(u => "  " + link(u)));
  if (!d.remaining.length) lines.push("没有登记可继续的检查点；未尝试、失败、部分或空结果仍以上述记录为准，这不表示穷尽平台或回复。");
  return lines.join("\n\n");
}
