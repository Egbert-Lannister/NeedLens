import { resolveCredentials, resolveGithubToken } from "@/lib/user-credentials";
import { ConnectorError, jsonFetch } from "../connectors/transport";
import type { ConnectorContext } from "../types";
import type { DeepInput, DeepCheckpoint, DeepCollectionResult, SourceChange } from "./types";
import { arr, obj, str, text, date, id, ids, evidence, collected, type Json } from "./common";
import { profileEvidenceMaterial, materialProfileMetadata } from "../source-material-profile";
import { assertGitHubCommentIdentity, assertGitHubIssueIdentity, githubCommentPage, githubPublicPage, githubPublicTarget, githubPublicVerification, githubSearchPage, publicGitHubSearchItems, verifyPublicGitHubRepository } from "../connectors/github-public";

async function githubHeaders(context: ConnectorContext) {
  const token = resolveGithubToken(await resolveCredentials(context.userId));
  return { Accept: "application/vnd.github+json", "User-Agent": "Need2Code/0.7", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}
export async function github(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const headers = await githubHeaders(context);
  if (input.kind === "discover") {
    const url = githubSearchPage(input.query || "", 30, 1, cp.next);
    const page = await githubPublicPage(url, context, headers); const data = obj(page.data);
    const proposed = page.next ? githubSearchPage(input.query || "", 30, 1, page.next) : undefined;
    const seen = [...(cp.seen || []), url]; const next = proposed && !seen.includes(proposed) ? proposed : undefined;
    const allowed = await publicGitHubSearchItems(data.items, context, headers);
    const candidates = allowed.items.map(item => ({ sourceId: "github", url: str(item.html_url), title: str(item.title), snippet: str(item.body).slice(0, 500), language: input.language, region: input.region, discoveryMethod: "github_search_api" }));
    return { status: allowed.rejected ? candidates.length ? "partial" : "access_denied" : candidates.length ? "available" : "empty", candidates, continuation: next ? { ...cp, next, seen } : undefined, coverage: { body: "unknown", replies: "unknown", scope: "Public-only GitHub search API page; repository visibility verified before returning candidates; API result window may be capped" }, warnings: [...(allowed.rejected ? [`${allowed.rejected} search items were withheld because public repository identity could not be verified.`] : []), ...(data.incomplete_results ? ["GitHub marked this search incomplete."] : []), ...(proposed && !next ? ["Search cursor repeated; result window remains incomplete."] : [])] };
  }
  const target = githubPublicTarget(input.url!);
  const repository = await verifyPublicGitHubRepository(target, context, headers);
  const { owner, repository: repo, issue, api } = target;
  if (cp.phase === "body") {
    const data = issue ? obj((await githubPublicPage(`${api}/issues/${issue}`, context, headers)).data) : repository.metadata;
    if (issue) assertGitHubIssueIdentity(data, target);
    const hasReplies = issue && Number(data.comments) > 0;
    const externalId = `${issue ? "issue" : "repository"}:${id(data.id)}`;
    const body = str(issue ? data.body : data.description), title = str(issue ? data.title : data.full_name);
    const profile = issue ? profileEvidenceMaterial({ text: body, title, url: input.url, sourceId: "github" }) : undefined;
    const items = [evidence("github", input, body, { externalId, title, kind: issue ? profile?.discoveryOnly ? "article" : "discussion" : "product_description", completeness: profile?.upstreamTruncated ? "partial" : "full", author: str(obj(data.user).login), publishedAt: date(data.created_at), metadata: { rawExternalId: id(data.id), updatedAt: date(data.updated_at), state: data.state, publicRepositoryVerification: githubPublicVerification(repository), ...(profile ? { sourceMaterialProfile: materialProfileMetadata(profile) } : {}) } })];
    const warnings = [...(profile?.discoveryOnly ? ["Generated aggregate report: retained as discovery-only material, not direct user evidence; upstream issue links remain unverified and are not automatically queued."] : []), ...(profile?.upstreamTruncated ? ["Original declares upstream truncation; the full fetched body is preserved, but source completeness remains partial."] : [])];
    return { ...collected(items, { body: profile?.upstreamTruncated ? "partial" : "complete", replies: hasReplies ? "partial" : issue ? "none_confirmed" : "unavailable", scope: issue ? "Issue body and REST issue comments (not PR review threads)" : "Repository description only", ...(profile?.upstreamTruncated ? { reason: "Original explicitly states that full content is elsewhere because of an upstream issue size limit" } : {}) }, hasReplies ? { ...cp, phase: "replies", rootId: externalId, next: `${api}/issues/${issue}/comments?per_page=50&page=1` } : undefined, warnings), changes: [{ externalId, updatedAt: date(data.updated_at), observedAt: new Date().toISOString() }] };
  }
  if (!issue) throw new ConnectorError("unsupported", "Repository metadata has no issue-comment thread");
  const pageTarget = githubCommentPage(repository, 50, cp.next);
  const page = await githubPublicPage(pageTarget, context, headers);
  const proposed = page.next ? githubCommentPage(repository, 50, page.next) : undefined; const seen = [...(cp.seen || []), pageTarget]; const next = proposed && !seen.includes(proposed) ? proposed : undefined;
  const rows = arr(page.data); rows.forEach(row => assertGitHubCommentIdentity(row, target));
  const items = rows.map(row => evidence("github", input, str(row.body), { externalId: `comment:${id(row.id)}`, parentId: cp.rootId || `issue:${owner}/${repo}#${issue}`, url: str(row.html_url), author: str(obj(row.user).login), publishedAt: date(row.created_at), metadata: { rawExternalId: id(row.id), updatedAt: date(row.updated_at), publicRepositoryVerification: githubPublicVerification(repository) } }));
  return { ...collected(items, { body: "complete", replies: next || proposed ? "partial" : rows.length || cp.count ? "complete_for_requested_scope" : "none_confirmed", scope: "All issue-comment pages exposed by GitHub for this thread" }, next ? { ...cp, next, seen, count: (cp.count || 0) + rows.length } : undefined, proposed && !next ? ["Comment cursor repeated; coverage remains partial."] : []), changes: rows.map(row => ({ externalId: `comment:${id(row.id)}`, updatedAt: date(row.updated_at), observedAt: new Date().toISOString() })) };
}

export async function hackernews(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  if (input.kind === "discover") {
    const page = cp.page || 1; const data = await jsonFetch<Json>(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(input.query || "")}&tags=story&hitsPerPage=30&page=${page - 1}`, context);
    const candidates = arr(data.hits).map(row => ({ sourceId: "hackernews", url: `https://news.ycombinator.com/item?id=${id(row.objectID)}`, title: str(row.title), snippet: text(row.story_text), language: input.language, region: input.region, discoveryMethod: "algolia_hn_search" }));
    return { status: candidates.length ? "available" : "empty", candidates, continuation: page < Number(data.nbPages) ? { ...cp, page: page + 1 } : undefined, coverage: { body: "unknown", replies: "unknown", scope: "Algolia returned search window" }, warnings: [] };
  }
  const root = new URL(input.url!).searchParams.get("id");
  if (!root || !/^\d+$/.test(root)) throw new ConnectorError("unsupported", "Use an HN item URL");
  const queue = cp.ids || [root]; const batch = queue.slice(0, 20); const rest = queue.slice(20); const seen = new Set(cp.seen || []);
  // One bounded logical batch; a failure leaves the checkpoint unchanged for retry.
  const data = await Promise.all(batch.map(itemId => jsonFetch<Json | null>(`https://hacker-news.firebaseio.com/v0/item/${itemId}.json`, context)));
  const items = []; const changes: SourceChange[] = [];
  for (let i = 0; i < data.length; i++) {
    const row = data[i]; const itemId = batch[i]; seen.add(itemId);
    if (!row || row.dead || row.deleted) { changes.push({ externalId: itemId, deleted: true, observedAt: new Date().toISOString() }); continue; }
    for (const child of ids(row.kids)) if (!seen.has(child) && !batch.includes(child) && !rest.includes(child)) rest.push(child);
    if (str(row.text)) items.push(evidence("hackernews", input, text(row.text), { externalId: itemId, parentId: row.parent ? id(row.parent) : undefined, title: str(row.title), url: `https://news.ycombinator.com/item?id=${itemId}`, author: str(row.by), publishedAt: date(row.time), votes: typeof row.score === "number" ? row.score : undefined }));
  }
  const collectedReplies = (cp.count || 0) + items.filter(item => item.parentId).length;
  const rootUnavailable = batch.includes(root) && changes.some(change => change.externalId === root && change.deleted);
  return { ...collected(items, { body: rootUnavailable ? "unavailable" : "complete", replies: rootUnavailable ? "unknown" : rest.length ? "partial" : collectedReplies ? "complete_for_requested_scope" : "none_confirmed", scope: "Reachable Firebase item tree; deleted/dead item bodies are not recovered" }, rest.length ? { ...cp, phase: "replies", ids: rest, seen: [...seen], count: collectedReplies } : undefined), changes };
}

function stackSite(url: URL) {
  const host = url.hostname.replace(/^www\./, "");
  if (["stackoverflow.com", "superuser.com", "serverfault.com", "askubuntu.com"].includes(host)) return host.split(".")[0];
  if (/^[a-z0-9-]+\.stackexchange\.com$/.test(host)) return host.split(".")[0];
  throw new ConnectorError("unsupported", "Use a supported Stack Exchange question URL");
}
export async function stackexchange(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const parsed = input.url ? new URL(input.url) : null; const site = parsed ? stackSite(parsed) : "stackoverflow";
  const key = process.env.STACKEXCHANGE_KEY?.trim(); const common = `site=${site}&filter=withbody&pagesize=50&page=${cp.page || 1}${key ? `&key=${encodeURIComponent(key)}` : ""}`;
  const root = parsed?.pathname.match(/\/(?:questions|q)\/(\d+)/)?.[1];
  if (input.kind !== "discover" && !root) throw new ConnectorError("unsupported", "Use a Stack Exchange question URL");
  const phase = cp.phase === "replies" ? "question_comments" : cp.phase;
  const path = input.kind === "discover" ? `/search/advanced?sort=relevance&q=${encodeURIComponent(input.query || "")}&${common}` : phase === "body" ? `/questions/${root}?${common}` : phase === "question_comments" ? `/questions/${root}/comments?${common}` : phase === "answers" ? `/questions/${root}/answers?sort=creation&${common}` : `/answers/${cp.ids?.[0]}/comments?${common}`;
  const data = await jsonFetch<Json>(`https://api.stackexchange.com/2.3${path}`, context);
  if (data.error_id) throw new ConnectorError("failed", `Stack Exchange error ${id(data.error_id)}`);
  const rows = arr(data.items); const retryAfterMs = typeof data.backoff === "number" ? data.backoff * 1000 : undefined;
  if (input.kind === "discover") {
    const candidates = rows.map(row => ({ sourceId: "stackoverflow", url: str(row.link), title: text(row.title), snippet: text(row.body).slice(0, 500), language: input.language, region: input.region, discoveryMethod: "stackexchange_search_api" }));
    return { status: rows.length ? "available" : "empty", candidates, continuation: data.has_more ? { ...cp, page: (cp.page || 1) + 1 } : undefined, retryAfterMs, coverage: { body: "unknown", replies: "unknown", scope: `Stack Exchange site=${site} search` }, warnings: [] };
  }
  const answerIds = phase === "answers" ? [...new Set([...(cp.ids || []), ...rows.map(row => id(row.answer_id)).filter(Boolean)])] : cp.ids || [];
  let next: DeepCheckpoint | undefined;
  if (data.has_more) next = { ...cp, phase, ids: answerIds, page: (cp.page || 1) + 1 };
  else if (phase === "body") next = rows.length ? { ...cp, phase: "question_comments", page: 1 } : undefined;
  else if (phase === "question_comments") next = { ...cp, phase: "answers", page: 1 };
  else if (phase === "answers" && answerIds.length) next = { ...cp, phase: "answer_comments", ids: answerIds, page: 1 };
  else if (phase === "answer_comments" && answerIds.length > 1) next = { ...cp, ids: answerIds.slice(1), page: 1 };
  const seIdentity = (row: Json) => `${site}:${row.comment_id ? "comment" : row.answer_id ? "answer" : "question"}:${id(row.comment_id || row.answer_id || row.question_id)}`;
  const items = rows.map(row => evidence("stackoverflow", input, text(row.body), { externalId: seIdentity(row), parentId: phase === "body" ? undefined : phase === "answer_comments" ? `${site}:answer:${cp.ids?.[0]}` : `${site}:question:${root}`, url: str(row.link) || `${parsed!.origin}/questions/${root}${row.comment_id ? `#comment${row.comment_id}_${row.post_id || root}` : row.answer_id ? `#${row.answer_id}` : ""}`, title: text(row.title), author: str(obj(row.owner).display_name), publishedAt: date(row.creation_date), votes: typeof row.score === "number" ? row.score : undefined, metadata: { rawExternalId: id(row.comment_id || row.answer_id || row.question_id), updatedAt: date(row.last_edit_date || row.last_activity_date), isAccepted: row.is_accepted, site, adapterKind: phase.includes("comments") ? "stackoverflow_comment" : phase === "answers" ? "stackoverflow_answer" : "stackoverflow_question" } }));
  const count = (cp.count || 0) + (phase === "body" ? 0 : items.length); if (next) next.count = count;
  return { ...collected(items, { body: rows.length || cp.phase !== "body" ? "complete" : "unavailable", replies: phase === "body" && !rows.length ? "unknown" : next ? "partial" : count ? "complete_for_requested_scope" : "none_confirmed", scope: `Question, answers and comments visible to Stack Exchange site=${site}; deleted posts unavailable` }, next), retryAfterMs, changes: rows.map(row => ({ externalId: seIdentity(row), updatedAt: date(row.last_edit_date), observedAt: new Date().toISOString() })) };
}

export async function v2ex(input: DeepInput, context: ConnectorContext, cp: DeepCheckpoint): Promise<DeepCollectionResult> {
  const root = new URL(input.url!).pathname.match(/^\/t\/(\d+)/)?.[1];
  if (!root) throw new ConnectorError("unsupported", "Use a V2EX topic URL");
  const token = process.env.V2EX_TOKEN?.trim(); const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  if (cp.phase === "body") {
    const raw = await jsonFetch<unknown>(token ? `https://www.v2ex.com/api/v2/topics/${root}` : `https://www.v2ex.com/api/topics/show.json?id=${root}`, context, headers);
    const row = token ? obj(obj(raw).result) : arr(raw)[0];
    if (!row || !row.id) return collected([], { body: "unavailable", replies: "unknown", scope: "Topic not returned" });
    const total = Number(row.replies) || 0;
    return collected([evidence("v2ex", input, str(row.content) || text(row.content_rendered), { externalId: `topic:${root}`, author: str(obj(row.member).username), title: str(row.title), publishedAt: date(row.created), metadata: { rawExternalId: root, updatedAt: date(row.last_modified) } })], { body: "complete", replies: total ? "partial" : "none_confirmed", scope: "V2EX visible topic/reply pages; flat replies preserve topic parent only" }, total ? { ...cp, phase: "replies", page: 1, total, count: 0 } : undefined);
  }
  const page = cp.page || 1;
  const raw = await jsonFetch<unknown>(token ? `https://www.v2ex.com/api/v2/topics/${root}/replies?p=${page}` : `https://www.v2ex.com/api/replies/show.json?topic_id=${root}&page=${page}`, context, headers);
  const previous = new Set(cp.seen || []); const rows = arr(token ? obj(raw).result : raw).filter(row => !previous.has(id(row.id)));
  const count = (cp.count || 0) + rows.length;
  const next = rows.length && (cp.total === undefined || count < cp.total) ? { ...cp, page: page + 1, count, seen: [...previous, ...rows.map(row => id(row.id))] } : undefined;
  const incomplete = cp.total !== undefined && count < cp.total;
  return collected(rows.map(row => evidence("v2ex", input, str(row.content) || text(row.content_rendered), { externalId: `reply:${id(row.id)}`, parentId: `topic:${root}`, url: `${new URL(input.url!).origin}/t/${root}#reply${row.id}`, author: str(obj(row.member).username), publishedAt: date(row.created), metadata: { rawExternalId: id(row.id), updatedAt: date(row.last_modified), replyRelation: "topic_parent_only" } })), { body: "complete", replies: next || incomplete ? "partial" : count ? "complete_for_requested_scope" : "none_confirmed", scope: "Returned V2EX reply pages; mentions are not structural parent links", ...(incomplete && !next ? { reason: "Reply count exceeds visible pages; remaining replies inaccessible or changed" } : {}) }, next);
}
