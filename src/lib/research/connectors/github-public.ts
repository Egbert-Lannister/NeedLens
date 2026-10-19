/** Public research only. Explicit user-authorized private imports use a different path. */
import type { ConnectorContext } from "../types";
import { ConnectorError, discardResponse, responseText, safeFetch } from "./transport";

type Json = Record<string, unknown>;
export type GitHubTarget = { owner: string; repository: string; issue?: string; api: string; web: string };
export type PublicGitHubRepository = { target: GitHubTarget; id: string; metadata: Json; verifiedAt: string };
const denied = () => new ConnectorError("access_denied", "GitHub public-only target could not be verified; no research content was accepted");
const object = (v: unknown): Json => v && typeof v === "object" && !Array.isArray(v) ? v as Json : {};
const string = (v: unknown) => typeof v === "string" ? v : "";
const numberId = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : "";
const ownerComponent = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/;
const repositoryComponent = /^[A-Za-z0-9_.-]{1,100}$/;

function exactUrl(raw: string, host: string) {
  let url: URL;
  try { url = new URL(raw); } catch { throw denied(); }
  if (url.protocol !== "https:" || url.hostname !== host || url.port || url.username || url.password || url.hash || /[^\x21-\x7e]|\\/i.test(raw)) throw denied();
  const rawPath = raw.slice(raw.indexOf("/", 8)).split("?")[0];
  if (!raw.startsWith(`https://${host}/`) || rawPath !== url.pathname || /%/.test(url.pathname)) throw denied();
  return url;
}
export function githubPublicTarget(raw: string): GitHubTarget {
  const url = exactUrl(raw, "github.com");
  const match = /^\/([^/]+)\/([^/]+)(?:\/issues\/([1-9][0-9]*))?\/?$/.exec(url.pathname);
  if (url.search || !match || !ownerComponent.test(match[1]) || !repositoryComponent.test(match[2]) || match[2] === "." || match[2] === "..") throw denied();
  return { owner: match[1], repository: match[2], issue: match[3], api: `https://api.github.com/repos/${match[1]}/${match[2]}`, web: `https://github.com/${match[1]}/${match[2]}` };
}

/** No response body is consumed after a redirect or unexpected effective URL. */
export async function githubPublicPage(url: string, context: ConnectorContext, headers: Record<string, string>) {
  const target = exactUrl(url, "api.github.com");
  const response = await safeFetch(target.href, context, { headers }, { redirects: "reject" });
  if (response.redirected || [301, 302, 303, 307, 308].includes(response.status) || (response.url && response.url !== target.href)) {
    await discardResponse(response); throw denied();
  }
  if (!response.ok) { await discardResponse(response); throw new ConnectorError(response.status === 429 ? "rate_limited" : "access_denied", "GitHub public API request was not accepted"); }
  const link = response.headers.get("link") || "";
  let data: unknown;
  try { data = JSON.parse(await responseText(response)); }
  catch (error) { if (error instanceof ConnectorError) throw error; throw new ConnectorError("failed", "GitHub public API returned an undecodable response"); }
  return { data, next: link.match(/<([^>]+)>;\s*rel="next"/)?.[1] };
}

/** Fresh on every extraction/page; no token access or historical check grants public status. */
export async function verifyPublicGitHubRepository(target: GitHubTarget, context: ConnectorContext, headers: Record<string, string>): Promise<PublicGitHubRepository> {
  const metadata = object((await githubPublicPage(target.api, context, headers)).data);
  if (metadata.private !== false || metadata.visibility !== "public" || !numberId(metadata.id) || string(metadata.full_name).toLowerCase() !== `${target.owner}/${target.repository}`.toLowerCase()) throw denied();
  if (metadata.url !== undefined && string(metadata.url).toLowerCase() !== target.api.toLowerCase()) throw denied();
  if (metadata.html_url !== undefined && string(metadata.html_url).toLowerCase() !== target.web.toLowerCase()) throw denied();
  return { target, id: numberId(metadata.id), metadata, verifiedAt: new Date().toISOString() };
}
/** Audit of this request, not durable permission or authority to skip a later check. */
export function githubPublicVerification(repository: PublicGitHubRepository) {
  return { policy: "github-public-research-v1", repositoryId: repository.id, repository: string(repository.metadata.full_name), apiUrl: repository.target.api, private: false, visibility: "public", verifiedAt: repository.verifiedAt, method: "official_repository_api", scope: "Public status observed for this collection request; not historical or permanent authorization" };
}

export function githubPublicQuery(query: string) {
  return `${query.replace(/\b(?:is|visibility):(?:private|internal|public)\b/gi, "").trim()} is:issue is:public`.trim();
}
export function githubSearchPage(query: string, limit: number, page = 1, next?: string) {
  const q = githubPublicQuery(query);
  if (!next) return `https://api.github.com/search/issues?${new URLSearchParams({ q, per_page: String(limit), page: String(page) })}`;
  const url = exactUrl(next, "api.github.com");
  if (url.pathname !== "/search/issues" || url.searchParams.get("q") !== q || url.searchParams.get("per_page") !== String(limit) || !/^[1-9][0-9]*$/.test(url.searchParams.get("page") || "") || [...url.searchParams.keys()].some(k => !["q", "per_page", "page"].includes(k)) || [...new Set(url.searchParams.keys())].length !== [...url.searchParams.keys()].length) throw denied();
  return url.href;
}

/** Require API/web identity consistency, not just a spoofable title or URL hint. */
export function assertGitHubIssueIdentity(item: Json, target: GitHubTarget) {
  if (!target.issue || item.pull_request || string(item.html_url).toLowerCase() !== `${target.web}/issues/${target.issue}`.toLowerCase() || string(item.repository_url).toLowerCase() !== target.api.toLowerCase() || string(item.url).toLowerCase() !== `${target.api}/issues/${target.issue}`.toLowerCase()) throw denied();
}
export async function publicGitHubSearchItems(raw: unknown, context: ConnectorContext, headers: Record<string, string>) {
  const verified = new Map<string, Promise<PublicGitHubRepository>>(), items: Json[] = [];
  let rejected = 0;
  for (const value of Array.isArray(raw) ? raw : []) {
    const item = object(value);
    try {
      const target = githubPublicTarget(string(item.html_url)); assertGitHubIssueIdentity(item, target);
      const key = target.api.toLowerCase();
      if (!verified.has(key)) verified.set(key, verifyPublicGitHubRepository(target, context, headers));
      await verified.get(key); items.push(item);
    } catch (error) {
      if (!(error instanceof ConnectorError) || !["access_denied", "empty"].includes(error.status)) throw error;
      rejected++; // Do not return private titles, snippets, owners, or error bodies.
    }
  }
  return { items, rejected };
}
export function githubCommentPage(repository: PublicGitHubRepository, limit: number, next?: string) {
  const { target } = repository;
  if (!target.issue) throw denied();
  const path = `/repos/${target.owner}/${target.repository}/issues/${target.issue}/comments`;
  if (!next) return `https://api.github.com${path}?per_page=${limit}&page=1`;
  const url = exactUrl(next, "api.github.com");
  if (![path.toLowerCase(), `/repositories/${repository.id}/issues/${target.issue}/comments`].includes(url.pathname.toLowerCase()) || [...url.searchParams.keys()].some(k => !["per_page", "page"].includes(k)) || [...new Set(url.searchParams.keys())].length !== [...url.searchParams.keys()].length || (url.searchParams.has("per_page") && url.searchParams.get("per_page") !== String(limit)) || !/^[1-9][0-9]*$/.test(url.searchParams.get("page") || "")) throw denied();
  return url.href;
}
export function assertGitHubCommentIdentity(item: Json, target: GitHubTarget) {
  const commentId = numberId(item.id);
  if (!commentId || !target.issue || string(item.issue_url).toLowerCase() !== `${target.api}/issues/${target.issue}`.toLowerCase() || string(item.html_url).toLowerCase() !== `${target.web}/issues/${target.issue}#issuecomment-${commentId}`.toLowerCase()) throw denied();
}
