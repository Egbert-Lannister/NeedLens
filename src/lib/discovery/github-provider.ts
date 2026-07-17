export class GitHubUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubUrlError";
  }
}

export class GitHubRateLimitError extends Error {
  constructor(message = "GitHub API rate limit exceeded. Configure GITHUB_TOKEN for higher limits.") {
    super(message);
    this.name = "GitHubRateLimitError";
  }
}

export function isGitHubTokenConfigured() {
  return Boolean(process.env.GITHUB_TOKEN?.trim());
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

function githubHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Need2Code-Discovery",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function githubFetch(url: string) {
  const res = await fetch(url, { headers: githubHeaders() });
  if (res.status === 403) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    if (remaining === "0") {
      const reset = res.headers.get("x-ratelimit-reset");
      throw new GitHubRateLimitError(
        reset
          ? `GitHub API rate limit exceeded. Retry after ${new Date(Number(reset) * 1000).toISOString()}. Configure GITHUB_TOKEN for higher limits.`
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
