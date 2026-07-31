import { parseGitHubRepoUrl } from "./github-provider";

/**
 * Split raw textarea / comma / array input into unique GitHub repo roots.
 * Throws GitHubUrlError on the first invalid entry (via parseGitHubRepoUrl).
 */
export function parseGithubRepoUrlList(
  input: string | string[] | null | undefined
): string[] {
  const parts = Array.isArray(input)
    ? input.map((item) => String(item).trim()).filter(Boolean)
    : String(input ?? "")
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean);

  const repos = new Set<string>();
  for (const part of parts) {
    const { owner, repo } = parseGitHubRepoUrl(part);
    repos.add(`https://github.com/${owner}/${repo}`);
  }
  return [...repos];
}

/** Soft-parse for discovery from free text — invalid lines skipped. */
export function collectGithubRepoUrlsSoft(
  input: string | string[] | null | undefined
): string[] {
  const parts = Array.isArray(input)
    ? input.map((item) => String(item).trim()).filter(Boolean)
    : String(input ?? "")
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean);

  const repos = new Set<string>();
  for (const part of parts) {
    try {
      const { owner, repo } = parseGitHubRepoUrl(part);
      repos.add(`https://github.com/${owner}/${repo}`);
    } catch {
      // Soft path ignores bad lines.
    }
  }
  return [...repos];
}
