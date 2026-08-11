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
  explicitRepoUrls?: string | string[] | null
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
  const explicit = Array.isArray(explicitRepoUrls)
    ? explicitRepoUrls
    : String(explicitRepoUrls ?? "")
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean);
  explicit.forEach(add);
  urls.forEach(add);
  return [...repos];
}

export type RankedGithubRepoCandidate = {
  url: string;
  source: "explicit" | "web" | "github_search";
  stars?: number;
  open_issues?: number;
  full_name?: string;
  description?: string | null;
  rank_score: number;
};

/**
 * Merge explicit seeds, web-discovered roots, and GitHub Search hits.
 * Priority: explicit > active searched repos > web-discovered links.
 */
export function selectGithubReposForDemand(input: {
  explicit: string[];
  fromWeb: string[];
  searched: Array<{
    url: string;
    full_name?: string;
    description?: string | null;
    stars: number;
    open_issues: number;
    search_score?: number;
  }>;
  maxRepos: number;
}): RankedGithubRepoCandidate[] {
  const maxRepos = Math.max(0, Math.min(input.maxRepos, 3));
  if (maxRepos === 0) return [];

  const seen = new Set<string>();
  const picked: RankedGithubRepoCandidate[] = [];

  const normalize = (raw: string) => {
    try {
      const url = new URL(raw.trim());
      if (url.hostname.toLowerCase() !== "github.com") return null;
      const [owner, repo] = url.pathname.split("/").filter(Boolean);
      if (!owner || !repo) return null;
      return `https://github.com/${owner}/${repo.replace(/\.git$/i, "")}`;
    } catch {
      return null;
    }
  };

  const push = (candidate: RankedGithubRepoCandidate) => {
    const url = normalize(candidate.url);
    if (!url || seen.has(url.toLowerCase())) return;
    seen.add(url.toLowerCase());
    picked.push({ ...candidate, url });
  };

  for (const url of input.explicit) {
    if (picked.length >= maxRepos) break;
    push({ url, source: "explicit", rank_score: 1000 });
  }

  const searchedRanked = [...input.searched]
    .filter((hit) => hit.open_issues >= 3 || hit.stars >= 50)
    .sort((a, b) => {
      const scoreA =
        Math.log10(a.stars + 1) * 2 +
        Math.log10(a.open_issues + 1) * 3 +
        (a.search_score ?? 0) / 100;
      const scoreB =
        Math.log10(b.stars + 1) * 2 +
        Math.log10(b.open_issues + 1) * 3 +
        (b.search_score ?? 0) / 100;
      return scoreB - scoreA;
    });

  for (const hit of searchedRanked) {
    if (picked.length >= maxRepos) break;
    push({
      url: hit.url,
      source: "github_search",
      stars: hit.stars,
      open_issues: hit.open_issues,
      full_name: hit.full_name,
      description: hit.description ?? null,
      rank_score:
        Math.log10(hit.stars + 1) * 2 + Math.log10(hit.open_issues + 1) * 3,
    });
  }

  for (const url of input.fromWeb) {
    if (picked.length >= maxRepos) break;
    push({ url, source: "web", rank_score: 10 });
  }

  return picked.slice(0, maxRepos);
}

export type EvidenceCountSnapshot = {
  survey_responses: number;
  public_comments: number;
  search_signals: number;
  extracted_pages: number;
  github_repos: number;
  github_records: number;
  alternatives: number;
};

/** Direct user/issue volume used to gate overconfident demand_strength. */
export function directEvidenceVolume(counts: EvidenceCountSnapshot) {
  return (
    counts.survey_responses + counts.public_comments + counts.github_records
  );
}

/**
 * Prevent empty / thin evidence from being labeled "high" demand.
 * LLM summaries can still over-claim; this is a hard post-clamp.
 */
export function clampEvidenceDemandStrength(
  demand: EvidenceBoardSummary["demand_strength"],
  counts: EvidenceCountSnapshot
): EvidenceBoardSummary["demand_strength"] {
  const direct = directEvidenceVolume(counts);
  const anySignal =
    direct > 0 ||
    counts.search_signals > 0 ||
    counts.extracted_pages > 0 ||
    counts.alternatives > 0;

  if (!anySignal) return "low";

  const thin =
    direct < 5 && counts.alternatives < 2 && counts.extracted_pages < 3;
  if (thin && (demand === "high" || demand === "medium_high")) {
    return "medium";
  }
  return demand;
}

export function decideEvidenceOutcome(
  summary: EvidenceBoardSummary,
  counts: EvidenceCountSnapshot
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
  const emptyEvidence = independentSignalTypes === 0;

  if (emptyEvidence) {
    return {
      decision: "COLLECT_MORE_EVIDENCE",
      confidence: "low",
      rationale:
        "No usable evidence yet (empty GitHub import or failed extracts). Add another repo, paste signals, or confirm you want to continue with weak evidence.",
    };
  }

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
