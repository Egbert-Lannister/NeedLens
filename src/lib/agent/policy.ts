import type { EvidenceBoardSummary } from "@/lib/ai/client";

export type AgentSourceCandidate = {
  id: string;
  url: string;
  sourceType: string;
  relevanceScore: number | null;
};

const SOURCE_PRIORITY: Record<string, number> = {
  discussion: 5,
  issue: 5,
  review_page: 5,
  article: 3,
  competitor: 3,
  search_result: 2,
  landing_page: 1,
  unknown: 0,
};

const LOW_VALUE_HOSTS = [
  "linkedin.com",
  "medium.com",
  "pinterest.com",
];

export function selectAgentSources(
  sources: AgentSourceCandidate[],
  config: { minSourceRelevance: number; maxSelectedSources: number }
) {
  const seen = new Set<string>();
  return sources
    .filter((source) => {
      if ((source.relevanceScore ?? 0) < config.minSourceRelevance) return false;
      try {
        const url = new URL(source.url);
        const normalized = `${url.hostname}${url.pathname}`.replace(/\/$/, "");
        if (LOW_VALUE_HOSTS.some((host) => url.hostname.endsWith(host))) {
          return false;
        }
        if (seen.has(normalized)) return false;
        seen.add(normalized);
        return true;
      } catch {
        return false;
      }
    })
    .sort((a, b) => {
      const typeDelta =
        (SOURCE_PRIORITY[b.sourceType] ?? 0) -
        (SOURCE_PRIORITY[a.sourceType] ?? 0);
      return typeDelta || (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);
    })
    .slice(0, config.maxSelectedSources);
}

export function discoverGithubRepoUrls(
  urls: string[],
  explicitRepoUrl?: string | null
) {
  const repos = new Set<string>();
  const add = (raw: string) => {
    try {
      const url = new URL(raw.trim());
      if (url.hostname.toLowerCase() !== "github.com") return;
      const [owner, repo] = url.pathname.split("/").filter(Boolean);
      if (!owner || !repo) return;
      repos.add(`https://github.com/${owner}/${repo.replace(/\.git$/i, "")}`);
    } catch {
      // Invalid candidates are ignored and remain auditable in search output.
    }
  };
  if (explicitRepoUrl) add(explicitRepoUrl);
  urls.forEach(add);
  return [...repos];
}

export function decideEvidenceOutcome(
  summary: EvidenceBoardSummary,
  counts: {
    survey_responses: number;
    public_comments: number;
    search_signals: number;
    extracted_pages: number;
    github_repos: number;
    github_records: number;
    alternatives: number;
  }
) {
  const independentSignalTypes = [
    counts.survey_responses > 0,
    counts.public_comments > 0,
    counts.search_signals > 0,
    counts.extracted_pages > 0,
    counts.github_records > 0,
    counts.alternatives > 0,
  ].filter(Boolean).length;
  const singleRepoOnly =
    counts.github_repos === 1 &&
    independentSignalTypes === 1 &&
    counts.survey_responses === 0;

  if (
    independentSignalTypes < 2 ||
    singleRepoOnly ||
    summary.demand_strength === "low"
  ) {
    return {
      decision: "COLLECT_MORE_EVIDENCE",
      confidence: "low",
      rationale: singleRepoOnly
        ? "Only one repository currently supports the conclusion; cross-check another repository or direct users."
        : "The run does not yet contain at least two sufficiently independent signal types.",
    };
  }
  if (summary.demand_strength === "high") {
    return {
      decision: "BUILD",
      confidence: "medium_high",
      rationale:
        "Multiple signal types support a narrow MVP, subject to user review of risks and scope.",
    };
  }
  return {
    decision: "WAIT",
    confidence: "medium",
    rationale:
      "Evidence is directional. Review conflicts and approve only a narrow validation-oriented PRD.",
  };
}
