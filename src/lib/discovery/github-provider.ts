import {
  resolveCredentials,
  resolveGithubToken,
} from "@/lib/user-credentials";

export class GitHubUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubUrlError";
  }
}

export class GitHubRateLimitError extends Error {
  constructor(
    message = "GitHub API rate limit exceeded. Add a GitHub token in Settings for higher limits."
  ) {
    super(message);
    this.name = "GitHubRateLimitError";
  }
}

export async function isGitHubTokenConfigured() {
  const creds = await resolveCredentials();
  return Boolean(resolveGithubToken(creds));
}

export function parseGitHubRepoUrl(input: string): { owner: string; repo: string } {
  const trimmed = input.trim();
  let pathname = trimmed;
  try {
    if (trimmed.startsWith("http")) {
      const parsed = new URL(trimmed);
      if (!parsed.hostname.replace(/^www\./, "").endsWith("github.com")) {
        throw new GitHubUrlError("Invalid GitHub repo URL. Example: https://github.com/org/repo");
      }
      pathname = parsed.pathname;
    } else if (trimmed.includes("github.com")) {
      pathname = new URL(`https://${trimmed.replace(/^https?:\/\//, "")}`).pathname;
    } else if (/^[^/\s]+\/[^/\s]+$/.test(trimmed)) {
      pathname = `/${trimmed}`;
    }
  } catch (error) {
    if (error instanceof GitHubUrlError) throw error;
    throw new GitHubUrlError("Invalid GitHub repo URL. Example: https://github.com/org/repo");
  }

  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new GitHubUrlError("Invalid GitHub repo URL. Example: https://github.com/org/repo");
  }

  return {
    owner: parts[0],
    repo: parts[1].replace(/\.git$/, ""),
  };
}

type GitHubIssue = {
  id: number;
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  user?: { login?: string | null } | null;
  created_at?: string;
  pull_request?: unknown;
};

type GitHubComment = {
  id: number;
  body: string | null;
  user?: { login?: string | null } | null;
  html_url?: string;
  created_at?: string;
};

type GitHubSearchRepoItem = {
  full_name?: string;
  html_url?: string;
  description?: string | null;
  stargazers_count?: number;
  open_issues_count?: number;
  language?: string | null;
  updated_at?: string | null;
  fork?: boolean;
  score?: number;
};

export type GithubRepoSearchHit = {
  url: string;
  full_name: string;
  description: string | null;
  stars: number;
  open_issues: number;
  language: string | null;
  updated_at: string | null;
  search_score: number;
};

async function githubHeaders(): Promise<HeadersInit> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Need2Code-Discovery",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const creds = await resolveCredentials();
  const token = resolveGithubToken(creds);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function githubFetch(url: string) {
  const res = await fetch(url, { headers: await githubHeaders() });
  if (res.status === 403) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    if (remaining === "0") {
      const reset = res.headers.get("x-ratelimit-reset");
      throw new GitHubRateLimitError(
        reset
          ? `GitHub API rate limit exceeded. Retry after ${new Date(Number(reset) * 1000).toISOString()}. Add a GitHub token in Settings for higher limits.`
          : undefined
      );
    }
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API failed (${res.status}): ${text.slice(0, 240)}`);
  }
  return res;
}

/**
 * Build a few bounded GitHub repository search queries from demand keywords.
 */
export function buildGithubRepoSearchQueries(input: {
  keywords: string[];
  title?: string | null;
  ideaDescription?: string | null;
}): string[] {
  const cleaned = [
    ...input.keywords,
    ...(input.title ? [input.title] : []),
  ]
    .map((item) =>
      String(item)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s/+#-]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((item) => item.length >= 3 && item.length <= 80);

  const unique: string[] = [];
  for (const item of cleaned) {
    if (!unique.some((existing) => existing === item)) unique.push(item);
    if (unique.length >= 6) break;
  }

  const baseFilters = "fork:false stars:>20";
  const queries: string[] = [];

  for (const phrase of unique.slice(0, 4)) {
    // Keep queries short for GitHub search relevance
    const terms = phrase.split(" ").slice(0, 5).join(" ");
    queries.push(`${terms} ${baseFilters}`);
  }

  if (queries.length === 0 && input.ideaDescription) {
    const fallback = input.ideaDescription
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 5)
      .join(" ");
    if (fallback) queries.push(`${fallback} ${baseFilters}`);
  }

  return [...new Set(queries)].slice(0, 4);
}

export async function searchGithubRepositories(input: {
  query: string;
  perPage?: number;
}): Promise<GithubRepoSearchHit[]> {
  const perPage = Math.min(Math.max(Number(input.perPage ?? 8), 1), 15);
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    input.query
  )}&sort=stars&order=desc&per_page=${perPage}`;
  const res = await githubFetch(url);
  const data = (await res.json()) as { items?: GitHubSearchRepoItem[] };
  const hits: GithubRepoSearchHit[] = [];

  for (const item of data.items ?? []) {
    if (item.fork) continue;
    const fullName = String(item.full_name ?? "").trim();
    const htmlUrl = String(item.html_url ?? "").trim();
    if (!fullName || !htmlUrl) continue;
    hits.push({
      url: htmlUrl.replace(/\.git$/i, ""),
      full_name: fullName,
      description: item.description ?? null,
      stars: Number(item.stargazers_count ?? 0),
      open_issues: Number(item.open_issues_count ?? 0),
      language: item.language ?? null,
      updated_at: item.updated_at ?? null,
      search_score: Number(item.score ?? 0),
    });
  }
  return hits;
}

export type GitHubImportedComment = {
  content: string;
  author: string | null;
  url: string | null;
  publishedAt: Date | null;
  metadata: Record<string, unknown>;
};

export async function fetchGitHubIssues(input: {
  repoUrl: string;
  limit?: number;
  includeComments?: boolean;
  commentsPerIssue?: number;
}) {
  const { owner, repo } = parseGitHubRepoUrl(input.repoUrl);
  const limit = Math.min(Math.max(Number(input.limit ?? 50), 1), 100);
  const includeComments = input.includeComments !== false;
  const commentsPerIssue = Math.min(Math.max(Number(input.commentsPerIssue ?? 5), 0), 20);

  const issuesRes = await githubFetch(
    `https://api.github.com/repos/${owner}/${repo}/issues?state=all&per_page=${limit}&sort=updated&direction=desc`
  );
  const issues = (await issuesRes.json()) as GitHubIssue[];
  const filteredIssues = issues.filter((issue) => !issue.pull_request).slice(0, limit);

  const comments: GitHubImportedComment[] = [];

  for (const issue of filteredIssues) {
    const issueBody = [issue.title, issue.body ?? ""].filter(Boolean).join("\n\n").trim();
    if (issueBody) {
      comments.push({
        content: issueBody,
        author: issue.user?.login ?? null,
        url: issue.html_url,
        publishedAt: issue.created_at ? new Date(issue.created_at) : null,
        metadata: {
          kind: "github_issue",
          github_id: issue.id,
          issue_number: issue.number,
          owner,
          repo,
        },
      });
    }

    if (!includeComments || commentsPerIssue === 0) continue;

    const commentsRes = await githubFetch(
      `https://api.github.com/repos/${owner}/${repo}/issues/${issue.number}/comments?per_page=${commentsPerIssue}`
    );
    const issueComments = (await commentsRes.json()) as GitHubComment[];
    for (const comment of issueComments.slice(0, commentsPerIssue)) {
      const body = String(comment.body ?? "").trim();
      if (!body) continue;
      comments.push({
        content: body,
        author: comment.user?.login ?? null,
        url: comment.html_url ?? issue.html_url,
        publishedAt: comment.created_at ? new Date(comment.created_at) : null,
        metadata: {
          kind: "github_issue_comment",
          github_id: comment.id,
          issue_number: issue.number,
          owner,
          repo,
        },
      });
    }
  }

  return {
    owner,
    repo,
    issuesImported: filteredIssues.length,
    commentsImported: comments.length,
    comments,
  };
}
