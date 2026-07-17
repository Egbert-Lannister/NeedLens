import { describe, expect, it } from "vitest";
import {
  filterNewGithubComments,
  githubCommentDedupeKey,
} from "./github-dedupe";

describe("GitHub import deduplication", () => {
  it("builds stable keys for issues, comments, and URL fallbacks", () => {
    expect(
      githubCommentDedupeKey(
        { kind: "github_issue", owner: "openai", repo: "codex", issue_number: 42 },
        null
      )
    ).toBe("issue:openai/codex#42");
    expect(
      githubCommentDedupeKey(
        { kind: "github_issue_comment", github_id: 9001 },
        null
      )
    ).toBe("comment:9001");
    expect(githubCommentDedupeKey({}, "https://example.com/item")).toBe(
      "url:https://example.com/item"
    );
  });

  it("skips records already stored and duplicates within the same import", () => {
    const existing = [
      {
        metadata: {
          kind: "github_issue",
          owner: "openai",
          repo: "codex",
          issue_number: 1,
        },
        url: "https://github.com/openai/codex/issues/1",
      },
    ];
    const incoming = [
      existing[0],
      {
        metadata: { kind: "github_issue_comment", github_id: 10 },
        url: "https://github.com/openai/codex/issues/2#issuecomment-10",
      },
      {
        metadata: { kind: "github_issue_comment", github_id: 10 },
        url: "https://github.com/openai/codex/issues/2#issuecomment-10",
      },
      {
        metadata: { kind: "github_issue_comment", github_id: 11 },
        url: "https://github.com/openai/codex/issues/2#issuecomment-11",
      },
    ];

    const result = filterNewGithubComments(existing, incoming);

    expect(result.skipped).toBe(2);
    expect(
      result.comments.map(
        (comment) =>
          (comment.metadata as Record<string, unknown>)["github_id"]
      )
    ).toEqual([10, 11]);
  });
});
