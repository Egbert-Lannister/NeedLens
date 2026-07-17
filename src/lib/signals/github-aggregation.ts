import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
} from "./analysis";
import type { PublicCommentAnalysis } from "./types";

export type GithubRepoSummaryEntry = {
  repo_name: string;
  repo_url: string;
  evidence_source_id: string;
  record_count: number;
  issue_body_count: number;
  comment_count: number;
  confidence: string;
  summary: string;
  top_pain_points: PublicCommentAnalysis["pain_points"];
  feature_requests: PublicCommentAnalysis["feature_requests"];
  switching_signals: PublicCommentAnalysis["switching_signals"];
  mvp_opportunities: PublicCommentAnalysis["mvp_opportunities"];
  low_priority_noise: PublicCommentAnalysis["low_priority_noise"];
  risks_and_caveats: string[];
};

export type CrossRepoPattern = {
  pattern: string;
  category:
    | "common_maintainer_pain"
    | "feature_request_pattern"
    | "workflow_friction"
    | "workaround_pattern"
    | "switching_signal"
    | "roadmap_signal"
    | "repo_specific_noise"
    | "bug_noise";
  repos: string[];
  evidence: string[];
  prd_usage: string;
};

export type GithubReposAggregation = {
  repo_count: number;
  total_record_count: number;
  total_issue_body_count: number;
  total_comment_count: number;
  attribution_line: string;
  per_repo: GithubRepoSummaryEntry[];
  cross_repo_common_patterns: CrossRepoPattern[];
  lazygit_signals: GithubRepoSummaryEntry | null;
  bruno_signals: GithubRepoSummaryEntry | null;
  repo_specific_noise: string[];
  bug_noise: string[];
  disclaimer: string;
};

const COMMON_PATTERN_DEFS: {
  pattern: string;
  category: CrossRepoPattern["category"];
  prd_usage: string;
  matchers: RegExp[];
}[] = [
  {
    pattern: "Manual triage with labels / GitHub Projects",
    category: "common_maintainer_pain",
    prd_usage: "Supports issue classification and roadmap draft MVP.",
    matchers: [/label/i, /github projects?/i, /triage/i, /priorit/i],
  },
  {
    pattern: "Manual workaround / copy-paste / custom scripts",
    category: "workaround_pattern",
    prd_usage: "Supports workaround extraction and triage automation.",
    matchers: [/workaround/i, /copy.?paste/i, /script/i, /manual/i, /pre-request/i],
  },
  {
    pattern: "Feature request clustering / enhancement backlog",
    category: "feature_request_pattern",
    prd_usage: "Supports feature vs bug vs noise classification.",
    matchers: [/feature request/i, /enhancement/i, /setnextrequest/i, /commit search/i, /jwt/i, /export/i],
  },
  {
    pattern: "Workflow friction / performance pain",
    category: "workflow_friction",
    prd_usage: "Illustrates maintainer pain but not a Need2Code feature by itself.",
    matchers: [/workflow/i, /friction/i, /unresponsive/i, /performance/i, /freeze/i, /lag/i],
  },
  {
    pattern: "Switching / competitor comparison signal",
    category: "switching_signal",
    prd_usage: "Background switching context only — not payment proof.",
    matchers: [/postman/i, /switch/i, /competitor/i, /voiden/i, /alternative tool/i],
  },
  {
    pattern: "Roadmap / prioritization discussion",
    category: "roadmap_signal",
    prd_usage: "Supports narrow AI roadmap prototype scope.",
    matchers: [/roadmap/i, /milestone/i, /release/i, /priorit/i, /next version/i],
  },
];

function parseRepoUrl(description: string | null, repoName: string): string {
  const fromDescription = description?.match(/https:\/\/github\.com\/[^\s)]+/i)?.[0];
  if (fromDescription) return fromDescription.replace(/\/issues?\/?$/i, "");
  const match = repoName.match(/^([^/]+\/[^/]+)/);
  return match ? `https://github.com/${match[1]}` : repoName;
}

function countRecordsByKind(
  comments: { metadata: string | null }[]
): { issueBodies: number; issueComments: number } {
  let issueBodies = 0;
  let issueComments = 0;
  for (const row of comments) {
    if (!row.metadata) continue;
    try {
      const meta = parseJson<{ kind?: string }>(row.metadata, {});
      if (meta.kind === "github_issue") issueBodies += 1;
      else if (meta.kind === "github_issue_comment") issueComments += 1;
    } catch {
      /* ignore */
    }
  }
  return { issueBodies, issueComments };
}

function collectThemeText(analysis: PublicCommentAnalysis): string[] {
  const lines: string[] = [];
  for (const bucket of [
    analysis.pain_points,
    analysis.feature_requests,
    analysis.switching_signals,
    analysis.mvp_opportunities,
    analysis.low_priority_noise,
  ]) {
    for (const item of bucket) {
      if (typeof item === "string") {
        lines.push(item);
        continue;
      }
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        lines.push(
          String(
            record.theme ??
              record.feature ??
              record.signal ??
              record.opportunity ??
              record.reason ??
              ""
          )
        );
      }
    }
  }
  if (analysis.summary) lines.push(analysis.summary);
  return lines.filter(Boolean);
}

export function detectCrossRepoPatterns(
  repos: GithubRepoSummaryEntry[]
): CrossRepoPattern[] {
  if (repos.length < 2) return [];

  const patterns: CrossRepoPattern[] = [];

  for (const def of COMMON_PATTERN_DEFS) {
    const hits: { repo: string; evidence: string[] }[] = [];
    for (const repo of repos) {
      const themes = collectThemeText({
        pain_points: repo.top_pain_points,
        feature_requests: repo.feature_requests,
        switching_signals: repo.switching_signals,
        mvp_opportunities: repo.mvp_opportunities,
        low_priority_noise: repo.low_priority_noise,
        pricing_objections: [],
        summary: repo.summary,
        confidence: repo.confidence as PublicCommentAnalysis["confidence"],
        next_steps: [],
      });
      const matched = themes.filter((theme) => def.matchers.some((rx) => rx.test(theme)));
      if (matched.length > 0) {
        hits.push({ repo: repo.repo_name, evidence: matched.slice(0, 3) });
      }
    }
    if (hits.length >= 2) {
      patterns.push({
        pattern: def.pattern,
        category: def.category,
        repos: hits.map((h) => h.repo),
        evidence: hits.flatMap((h) => h.evidence).slice(0, 6),
        prd_usage: def.prd_usage,
      });
    }
  }

  return patterns;
}

function collectNoise(repos: GithubRepoSummaryEntry[]) {
  const repoSpecific: string[] = [];
  const bugNoise: string[] = [];
  const noisePatterns = {
    repoSpecific: [/numstat/i, /keybind/i, /lazygit/i, /multipart boundary/i, /flatpak/i, /jwt bearer auth type/i, /setnextrequest/i],
    bugNoise: [/crash/i, /antivirus/i, /dependency bump/i, /segfault/i, /false positive/i],
  };

  for (const repo of repos) {
    for (const theme of collectThemeText({
      pain_points: repo.top_pain_points,
      feature_requests: repo.feature_requests,
      switching_signals: repo.switching_signals,
      mvp_opportunities: repo.mvp_opportunities,
      low_priority_noise: repo.low_priority_noise,
      pricing_objections: [],
      summary: "",
      confidence: "medium",
      next_steps: [],
    })) {
      if (noisePatterns.repoSpecific.some((rx) => rx.test(theme))) {
        repoSpecific.push(`${repo.repo_name}: ${theme}`);
      }
      if (noisePatterns.bugNoise.some((rx) => rx.test(theme))) {
        bugNoise.push(`${repo.repo_name}: ${theme}`);
      }
    }
  }

  return {
    repo_specific_noise: [...new Set(repoSpecific)].slice(0, 12),
    bug_noise: [...new Set(bugNoise)].slice(0, 12),
  };
}

function findRepoByHint(
  repos: GithubRepoSummaryEntry[],
  hint: string
): GithubRepoSummaryEntry | null {
  const lower = hint.toLowerCase();
  return repos.find((repo) => repo.repo_name.toLowerCase().includes(lower)) ?? null;
}

export async function buildGithubReposAggregation(
  projectId: string
): Promise<GithubReposAggregation | null> {
  const sources = await prisma.evidenceSource.findMany({
    where: { projectId, type: "github_issue" },
    orderBy: { createdAt: "asc" },
    include: {
      publicComments: { select: { metadata: true } },
      validationInsights: {
        where: { type: "public_comment_analysis" },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  if (sources.length === 0) return null;

  const per_repo: GithubRepoSummaryEntry[] = [];

  for (const source of sources) {
    const latestInsight = source.validationInsights[0];
    const analysis = normalizePublicCommentAnalysis(
      latestInsight
        ? parseJson(latestInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
        : EMPTY_PUBLIC_COMMENT_ANALYSIS
    );
    const counts = countRecordsByKind(source.publicComments);
    const repoName = source.name.replace(/\s+Issues$/i, "");

    per_repo.push({
      repo_name: repoName,
      repo_url: parseRepoUrl(source.description, repoName),
      evidence_source_id: source.id,
      record_count: source.publicComments.length,
      issue_body_count: counts.issueBodies,
      comment_count: counts.issueComments,
      confidence: analysis.confidence,
      summary: analysis.summary,
      top_pain_points: analysis.pain_points.slice(0, 5),
      feature_requests: analysis.feature_requests.slice(0, 5),
      switching_signals: analysis.switching_signals.slice(0, 3),
      mvp_opportunities: analysis.mvp_opportunities.slice(0, 3),
      low_priority_noise: analysis.low_priority_noise.slice(0, 3),
      risks_and_caveats: [
        "Repo-specific issues are not universal market demand.",
        "Do not treat comments/records as paid demand proof.",
      ],
    });
  }

  const total_record_count = per_repo.reduce((sum, repo) => sum + repo.record_count, 0);
  const total_issue_body_count = per_repo.reduce((sum, repo) => sum + repo.issue_body_count, 0);
  const total_comment_count = per_repo.reduce((sum, repo) => sum + repo.comment_count, 0);

  const attributionParts = per_repo.map(
    (repo) => `${repo.repo_name}: ${repo.record_count} records (${repo.issue_body_count} issue bodies + ${repo.comment_count} comments)`
  );

  const cross_repo_common_patterns = detectCrossRepoPatterns(per_repo);
  const { repo_specific_noise, bug_noise } = collectNoise(per_repo);

  return {
    repo_count: per_repo.length,
    total_record_count,
    total_issue_body_count,
    total_comment_count,
    attribution_line: `${total_record_count} GitHub records across ${per_repo.length} repo(s) — ${attributionParts.join("; ")}`,
    per_repo,
    cross_repo_common_patterns,
    lazygit_signals: findRepoByHint(per_repo, "lazygit"),
    bruno_signals: findRepoByHint(per_repo, "bruno"),
    repo_specific_noise,
    bug_noise,
    disclaimer:
      "Use per-repo counts in github_repos_summary. Never attribute total_record_count to a single repo. Records include issue bodies and comments — do not call them all 'issues'.",
  };
}

export function buildGithubIssuesSignalForSummarize(aggregation: GithubReposAggregation) {
  const combinedSummary = aggregation.cross_repo_common_patterns.length
    ? `Cross-repo patterns: ${aggregation.cross_repo_common_patterns
        .slice(0, 3)
        .map((p) => p.pattern)
        .join("; ")}`
    : aggregation.per_repo.map((r) => r.summary).join(" | ");

  const mainEvidence = [
    aggregation.attribution_line,
    ...aggregation.cross_repo_common_patterns.slice(0, 4).map(
      (p) => `${p.pattern} (${p.repos.join(" + ")})`
    ),
    ...aggregation.per_repo
      .flatMap((repo) =>
        repo.top_pain_points.slice(0, 2).map((item: unknown) => {
          if (typeof item === "object" && item && "theme" in item) {
            return `${repo.repo_name}: ${String((item as { theme?: string }).theme ?? "")}`;
          }
          return "";
        })
      )
      .filter(Boolean)
      .slice(0, 4),
  ];

  const confidences = aggregation.per_repo.map((r) => r.confidence);
  const aggregateConfidence = confidences.includes("high")
    ? "high"
    : confidences.includes("medium_high")
      ? "medium_high"
      : "medium";

  return {
    record_count: aggregation.total_record_count,
    repo_count: aggregation.repo_count,
    attribution: aggregation.attribution_line,
    per_repo: aggregation.per_repo.map((repo) => ({
      repo_name: repo.repo_name,
      record_count: repo.record_count,
      issue_body_count: repo.issue_body_count,
      comment_count: repo.comment_count,
      confidence: repo.confidence,
      summary: repo.summary,
    })),
    cross_repo_common_patterns: aggregation.cross_repo_common_patterns,
    repo_specific_noise: aggregation.repo_specific_noise,
    bug_noise: aggregation.bug_noise,
    analysis: {
      summary: combinedSummary,
      confidence: aggregateConfidence,
      pain_points: aggregation.per_repo.flatMap((repo) => repo.top_pain_points).slice(0, 8),
      feature_requests: aggregation.per_repo.flatMap((repo) => repo.feature_requests).slice(0, 6),
      switching_signals: aggregation.per_repo.flatMap((repo) => repo.switching_signals).slice(0, 4),
      mvp_opportunities: aggregation.per_repo.flatMap((repo) => repo.mvp_opportunities).slice(0, 4),
      low_priority_noise: aggregation.per_repo.flatMap((repo) => repo.low_priority_noise).slice(0, 4),
      pricing_objections: [],
      next_steps: [
        "Prioritize cross-repo common patterns over latest-repo narrative.",
        "Exclude repo-specific noise from MVP must-have.",
      ],
    },
    disclaimer: aggregation.disclaimer,
    main_evidence: mainEvidence,
  };
}
