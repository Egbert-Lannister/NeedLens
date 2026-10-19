/** Source-shape policy, not an AI-detector or a truth/confidence score.
 * Recompute from original fields for old and new material. Metadata is never authority.
 */
export const SOURCE_MATERIAL_POLICY = "original-source-material-profile-v1";
export type MaterialProfileInput = { text: string; title?: string; url?: string; sourceId?: string; metadata?: unknown };
export type UpstreamIssueLead = {
  sourceId: "github"; kind: "issue"; url: string; owner: string; repository: string; issueNumber: string;
  verified: false; discoveryMethod: "embedded_original_issue_link";
  /** Exact local original context, never an independent source or fetched body. */
  context: { text: string; start: number; end: number; urlStart: number; urlEnd: number };
};
export type SourceMaterialProfile = {
  policyVersion: typeof SOURCE_MATERIAL_POLICY;
  classification: "generated_aggregate" | "unclassified";
  discoveryOnly: boolean;
  reasons: string[];
  upstreamTruncated: boolean;
  /** All valid deduplicated issue URLs. Windowing belongs to the server planner. */
  upstreamLeads: UpstreamIssueLead[];
  counts: { issueUrls: number; pullRequestUrls: number; referencedRepositories: number; rejectedGithubUrls: number };
};

const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const OWNER = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?";
const REPO = "[A-Za-z0-9_.-]{1,100}";
const PATH = new RegExp(`^/(${OWNER})/(${REPO})/(issues|pull)/([1-9][0-9]*)(?:/)?$`);
const FRAGMENT = /^#(?:issuecomment-[0-9]+|issue-[0-9]+|pullrequestreview-[0-9]+|discussion_r[0-9]+)$/;

function githubTarget(raw: string) {
  if (INVISIBLE_OR_CONTROL.test(raw) || /[^\x21-\x7e]/.test(raw)) return;
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return; }
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com" || parsed.port || parsed.username || parsed.password || parsed.search || (parsed.hash && !FRAGMENT.test(parsed.hash))) return;
  // URL parsing must not repair path separators, escapes, dot segments or whitespace.
  if (!/^https:\/\/github\.com\//i.test(raw) || raw.includes("\\") || raw.includes("%")) return;
  const rawPath = raw.slice(raw.indexOf("/", 8)).split("#")[0];
  if (rawPath !== parsed.pathname) return;
  const match = PATH.exec(parsed.pathname);
  if (!match || match[2] === "." || match[2] === "..") return;
  return { owner: match[1], repository: match[2], kind: match[3] as "issues" | "pull", number: match[4] };
}

/** Never normalize/deobfuscate zero-width URLs or synthesize an issue URL from #N. */
function originalGithubLinks(original: string, ownUrl?: string) {
  const leads = new Map<string, UpstreamIssueLead>(), pullRequests = new Set<string>(), repositories = new Set<string>();
  let rejected = 0;
  // Full tokens: do not recover a valid prefix of an invalid URL, nor a URL nested
  // inside another URL/query, javascript: or an email-like token.
  const tokens = /(?<![\w:/@])https?:\/\/[^\s<>()[\]`"'，。]+/giu;
  for (const match of original.matchAll(tokens)) {
    const raw = match[0];
    const target = githubTarget(raw);
    if (!target) { if (/github/i.test(raw)) rejected++; continue; }
    const repositoryKey = `${target.owner}/${target.repository}`.toLowerCase();
    repositories.add(repositoryKey);
    const identity = `${repositoryKey}/${target.kind}/${target.number}`;
    if (target.kind === "pull") { pullRequests.add(identity); continue; }
    const own = ownUrl ? githubTarget(ownUrl) : undefined;
    if (own && own.kind === "issues" && `${own.owner}/${own.repository}`.toLowerCase() === repositoryKey && own.number === target.number) continue;
    if (leads.has(identity)) continue;
    const start = Math.max(0, match.index! - 180), end = Math.min(original.length, match.index! + raw.length + 180);
    leads.set(identity, { sourceId: "github", kind: "issue", url: raw, owner: target.owner, repository: target.repository, issueNumber: target.number,
      verified: false, discoveryMethod: "embedded_original_issue_link",
      context: { text: original.slice(start, end), start, end, urlStart: match.index!, urlEnd: match.index! + raw.length } });
  }
  return { upstreamLeads: [...leads.values()], counts: { issueUrls: leads.size, pullRequestUrls: pullRequests.size, referencedRepositories: repositories.size, rejectedGithubUrls: rejected } };
}

/** Explicit upstream disclosure only; an arbitrary long body is not evidence of truncation. */
function declaresUpstreamTruncation(original: string): boolean {
  const tail = original.slice(-4096);
  const limit = /(?:内容|报告|正文)[^\n。！？]{0,80}(?:超过|超出|达到)[^\n。！？]{0,80}(?:GitHub\s*Issue[^\n。！？]{0,20}(?:上限|限制)|(?:字符|长度|大小)(?:上限|限制))/i.test(tail)
    || /(?:content|report|body)[^\n.]{0,80}(?:exceed(?:s|ed)?|truncat(?:ed|ion)|cut short)[^\n.]{0,80}(?:GitHub\s+issue[^\n.]{0,30}(?:limit|maximum)|(?:character|length|size)[^\n.]{0,20}limit)/i.test(tail);
  const completeElsewhere = /(?:完整(?:报告|内容|正文)|全文)[^\n。！？]{0,100}(?:见|参见|查看|文件|链接)|(?:full|complete)\s+(?:report|content|text)[^\n.]{0,100}(?:see|available|file|markdown|link)|see\s+[^\n.]{0,80}(?:file|markdown|link)[^\n.]{0,40}\bfor\s+the\s+(?:full|complete)\s+(?:report|content|text)/i.test(tail);
  return limit && completeElsewhere;
}

/** A report's own heading, not an issue title merely mentioning a digest product. */
function reportTitleIdentity(value: string): string | undefined {
  const identity = value.trim().replace(/^#{1,3}\s+/, "").replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/\s+\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?:\s+UTC)?)?\s*$/i, "").trim();
  // Anchor the report noun at the end. "Daily digest incorrectly closes issues"
  // is an ordinary bug report, even when it reproduces generation metadata.
  if (!/^[\p{L}\p{N} _./-]{0,80}(?:日报|周报|生态简报|动态简报|聚合报告|摘要汇总|(?:daily|weekly)\s+(?:digest|report|summary|roundup)|(?:activity|ecosystem)\s+(?:digest|report|summary)|digest)$/iu.test(identity)) return;
  return identity.toLowerCase().replace(/\s+/g, " ");
}

export function profileEvidenceMaterial(input: MaterialProfileInput): SourceMaterialProfile {
  const original = typeof input.text === "string" ? input.text : "", opening = original.slice(0,2500);
  const firstLine = opening.split(/\r?\n/).find(line=>line.trim()) || "";
  const headingIdentity = /^\s*#{1,3}\s+/.test(firstLine) ? reportTitleIdentity(firstLine) : undefined;
  const titleIdentity = typeof input.title === "string" ? reportTitleIdentity(input.title) : undefined;
  const ownTarget = typeof input.url === "string" ? githubTarget(input.url) : undefined;
  // V1 automatic exclusion is authorized only for a real GitHub issue body.
  // A quoted digest in an interview, import or reply must remain analyzable.
  const supportedBody = input.sourceId === "github" && ownTarget?.kind === "issues" && !input.url!.includes("#");
  const titleDigest = !!titleIdentity && headingIdentity === titleIdentity;
  const generatedOpening = /(?:^|[|｜>])\s*(?:生成时间|生成于|generated(?:\s+(?:at|on))?|generation\s+time)\s*[:：]\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s|$)/im.test(opening);
  const links = originalGithubLinks(original,input.url);
  const declaredProjects = [...opening.matchAll(/(?:覆盖项目|项目覆盖|projects?\s+covered|repositories\s+covered)\s*[:：]\s*([0-9]+)/gi)].some(match=>Number(match[1])>=2);
  const activityCounts = /\bIssues?\s*[:：]\s*[0-9]+/i.test(opening) && /\bPRs?\s*[:：]\s*[0-9]+/i.test(opening);
  const multiRepositoryLinks = links.counts.referencedRepositories >= 2 && links.counts.issueUrls + links.counts.pullRequestUrls >= 3;
  const declaredMultiProjectActivity = declaredProjects && activityCounts;
  const discoveryOnly = supportedBody && titleDigest && generatedOpening && activityCounts && (multiRepositoryLinks || declaredMultiProjectActivity);
  const reasons: string[] = [];
  if (discoveryOnly) {
    reasons.push("github_issue_body_scope", "own_report_title_and_heading", "structured_generation_timestamp", "structured_issue_and_pr_counts");
    if (multiRepositoryLinks) reasons.push("multiple_repository_issue_or_pr_references");
    if (declaredMultiProjectActivity) reasons.push("declared_multi_project_activity_counts");
  }
  const upstreamTruncated = declaresUpstreamTruncation(original);
  if (upstreamTruncated) reasons.push("explicit_upstream_truncation_disclosure");
  return { policyVersion: SOURCE_MATERIAL_POLICY, classification: discoveryOnly ? "generated_aggregate" : "unclassified", discoveryOnly, reasons, upstreamTruncated, ...links };
}

/** Ignores a stored classification, including a forged false/true flag. */
export const isDiscoveryOnlyEvidence = (input: MaterialProfileInput): boolean => profileEvidenceMaterial(input).discoveryOnly;

/** Persist compact hints; original text remains authoritative and contexts are recomputed. */
export function materialProfileMetadata(profile: SourceMaterialProfile) {
  return { policyVersion: profile.policyVersion, classification: profile.classification, discoveryOnly: profile.discoveryOnly, reasons: profile.reasons,
    upstreamTruncated: profile.upstreamTruncated, upstreamIssueUrls: profile.upstreamLeads.map(lead=>lead.url), counts: profile.counts,
    scope: "Source-shape inference only; no underlying AI identity verified. Embedded targets are unverified discovery leads, not fetched primary evidence." };
}
