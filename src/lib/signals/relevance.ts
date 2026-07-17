export type SignalRelevance =
  | "direct_support"
  | "adjacent_signal"
  | "weak_reference"
  | "irrelevant";

export type ClassifiedItem = {
  label: string;
  relevance: SignalRelevance;
  reason: string;
  usable_for_mvp: boolean;
};

export type SignalRelevanceSummary = {
  direct_support: ClassifiedItem[];
  adjacent_signal: ClassifiedItem[];
  weak_reference: ClassifiedItem[];
  irrelevant: ClassifiedItem[];
};

type ProjectLike = {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
};

type GithubAnalysisSnippet = {
  pain_points?: { theme?: string; severity?: string; evidence_count?: number }[];
  feature_requests?: unknown[];
  mvp_opportunities?: unknown[];
  low_priority_noise?: unknown[];
  summary?: string;
  confidence?: string;
};

const ADJACENT_CODING_TOOL_REPOS = [
  "plandex",
  "aider",
  "continue",
  "cody",
  "devin",
  "cursor",
  "copilot",
];

const ADJACENT_ISSUE_THEMES = [
  /panic/i,
  /token limit/i,
  /provider config/i,
  /cli flag/i,
  /terminal compat/i,
  /azure openai/i,
  /hooks?/i,
  /model pack/i,
  /compose edit/i,
  /json edit/i,
];

const VALIDATION_KEYWORDS = [
  "validation",
  "validate",
  "demand",
  "survey",
  "research",
  "evidence",
  "prd",
  "mvp",
  "hypothesis",
  "questionnaire",
  "feedback",
  "验证",
  "需求",
  "问卷",
  "调研",
  "证据",
];

const GITHUB_MAINTAINER_KEYWORDS = [
  "github issue",
  "github issues",
  "issue triage",
  "issues-to-roadmap",
  "issue to roadmap",
  "maintainer",
  "open source maintainer",
  "developer tool",
  "dev tool",
  "roadmap",
  "feature request",
  "enhancement request",
  "contributor",
  "triage",
  "开源",
  "维护者",
  "路线图",
  "issue 管理",
  "需求整理",
];

const DEVELOPER_TOOL_REPO_HINTS = [
  "lazygit",
  "bruno",
  "usebruno",
  "hoppscotch",
  "postman",
  "insomnia",
  "api-client",
  "api client",
  "openapi",
  "git-",
  "/cli",
  "cli-",
  "terminal",
  "tui",
  "devtool",
  "dev-tool",
  "productivity",
  "eslint",
  "prettier",
  "terraform",
  "docker",
  "kubernetes",
  "npm",
  "cargo",
  "rust-analyzer",
  "oh-my-zsh",
  "fzf",
  "ripgrep",
  "bat-",
  "exa",
  "eza",
];

const ROADMAP_ISSUE_SIGNAL_PATTERNS = [
  /feature request/i,
  /enhancement/i,
  /workflow/i,
  /friction/i,
  /workaround/i,
  /manual(ly)?/i,
  /triage/i,
  /roadmap/i,
  /priorit/i,
  /\blabels?\b/i,
  /github projects?/i,
  /discussion/i,
  /contributor/i,
  /maintainer/i,
  /cluster/i,
  /duplicate issue/i,
  /commit search/i,
  /ai (assist|feedback|review|comment)/i,
  /copy.?paste/i,
  /high.?comment/i,
];

const REPO_SPECIFIC_ISSUE_PATTERNS = [
  /numstat/i,
  /scroll bug/i,
  /input box/i,
  /keybind/i,
  /key bind/i,
  /pane layout/i,
  /status bar/i,
  /lazygit/i,
  /confirm on quit/i,
  /refresh key/i,
  /specific ui/i,
  /this repo only/i,
];

const SINGLE_BUG_NOISE_PATTERNS = [
  /crash/i,
  /segfault/i,
  /\bpanic\b/i,
  /dependency bump/i,
  /\btypo\b/i,
  /antivirus/i,
  /false positive/i,
  /memory leak/i,
  /cpu freeze/i,
  /regression on/i,
  /windows only/i,
  /macos only/i,
  /linux only/i,
];

function projectKeywords(project: ProjectLike) {
  const text = [
    project.title,
    project.ideaDescription,
    project.problemStatement ?? "",
    project.targetUsers ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return { text, validationFocused: VALIDATION_KEYWORDS.some((kw) => text.includes(kw)) };
}

export function isGithubMaintainerFocusedProject(project: ProjectLike): boolean {
  const { text } = projectKeywords(project);
  const hasGithub = /\bgithub\b/.test(text);
  const hasIssue = /\bissues?\b/.test(text);
  const maintainerHits = GITHUB_MAINTAINER_KEYWORDS.filter((kw) => text.includes(kw)).length;

  if (hasGithub && hasIssue) return true;
  if (maintainerHits >= 2) return true;
  if (maintainerHits >= 1 && (hasGithub || hasIssue || text.includes("roadmap") || text.includes("triage"))) {
    return true;
  }
  return false;
}

function isDeveloperToolRepo(sourceName: string): boolean {
  const name = sourceName.toLowerCase();
  if (ADJACENT_CODING_TOOL_REPOS.some((repo) => name.includes(repo))) {
    return false;
  }
  return DEVELOPER_TOOL_REPO_HINTS.some((hint) => name.includes(hint));
}

function hasRoadmapRelevantIssueSignals(github?: GithubAnalysisSnippet | null): boolean {
  if (!github) return false;

  if ((github.feature_requests?.length ?? 0) > 0) return true;
  if ((github.mvp_opportunities?.length ?? 0) > 0) return true;

  const themes = (github.pain_points ?? [])
    .map((point) => point.theme ?? "")
    .filter(Boolean);

  const roadmapThemes = themes.filter(
    (theme) =>
      ROADMAP_ISSUE_SIGNAL_PATTERNS.some((pattern) => pattern.test(theme)) &&
      !SINGLE_BUG_NOISE_PATTERNS.some((pattern) => pattern.test(theme))
  );
  if (roadmapThemes.length > 0) return true;

  const strongPains = (github.pain_points ?? []).filter(
    (point) => (point.evidence_count ?? 0) >= 2 || point.severity === "high"
  );
  if (strongPains.length > 0) return true;

  return github.confidence === "medium_high" || github.confidence === "high";
}

function classifyByText(
  label: string,
  text: string,
  projectText: string,
  validationFocused: boolean
): ClassifiedItem {
  const lower = text.toLowerCase();
  const overlap = VALIDATION_KEYWORDS.filter(
    (kw) => lower.includes(kw) && projectText.includes(kw)
  );

  if (overlap.length >= 2) {
    return {
      label,
      relevance: "direct_support",
      reason: "Theme aligns with the product validation problem.",
      usable_for_mvp: true,
    };
  }

  if (ADJACENT_ISSUE_THEMES.some((pattern) => pattern.test(text))) {
    return {
      label,
      relevance: "adjacent_signal",
      reason:
        "Describes another AI coding tool's reliability/config issue, not direct demand-validation demand.",
      usable_for_mvp: false,
    };
  }

  if (validationFocused && overlap.length === 1) {
    return {
      label,
      relevance: "weak_reference",
      reason: "Partial overlap with validation language only.",
      usable_for_mvp: false,
    };
  }

  if (VALIDATION_KEYWORDS.some((kw) => lower.includes(kw))) {
    return {
      label,
      relevance: "weak_reference",
      reason: "Mentions validation indirectly without strong product alignment.",
      usable_for_mvp: false,
    };
  }

  return {
    label,
    relevance: "irrelevant",
    reason: "Not clearly connected to the target product problem.",
    usable_for_mvp: false,
  };
}

function classifyGithubPainTheme(
  theme: string,
  project: ProjectLike,
  sourceClass: ClassifiedItem
): ClassifiedItem {
  const maintainerFocused = isGithubMaintainerFocusedProject(project);

  if (SINGLE_BUG_NOISE_PATTERNS.some((pattern) => pattern.test(theme))) {
    return {
      label: theme,
      relevance: "weak_reference",
      reason: "Single bug, platform-specific, or low-signal noise — not a roadmap driver.",
      usable_for_mvp: false,
    };
  }

  if (REPO_SPECIFIC_ISSUE_PATTERNS.some((pattern) => pattern.test(theme))) {
    return {
      label: theme,
      relevance: "adjacent_signal",
      reason:
        "Repo-specific implementation detail — cite as example only, not a universal MVP feature.",
      usable_for_mvp: false,
    };
  }

  if (maintainerFocused && sourceClass.relevance === "direct_support") {
    if (ROADMAP_ISSUE_SIGNAL_PATTERNS.some((pattern) => pattern.test(theme))) {
      return {
        label: theme,
        relevance: "direct_support",
        reason:
          "Theme reflects maintainer triage, feature, workflow, or workaround patterns relevant to the product.",
        usable_for_mvp: true,
      };
    }
  }

  if (maintainerFocused && sourceClass.relevance !== "irrelevant") {
    return {
      label: theme,
      relevance: "adjacent_signal",
      reason:
        "Issue theme illustrates maintainer context but needs human review before MVP inclusion.",
      usable_for_mvp: false,
    };
  }

  const { text, validationFocused } = projectKeywords(project);
  return classifyByText(theme, theme, text, validationFocused);
}

function classifyGithubSource(
  sourceName: string | null | undefined,
  project: ProjectLike,
  githubAnalysis?: GithubAnalysisSnippet | null
): ClassifiedItem {
  const name = (sourceName ?? "").toLowerCase();
  const { validationFocused } = projectKeywords(project);
  const maintainerFocused = isGithubMaintainerFocusedProject(project);

  if (ADJACENT_CODING_TOOL_REPOS.some((repo) => name.includes(repo))) {
    return {
      label: sourceName ?? "GitHub source",
      relevance: "adjacent_signal",
      reason:
        "Imported repo is an AI coding/workflow tool. Its issues reflect that product's ops/config pain, not direct proof of demand-validation demand.",
      usable_for_mvp: false,
    };
  }

  if (maintainerFocused) {
    const devToolRepo = isDeveloperToolRepo(name);
    const roadmapSignals = hasRoadmapRelevantIssueSignals(githubAnalysis);

    if (devToolRepo && roadmapSignals) {
      return {
        label: sourceName ?? "GitHub source",
        relevance: "direct_support",
        reason:
          "GitHub-first maintainer/roadmap project with developer-tool repo issues showing triage, feature, workflow, or workaround signals.",
        usable_for_mvp: true,
      };
    }

    if (devToolRepo || roadmapSignals) {
      return {
        label: sourceName ?? "GitHub source",
        relevance: "adjacent_signal",
        reason:
          "Developer-tool or issue-rich repo provides maintainer-context evidence; treat as patterns, not universal demand proof.",
        usable_for_mvp: false,
      };
    }
  }

  if (/prd|validation|survey|research|feedback|requirements/.test(name)) {
    return {
      label: sourceName ?? "GitHub source",
      relevance: validationFocused ? "direct_support" : "weak_reference",
      reason: "Repo theme appears closer to product/requirements validation.",
      usable_for_mvp: validationFocused,
    };
  }

  return {
    label: sourceName ?? "GitHub source",
    relevance: "weak_reference",
    reason: "GitHub source relevance to the target product is unclear.",
    usable_for_mvp: false,
  };
}

function classifyPainThemes(
  themes: string[],
  project: ProjectLike,
  sourceClass?: ClassifiedItem
): ClassifiedItem[] {
  const maintainerFocused = isGithubMaintainerFocusedProject(project);
  if (maintainerFocused && sourceClass) {
    return themes.map((theme) => classifyGithubPainTheme(theme, project, sourceClass));
  }

  const { text, validationFocused } = projectKeywords(project);
  return themes.map((theme) => classifyByText(theme, theme, text, validationFocused));
}

function classifyAlternative(
  description: string,
  toolOrMethod: string | undefined,
  project: ProjectLike
): ClassifiedItem {
  const combined = `${description} ${toolOrMethod ?? ""}`;
  const lower = combined.toLowerCase();

  if (isGithubMaintainerFocusedProject(project)) {
    if (
      /github projects?|labels?|manual (triage|summary|copy)|copy.?paste|gh cli|glab|discord|slack|notion|linear|jira|spreadsheet|script|custom command|workaround|roadmap/.test(
        lower
      )
    ) {
      return {
        label: description,
        relevance: "direct_support",
        reason: "Manual maintainer triage/roadmap workaround aligned with GitHub-first validation.",
        usable_for_mvp: true,
      };
    }
  }

  if (
    /chatgpt|notion|google forms|excel|spreadsheet|manual search|survey/.test(lower) &&
    /validation|research|prd|survey|feedback|验证|问卷|调研/.test(lower)
  ) {
    return {
      label: description,
      relevance: "direct_support",
      reason: "Describes a manual validation workflow relevant to the target problem.",
      usable_for_mvp: true,
    };
  }

  if (/plandex|model pack|compose|json edit|container/.test(lower)) {
    return {
      label: description,
      relevance: "adjacent_signal",
      reason: "Workaround belongs to another AI coding tool, not this product's core problem.",
      usable_for_mvp: false,
    };
  }

  return classifyByText(description, combined, projectKeywords(project).text, true);
}

function githubPrdUsage(sourceClass: ClassifiedItem): string {
  if (sourceClass.relevance === "direct_support") {
    return "May inform MVP triage/roadmap/classification features. Do not import repo-specific UI fixes or single-bug reports into must-have.";
  }
  return "Adjacent reference only — do not import repo-specific fixes into MVP.";
}

function processGithubRepoBlock(
  project: ProjectLike,
  repo: {
    repo_name: string;
    summary?: string;
    confidence?: string;
    top_pain_points?: { theme?: string; severity?: string; evidence_count?: number }[];
    feature_requests?: unknown[];
    mvp_opportunities?: { opportunity?: string }[];
    low_priority_noise?: { theme?: string; reason?: string }[];
  },
  push: (item: ClassifiedItem) => void
) {
  const sourceLabel = `${repo.repo_name} Issues`;
  const sourceClass = classifyGithubSource(sourceLabel, project, {
    pain_points: repo.top_pain_points,
    feature_requests: repo.feature_requests,
    mvp_opportunities: repo.mvp_opportunities,
    low_priority_noise: repo.low_priority_noise,
    summary: repo.summary,
    confidence: repo.confidence,
  });
  push(sourceClass);

  const painThemes = (repo.top_pain_points ?? [])
    .map((point) => point.theme)
    .filter(Boolean) as string[];
  classifyPainThemes(painThemes, project, sourceClass).forEach(push);

  const featureThemes = (repo.feature_requests ?? [])
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        return String(record.feature ?? record.theme ?? "");
      }
      return "";
    })
    .filter(Boolean);
  classifyPainThemes(featureThemes, project, sourceClass).forEach(push);

  const opportunityThemes = (repo.mvp_opportunities ?? [])
    .map((item) => String(item.opportunity ?? ""))
    .filter(Boolean);
  classifyPainThemes(opportunityThemes, project, sourceClass).forEach(push);

  return {
    ...repo,
    relevance: sourceClass,
    classified_pain_points: classifyPainThemes(painThemes, project, sourceClass),
    prd_usage: githubPrdUsage(sourceClass),
  };
}

export function enrichSignalContextWithRelevance(
  project: ProjectLike,
  signalContext: Record<string, unknown>
) {
  const summary: SignalRelevanceSummary = {
    direct_support: [],
    adjacent_signal: [],
    weak_reference: [],
    irrelevant: [],
  };

  const maintainerFocused = isGithubMaintainerFocusedProject(project);

  function push(item: ClassifiedItem) {
    summary[item.relevance].push(item);
  }

  const githubReposSummary = signalContext.github_repos_summary as
    | {
        per_repo?: Array<{
          repo_name: string;
          summary?: string;
          confidence?: string;
          top_pain_points?: { theme?: string; severity?: string; evidence_count?: number }[];
          feature_requests?: unknown[];
          mvp_opportunities?: { opportunity?: string }[];
          low_priority_noise?: { theme?: string; reason?: string }[];
        }>;
        cross_repo_common_patterns?: Array<{
          pattern: string;
          category?: string;
          repos?: string[];
          prd_usage?: string;
        }>;
        repo_specific_noise?: string[];
        bug_noise?: string[];
        attribution_line?: string;
      }
    | null
    | undefined;

  let githubReposBlock: Record<string, unknown> | null | undefined = githubReposSummary as
    | Record<string, unknown>
    | null
    | undefined;

  if (githubReposSummary?.per_repo?.length) {
    const classifiedRepos = githubReposSummary.per_repo.map((repo) =>
      processGithubRepoBlock(project, repo, push)
    );
    for (const pattern of githubReposSummary.cross_repo_common_patterns ?? []) {
      push({
        label: pattern.pattern,
        relevance: "direct_support",
        reason:
          pattern.prd_usage ??
          `Cross-repo common pattern across ${(pattern.repos ?? []).join(" + ")}.`,
        usable_for_mvp: true,
      });
    }
    for (const noise of githubReposSummary.repo_specific_noise ?? []) {
      push({
        label: noise,
        relevance: "adjacent_signal",
        reason: "Repo-specific implementation detail — example only, not universal MVP.",
        usable_for_mvp: false,
      });
    }
    for (const noise of githubReposSummary.bug_noise ?? []) {
      push({
        label: noise,
        relevance: "weak_reference",
        reason: "Single-bug or platform-specific noise — not a roadmap driver.",
        usable_for_mvp: false,
      });
    }
    githubReposBlock = {
      ...githubReposSummary,
      per_repo: classifiedRepos,
      prd_usage:
        "Use attribution_line for counts. Prioritize cross_repo_common_patterns over any single repo narrative.",
    };
  }

  const github = signalContext.github_issues_analysis as
    | ({
        source?: { name?: string } | null;
        pain_points?: { theme?: string; severity?: string; evidence_count?: number }[];
        feature_requests?: unknown[];
        mvp_opportunities?: { opportunity?: string }[];
        low_priority_noise?: { theme?: string; reason?: string }[];
      } & GithubAnalysisSnippet)
    | null
    | undefined;

  let githubBlock: Record<string, unknown> | null | undefined = github as
    | Record<string, unknown>
    | null
    | undefined;
  if (github && !githubReposSummary?.per_repo?.length) {
    const sourceClass = classifyGithubSource(github.source?.name, project, github);
    push(sourceClass);
    const painThemes = (github.pain_points ?? [])
      .map((point) => point.theme)
      .filter(Boolean) as string[];
    const classifiedPains = classifyPainThemes(painThemes, project, sourceClass);
    classifiedPains.forEach(push);

    const featureThemes = (github.feature_requests ?? [])
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          return String(record.feature ?? record.theme ?? "");
        }
        return "";
      })
      .filter(Boolean);
    classifyPainThemes(featureThemes, project, sourceClass).forEach(push);

    const opportunityThemes = (github.mvp_opportunities ?? [])
      .map((item) => String(item.opportunity ?? ""))
      .filter(Boolean);
    classifyPainThemes(opportunityThemes, project, sourceClass).forEach(push);

    githubBlock = {
      ...github,
      relevance: sourceClass,
      classified_pain_points: classifiedPains,
      prd_usage: githubPrdUsage(sourceClass),
    };
  }

  const alternatives = signalContext.alternative_signal_analysis as
    | {
        alternative_signals?: {
          description?: string;
          tool_or_method?: string;
        }[];
      }
    | null
    | undefined;

  let alternativeBlock: Record<string, unknown> | null | undefined = alternatives as
    | Record<string, unknown>
    | null
    | undefined;
  if (alternatives?.alternative_signals?.length) {
    const classifiedAlternatives = alternatives.alternative_signals.map((signal) =>
      classifyAlternative(signal.description ?? "", signal.tool_or_method, project)
    );
    classifiedAlternatives.forEach(push);
    alternativeBlock = {
      ...alternatives,
      classified_alternatives: classifiedAlternatives,
      prd_usage:
        "Only direct_support alternatives may inform MVP entry points. Adjacent tool workarounds must be labeled as adjacent reference.",
    };
  }

  const publicAnalysis = signalContext.public_comment_analysis as
    | { source?: { type?: string; name?: string } | null; pain_points?: { theme?: string }[] }
    | null
    | undefined;

  let publicBlock = publicAnalysis;
  if (publicAnalysis) {
    const sourceName = publicAnalysis.source?.name ?? publicAnalysis.source?.type ?? "public comments";
    if (publicAnalysis.source?.type === "github_issue") {
      push(classifyGithubSource(sourceName, project, publicAnalysis as GithubAnalysisSnippet));
    } else {
      push({
        label: sourceName,
        relevance: "direct_support",
        reason: "Imported public/competitor comments directly tied to user-provided sources.",
        usable_for_mvp: true,
      });
    }
    publicBlock = publicAnalysis;
  }

  const adjacentDominant =
    summary.direct_support.length === 0 &&
    summary.adjacent_signal.length > 0 &&
    summary.adjacent_signal.length >= summary.weak_reference.length;

  return {
    ...signalContext,
    public_comment_analysis: publicBlock ?? signalContext.public_comment_analysis,
    github_repos_summary: githubReposBlock ?? signalContext.github_repos_summary,
    github_issues_analysis: githubBlock ?? signalContext.github_issues_analysis,
    alternative_signal_analysis: alternativeBlock ?? signalContext.alternative_signal_analysis,
    signal_relevance_summary: summary,
    prd_relevance_rules: {
      direct_support: "May support MVP must-have decisions.",
      adjacent_signal:
        "May appear only as adjacent reference with explicit label — never as core MVP must-have.",
      weak_reference: "Background only — do not drive MVP scope.",
      irrelevant: "Ignore for MVP and PRD scope.",
      adjacent_dominant: adjacentDominant,
      github_maintainer_mode: maintainerFocused,
      github_maintainer_rules: maintainerFocused
        ? "Use github_repos_summary.attribution_line for per-repo counts. Prioritize cross_repo_common_patterns for MVP. Never attribute total_record_count to one repo. Exclude repo-specific UI fixes, single-bug reports, and low_priority_noise from must-have."
        : null,
      github_attribution_rules:
        "Say 'N GitHub records across M repos' with per-repo breakdown. Do not call records 'issues'. Never write '147 issues (repo-name)' unless that repo alone has 147 records.",
      confidence_penalty: adjacentDominant
        ? "Primary evidence is adjacent to the target problem; lower confidence and narrow MVP."
        : null,
    },
  };
}
