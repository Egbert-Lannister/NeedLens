import { describe, expect, it } from "vitest";
import { parseGithubRepoUrlList } from "./github-url-list";
import { GitHubUrlError } from "./github-provider";

describe("parseGithubRepoUrlList", () => {
  it("parses newline and comma separated repos", () => {
    expect(
      parseGithubRepoUrlList(
        "https://github.com/astral-sh/uv\nhttps://github.com/continuedev/continue, astral-sh/uv"
      )
    ).toEqual([
      "https://github.com/astral-sh/uv",
      "https://github.com/continuedev/continue",
    ]);
  });

  it("throws on invalid entries", () => {
    expect(() => parseGithubRepoUrlList("https://example.com/not-github")).toThrow(
      GitHubUrlError
    );
  });
});
