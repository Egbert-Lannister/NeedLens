export type GithubDedupeCandidate = {
  metadata: Record<string, unknown>;
  url: string | null;
};

export function githubCommentDedupeKey(
  metadata: Record<string, unknown>,
  url: string | null
) {
  if (metadata.kind === "github_issue") {
    return `issue:${metadata.owner}/${metadata.repo}#${metadata.issue_number}`;
  }
  if (metadata.kind === "github_issue_comment" && metadata.github_id != null) {
    return `comment:${metadata.github_id}`;
  }
  if (url) return `url:${url}`;
  return "";
}

export function filterNewGithubComments<T extends GithubDedupeCandidate>(
  existingComments: GithubDedupeCandidate[],
  incomingComments: T[]
) {
  const existingKeys = new Set(
    existingComments
      .map((comment) => githubCommentDedupeKey(comment.metadata, comment.url))
      .filter(Boolean)
  );

  const comments = incomingComments.filter((comment) => {
    const key = githubCommentDedupeKey(comment.metadata, comment.url);
    if (!key || existingKeys.has(key)) return false;
    existingKeys.add(key);
    return true;
  });

  return {
    comments,
    skipped: incomingComments.length - comments.length,
  };
}
