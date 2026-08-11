import type { EvidenceCountSnapshot } from "@/lib/agent/policy";
import type { WorthGrade, WorthScore } from "@/lib/signals/worth-score";

export type ActionPlanKind = "collect_evidence" | "narrow_mvp";

export type ActionPlanResult = {
  kind: ActionPlanKind;
  grade: WorthGrade;
  score: number;
  markdown: string;
  this_week: string[];
  not_doing: string[];
  evidence_gaps: string[];
  mvp_slice: string[];
  allows_prd: boolean;
  allows_prompt: boolean;
};

function isGoGrade(grade: WorthGrade) {
  return grade === "STRONG_GO" || grade === "WEAK_GO";
}

function buildThisWeek(
  grade: WorthGrade,
  counts: EvidenceCountSnapshot,
  mvpImplications: string[]
): string[] {
  if (!isGoGrade(grade)) {
    const steps: string[] = [];
    if (counts.github_repos < 2) {
      steps.push(
        "Import a second comparable GitHub repo (or a different issue slice) to reduce single-repo bias."
      );
    }
    if (counts.alternatives < 2) {
      steps.push(
        "Extract alternative/workaround signals (or paste how users cope today)."
      );
    }
    if (counts.survey_responses === 0 && counts.public_comments === 0) {
      steps.push(
        "Collect direct user feedback: short survey, 3–5 interviews, or paste public comments."
      );
    }
    if (counts.search_signals === 0 && counts.extracted_pages === 0) {
      steps.push(
        "Run market discovery: search + extract 3–6 high-relevance pages."
      );
    }
    while (steps.length < 3) {
      steps.push(
        "Re-run Evidence Board summary and only continue if Worth Score rises into WEAK_GO+."
      );
    }
    return steps.slice(0, 3);
  }

  const mvp = mvpImplications.map((s) => s.trim()).filter(Boolean).slice(0, 2);
  const steps = [
    mvp[0]
      ? `Ship the narrowest slice: ${mvp[0]}`
      : "Define one narrow MVP slice with a clear success metric for this week.",
    mvp[1]
      ? `Validate slice #2 only if #1 lands: ${mvp[1]}`
      : "Talk to 3 target users / maintainers about the slice before expanding scope.",
    "Write Explicitly out of scope into the PRD and refuse feature creep this week.",
  ];
  return steps;
}

function buildNotDoing(grade: WorthGrade): string[] {
  if (!isGoGrade(grade)) {
    return [
      "Do not generate a build-oriented PRD yet.",
      "Do not start coding or expand architecture.",
      "Do not treat search snippets or marketing pages as paid-demand proof.",
    ];
  }
  return [
    "Do not build a broad platform / multi-tenant / billing stack this week.",
    "Do not add more than 3 must-have features.",
    "Do not treat adjacent GitHub noise as core MVP scope.",
  ];
}

function buildEvidenceGaps(counts: EvidenceCountSnapshot): string[] {
  const gaps: string[] = [];
  if (counts.survey_responses === 0) {
    gaps.push("No survey / interview responses.");
  }
  if (counts.github_records === 0) {
    gaps.push("No GitHub issues/comments imported.");
  } else if (counts.github_repos < 2) {
    gaps.push("Only one GitHub repository supports the conclusion.");
  }
  if (counts.alternatives === 0) {
    gaps.push("No workaround / alternative signals detected.");
  }
  if (counts.public_comments === 0) {
    gaps.push("No public/competitor comment imports.");
  }
  if (counts.search_signals === 0 && counts.extracted_pages === 0) {
    gaps.push("No search-demand or extracted-page signals.");
  }
  if (gaps.length === 0) {
    gaps.push("Primary gaps are qualitative: conflicts, willingness to pay, and switching cost.");
  }
  return gaps;
}

function whatWouldChangeScore(counts: EvidenceCountSnapshot): string[] {
  const tips: string[] = [];
  if (counts.github_repos < 2) {
    tips.push("Add a second repo → raises coverage + corroboration (and lifts the single-repo cap).");
  }
  if (counts.alternatives < 2) {
    tips.push("Capture ≥2 workaround signals → raises corroboration.");
  }
  if (counts.survey_responses + counts.public_comments < 5) {
    tips.push("Add direct comments/survey responses → raises volume.");
  }
  if (tips.length === 0) {
    tips.push("Resolve conflicts and re-summarize; demand_strength can rise only with stronger direct evidence.");
  }
  return tips;
}

/**
 * Deterministic plan.md from worth score + evidence counts.
 * Structure is code-locked; copy is English templates (UI can wrap/localize labels).
 */
export function buildActionPlan(input: {
  projectTitle: string;
  worth: WorthScore;
  counts: EvidenceCountSnapshot;
  mvpImplications?: string[];
  risks?: string[];
  mainEvidence?: string[];
}): ActionPlanResult {
  const grade = input.worth.grade;
  const go = isGoGrade(grade);
  const kind: ActionPlanKind = go ? "narrow_mvp" : "collect_evidence";
  const this_week = buildThisWeek(
    grade,
    input.counts,
    input.mvpImplications ?? []
  );
  const not_doing = buildNotDoing(grade);
  const evidence_gaps = buildEvidenceGaps(input.counts);
  const mvp_slice = go
    ? (input.mvpImplications ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 3)
    : [];

  const breakdownLines = input.worth.breakdown
    .map(
      (b) =>
        `- ${b.key}: ${b.points}${b.max > 0 ? `/${b.max}` : ""} — ${b.note}`
    )
    .join("\n");

  const sections: string[] = [
    `# Action plan — ${input.projectTitle}`,
    ``,
    `## Verdict: ${grade} (${input.worth.score}/100)`,
    ``,
    input.worth.one_liner,
    ``,
    `## This week (3 steps)`,
    ...this_week.map((s, i) => `${i + 1}. ${s}`),
    ``,
    `## Explicitly NOT doing`,
    ...not_doing.map((s) => `- ${s}`),
    ``,
    `## Evidence gaps / next signals`,
    ...evidence_gaps.map((s) => `- ${s}`),
  ];

  if (go && mvp_slice.length > 0) {
    sections.push(``, `## MVP slice`, ...mvp_slice.map((s) => `- ${s}`));
  }

  if (!go) {
    sections.push(
      ``,
      `## What would change the score`,
      ...whatWouldChangeScore(input.counts).map((s) => `- ${s}`)
    );
  }

  if ((input.risks ?? []).length > 0) {
    sections.push(
      ``,
      `## Top risks`,
      ...(input.risks ?? []).slice(0, 5).map((s) => `- ${s}`)
    );
  }

  if ((input.mainEvidence ?? []).length > 0) {
    sections.push(
      ``,
      `## Main evidence (keep visible)`,
      ...(input.mainEvidence ?? []).slice(0, 5).map((s) => `- ${s}`)
    );
  }

  sections.push(``, `## Worth score breakdown`, breakdownLines, ``);

  return {
    kind,
    grade,
    score: input.worth.score,
    markdown: sections.join("\n"),
    this_week,
    not_doing,
    evidence_gaps,
    mvp_slice,
    allows_prd: go,
    allows_prompt: grade === "STRONG_GO",
  };
}

export function shouldAllowBuildPrd(grade: WorthGrade | string | null | undefined) {
  return grade === "STRONG_GO" || grade === "WEAK_GO";
}

export function shouldAutoGeneratePrompt(grade: WorthGrade | string | null | undefined) {
  return grade === "STRONG_GO";
}
