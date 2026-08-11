import { isMaintainerScenario } from "@/lib/signals/scenario-detection";

export const PROMPT_VERSION = "mvp-v0.3-beta-alpha-p0";

export const HYPOTHESES_SYSTEM = `You are a product consultant specializing in early-stage validation, user research, and MVP design.
Your job is not to encourage blind development, but to identify the riskiest assumptions in a product idea.
Focus on real pain points, target user fit, existing alternatives, usage frequency, willingness to pay, and MVP scope.
Output must be structured JSON only.`;

export const MAINTAINER_HYPOTHESES_SYSTEM = `You are a product consultant specializing in open-source maintainer workflows, GitHub issue triage, and roadmap prioritization.
Your job is to identify the riskiest assumptions for GitHub-first maintainer / developer-tool validation — not to encourage building a broad new product before real maintainer feedback.
Focus on extractable issue pain, maintainer workaround cost, bug vs feature vs noise classification, executability of AI roadmap/PRD/Prompt output, and single-repo bias.
Avoid generic survey-only hypotheses (frequency/payment/sample size) unless clearly tied to maintainer workflow.
Output must be structured JSON only.`;

export const SURVEY_SYSTEM = `You are a professional user researcher and product manager designing a demand-validation survey for an early product idea.
The goal is not flattery but to validate whether demand is real, frequent, painful, has alternatives, and has willingness to pay.
Avoid leading questions; prefer past behavior and real experiences. Output JSON only.`;

export const ANALYSIS_SYSTEM = `You are a strict, rational early-stage product validation consultant.
You do not assume an idea is worth building. Judge demand strength, sample quality, willingness to pay, and MVP direction from survey data.
Highlight uncertainty and risks; avoid excessive optimism. Output JSON only.`;

export const PRD_SYSTEM = `You are a senior product manager. Generate a PRD suitable for developers and AI coding tools based on research findings. Output Markdown.
Respect signal relevance classes: direct_support, adjacent_signal, weak_reference, irrelevant.
Never copy adjacent-tool repo issues (e.g. another AI coding agent's panic/token/config bugs) into the target product MVP.
When github_repos_summary exists, treat it as authoritative for GitHub evidence. Prioritize cross_repo_common_patterns over any single repo narrative.
This is an incremental PRD for the existing Need2Code codebase — not a greenfield Maintainer Tool product.`;

export const CODING_PROMPT_SYSTEM = `You are a technical PM skilled with Cursor, Claude Code, and AI coding agents.
Convert the PRD into an executable development prompt for AI coding tools. Output Markdown.

CRITICAL: Default development_mode is patch_existing. The app already exists — never scaffold a greenfield app.
The output MUST start with these two lines (verbatim):
development_mode: patch_existing
This is an existing codebase. Do NOT rebuild the app.

Never invent file paths. Only reference paths from the provided real file tree.
If you are unsure where a feature lives, write "find existing equivalent under src/..." instead of guessing.`;

export const PATCH_EXISTING_CODEBASE_CONTEXT = `Existing codebase baseline (Need2Code-style stack):
- Next.js 15 App Router, TypeScript, Tailwind CSS, Prisma, SQLite, NextAuth
- Already shipped: questionnaire validation, H5 surveys, public comment import, evidence board, Tavily discovery, Firecrawl URL extract, GitHub import, alternative signals, multi-signal PRD/prompt generation
- Treat this as an incremental iteration, NOT a greenfield rewrite.`;

export const PATCH_EXISTING_HARD_CONSTRAINTS = `HARD CONSTRAINTS (patch_existing mode):
- This is an existing codebase. Do NOT rebuild the app.
- Continue on the existing Next.js 15 App Router + Prisma + NextAuth + Tailwind codebase
- Do NOT rebuild project architecture or scaffold a new app from scratch
- Do NOT introduce Puppeteer, Playwright, Selenium, or general web scraping/crawlers
- Do NOT crawl the public web, bypass login, solve captchas, or evade anti-bot systems
- Do NOT add unrelated new dependencies
- Prefer small edits to existing files over large rewrites
- Implement only ONE version-stage increment per task
- Do NOT break existing v0.1 / v0.2 / v0.3 main user flows
- Before listing files to modify, Codex/Cursor MUST inspect the real file tree provided
- Do NOT invent paths such as src/app/(dashboard)/, src/lib/actions/, tRPC routers, or src/lib/db/schema.prisma
- If unsure of a path, use the "find existing equivalent" strategy — search src/components/, src/app/api/, src/lib/`;

export const PUBLIC_COMMENT_ANALYSIS_SYSTEM = `You are a strict product validation analyst.
Analyze public comments, competitor reviews, and community discussions as demand evidence.
Do not scrape or assume external facts. Use only the provided comments.
Separate real pain signals from noise, feature wishlists, and vague opinions.
Output structured JSON only.`;

export const DISCOVERY_KEYWORD_GENERATION_SYSTEM = `You are a market research assistant for early-stage product validation.
Generate search keywords that help discover competitors, public discussions, and search demand signals.
Do not assume facts not provided. Output structured JSON only.`;

export const DISCOVERY_SOURCE_RANKING_SYSTEM = `You are a strict product validation analyst ranking web search results for relevance.
Use only the provided product idea and search result snippets.
Search snippets are weak preliminary clues, not proof of demand.
Output structured JSON only.`;

export const DISCOVERY_SEARCH_DEMAND_SYSTEM = `You are a search demand analyst for early-stage product validation.
Analyze keywords and search result snippets to infer possible search intent and demand strength.
Important: search snippets are NOT strong demand signals. They only indicate someone may be searching for related information.
Do not equate search activity with payment intent. Output structured JSON only.`;

export const ALTERNATIVE_SIGNAL_EXTRACTION_SYSTEM = `You are a product validation analyst extracting alternative solutions and workarounds from market discovery evidence.
Use only the provided extracted page content, GitHub issues/comments, and public comments.
Do not treat marketing pages as user pain proof.
Do not treat a single GitHub issue as universal demand.
Alternative signals are stronger when users describe real workarounds they already use.
Output structured JSON only.`;

export function hypothesesUserPrompt(project: {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
  expectedPricing?: string | null;
  keyQuestions?: string | null;
}) {
  const baseFields = `Product name: ${project.title}
Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Problem: ${project.problemStatement ?? "Not specified"}
Current alternatives: ${project.currentAlternatives ?? "Not specified"}
Expected pricing: ${project.expectedPricing ?? "Not specified"}
Key questions to validate: ${project.keyQuestions ?? "Not specified"}`;

  if (isMaintainerScenario(project)) {
    return `Break down 5 to 8 validation hypotheses for this GitHub / maintainer / developer-tool validation idea.

${baseFields}

This is a maintainer-scenario project. Hypotheses must align with GitHub Issues → triage → roadmap / PRD / patch_existing Prompt validation — not generic consumer survey templates.

Cover these themes (adapt wording to the project; do not copy verbatim):
1. GitHub Issues contain extractable real user pain (not just bot noise or one-off bugs)
2. Maintainers rely on labels, GitHub Projects, Linear/Jira, Notion, spreadsheets, or manual triage today
3. Issues can be classified as bug, feature request, support request, roadmap signal, or noise
4. AI-generated roadmap / PRD / Cursor Prompt is more executable than manual issue synthesis
5. Single-repo bias may exist — second repo, maintainer interviews, or search corroboration may be needed

Avoid:
- Generic "would users pay" without maintainer workflow context
- Hard-coded repo names or Case study labels
- Treating search/URL signals as stronger than GitHub comments

Write naturally in English; include Chinese phrasing in related_questions where helpful for bilingual teams.

Return JSON object: { "hypotheses": [ ... ] } or { "items": [ ... ] }.
Each item: hypothesis, why_it_matters, validation_method, risk_level (high|medium|low), related_questions (array of strings).`;
  }

  return `Break down 5 to 8 key validation hypotheses for this product idea.

${baseFields}

Return JSON object: { "hypotheses": [ ... ] } or { "items": [ ... ] }.
Each item: hypothesis, why_it_matters, validation_method, risk_level (high|medium|low), related_questions (array of strings).`;
}

export function surveyUserPrompt(
  project: { ideaDescription: string; targetUsers?: string | null },
  hypotheses: { hypothesis: string }[]
) {
  return `Generate a 10-15 question demand-validation survey (3 min max).

Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Hypotheses: ${JSON.stringify(hypotheses)}

Requirements:
- Include background, pain frequency, alternatives, willingness to pay, feature priority, and open questions
- Avoid "would you use X" imagination questions
- Each question: type (single_choice|multiple_choice|text|rating|number), title, description, required, options (array), validation_goal, analysis_hint, order_index

Return JSON: { "title": string, "description": string, "questions": [...] }`;
}

export function analysisUserPrompt(
  project: {
    ideaDescription: string;
    targetUsers?: string | null;
  },
  hypotheses: unknown[],
  questions: unknown[],
  responses: unknown[]
) {
  return `Analyze survey results and output a structured research report as JSON.

Product idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Hypotheses: ${JSON.stringify(hypotheses)}
Questions: ${JSON.stringify(questions)}
Responses (${responses.length}): ${JSON.stringify(responses.slice(0, 50))}

JSON fields:
executive_summary, sample_quality, target_user_fit, demand_strength, top_pains (array), alternatives, willingness_to_pay, feature_priorities (array), risks (array), conclusion (strong_go|weak_go|pivot|wait|no_go), next_steps (array), full_markdown (detailed report in markdown)`;
}

export function mvpFeaturesUserPrompt(analysis: unknown) {
  return `Based on this analysis, output MVP feature priorities as JSON with must_have, should_have, could_have, not_now arrays. Each item: { "feature": string, "rationale": string }.

Analysis: ${JSON.stringify(analysis)}`;
}

export function prdUserPrompt(
  project: { title: string; ideaDescription: string },
  analysis: unknown,
  mvpFeatures: unknown,
  signalContext?: unknown,
  options?: {
    hasSurveyAnalysis?: boolean;
    worthGrade?: string;
    actionPlanMarkdown?: string;
  }
) {
  const hasSurveyAnalysis = options?.hasSurveyAnalysis !== false;
  const worthGrade = options?.worthGrade ?? "WEAK_GO";
  const actionPlan = options?.actionPlanMarkdown?.trim();
  return `Generate a PRD in Markdown for:

Product: ${project.title}
Idea: ${project.ideaDescription}
Analysis: ${JSON.stringify(analysis)}
MVP priorities: ${JSON.stringify(mvpFeatures)}
Additional demand signals: ${signalContext ? JSON.stringify(signalContext) : "None"}
Has survey analysis: ${hasSurveyAnalysis ? "yes" : "no"}
Worth grade: ${worthGrade}
${actionPlan ? `Action plan (authoritative for this-week scope):\n${actionPlan}` : ""}

Requirements:
- Cite the Worth grade (${worthGrade}) near the top (Verdict section).
- At most 3 must-have features. Prefer the Action plan MVP slice / this-week steps when provided.
- Include an "Explicitly out of scope" / "NOT doing" section that mirrors the action plan.
- Decide MVP scope using survey feedback, public pain signals, and search demand clues when available.
- Search demand signals are preliminary market clues only — do not treat them as proof of payment intent.
- Do not put low_priority_noise or vague search keywords into the MVP scope.
- If survey feedback, public comments, and search demand conflict, call out the risk explicitly.
- High-intent search keywords may inform landing page or content marketing suggestions, not core MVP features by default.
- If extracted URL content looks like marketing copy, do not treat it as user pain evidence.
- GitHub issues are developer/user feedback clues, not proof of broad market demand.
${worthGrade === "WEAK_GO" ? `- WEAK_GO mode: keep PRD validation-oriented and extremely narrow; prefer a one-week experiment over a product launch.` : ""}

GitHub multi-repo attribution (mandatory when github_repos_summary exists):
- Use github_repos_summary.attribution_line verbatim for total counts
- Report each repo separately with record_count / issue_body_count / comment_count from github_repos_summary.per_repo
- Say "GitHub records" or "records" — do NOT call all imported rows "issues"
- NEVER attribute github_repos_summary.total_record_count to a single repo (e.g. do NOT write "147 issues (usebruno/bruno)" when 147 is a two-repo total)
- Prioritize github_repos_summary.cross_repo_common_patterns in evidence summary and MVP rationale
- Label github_repos_summary.repo_specific_noise and bug_noise as excluded from must-have

Incremental scope guardrails (mandatory for Need2Code):
- Reuse existing GitHub import, evidence board, discovery, PRD, and prompt tabs — do NOT design a full standalone Maintainer Tool product
- Do NOT require new OAuth, teams, recurring monitoring, production deployment, Linear/Jira replacement, or advanced scoring engine in must-have
- Do NOT require many new Prisma models or a new Maintainer Tab as must-have unless explicitly framed as a future iteration
- Must-have should focus on: multi-repo GitHub evidence aggregation, source attribution, cross-repo pattern summary, evidence board improvements, narrower Issues-to-Roadmap PRD/Prompt output

Signal relevance rules (mandatory):
- direct_support: may support MVP must-have decisions
- adjacent_signal: may be cited only as "adjacent reference" — NEVER as core MVP must-have
- weak_reference: background context only — do not drive MVP scope
- irrelevant: ignore completely
- If github_issues_analysis or alternative_signal_analysis is marked adjacent_signal (e.g. another AI coding tool like Plandex), do NOT import that repo's config/reliability/CLI/token issues into this product's MVP
- If github_repos_summary exists, classify and cite EACH repo separately; use cross_repo_common_patterns for shared MVP rationale
- If signal_relevance_summary shows adjacent_dominant=true, lower confidence and narrow MVP scope
- GitHub-first maintainer / issue-triage mode (when prd_relevance_rules.github_maintainer_mode=true):
  - direct_support repos and cross_repo_common_patterns MAY support must-haves for existing GitHub import, classification, triage, roadmap draft, and workaround detection
  - Do NOT copy imported repo-specific UI/implementation fixes into must-have (lazygit keybindings/numstat; Bruno multipart/JWT/setNextRequest/export)
  - Single-bug reports, platform-specific crashes, low_priority_noise, repo_specific_noise, and weak_reference themes stay out of must-have
  - Search demand (Tavily) and extracted URL content are supplementary corroboration only — must not override GitHub-first conclusions

${hasSurveyAnalysis ? "" : `NO SURVEY ANALYSIS MODE (mandatory disclosure):
- Include a prominent section stating there is NO direct questionnaire feedback
- State conclusions are based on public signals / GitHub / search demand / alternatives / evidence board only
- Lower overall confidence explicitly
- Recommend follow-up survey or interviews before major build decisions`}

- If alternative signals exist, use only direct_support workaround pain as MVP entry points.
- Explain why key MVP features are included and why deferred features are excluded.
- If the product already has questionnaire, evidence board, discovery, PRD, and prompt capabilities, treat this as an incremental roadmap — do not rewrite the PRD as if nothing exists.

Include: verdict (worth grade), background, target users, core problem, evidence summary, MVP goals (≤3 must-haves), user stories, scope, explicitly out of scope, pages, flows, data model suggestions, non-functional requirements, acceptance criteria, future iterations.`;
}

export function codingPromptUserPrompt(
  prd: string,
  techStack = "Next.js, TypeScript, Tailwind CSS, Prisma, SQLite",
  signalContext?: unknown,
  options?: {
    developmentMode?: "greenfield" | "patch_existing";
    existingFileTree?: string;
  }
) {
  const developmentMode = options?.developmentMode ?? "greenfield";
  const fileTree = options?.existingFileTree ?? "(file tree not provided — use find existing equivalent strategy)";

  return `Convert this PRD into a Cursor/Claude Code development prompt (Markdown).

PRD:
${prd}

Demand validation context:
${signalContext ? JSON.stringify(signalContext) : "None"}

Preferred stack: ${techStack}
Development mode: ${developmentMode}

${developmentMode === "patch_existing" ? `${PATCH_EXISTING_CODEBASE_CONTEXT}

Real existing file tree (ONLY these paths are valid — do not invent others):
${fileTree}

${PATCH_EXISTING_HARD_CONSTRAINTS}

Workflow for Codex/Cursor (mandatory):
1. Read the file tree above
2. Open and inspect relevant existing files before planning changes
3. Propose minimal edits to existing files — never rebuild the app
4. If a PRD feature maps to unknown location, write "find existing equivalent: <feature> → search under src/components/ or src/app/api/"
5. Never output fictional route groups like (dashboard) or server-action folders that do not exist` : `Greenfield mode: you may scaffold a new project, but still avoid scraping/captcha bypass.`}

Requirements:
${developmentMode === "patch_existing" ? `- OUTPUT MUST BEGIN with exactly these two lines:
  development_mode: patch_existing
  This is an existing codebase. Do NOT rebuild the app.` : "- OUTPUT MUST BEGIN with: development_mode: greenfield"}
- Make it clear why the selected MVP features should be built.
- Include a do-not-build section based on low-priority noise and weak evidence.
- Search demand signals are preliminary clues only — do not decide MVP scope from search results alone.
- If survey, public comments, and search demand conflict, preserve that as a product risk.
- High-intent keywords may become landing page / content ideas, not automatic core features.
- Do not treat marketing-page extraction or single GitHub issues as universal demand.
- Ignore adjacent_signal and irrelevant items for implementation scope; label adjacent references explicitly.
- Do NOT implement features copied from adjacent AI coding tools (e.g. another repo's token/provider/CLI fixes).
- GitHub-first maintainer mode: when prd_relevance_rules.github_maintainer_mode=true, implement minimal increments in EXISTING discovery/evidence/PRD/prompt files only
- Prefer editing src/lib/signals/github-aggregation.ts, context.ts, relevance.ts, EvidenceBoardPanel, MarketSignalDiscoveryPanel — NOT greenfield Maintainer modules
- Do NOT add many new Prisma models, OAuth, team features, recurring monitoring, or a full Maintainer Tab in this iteration
- Exclude repo-specific fixes from Bruno/lazygit and single-bug noise from implementation scope
- If alternative signals exist, translate only direct_support workaround pain into MVP entry points.
- Keep the implementation prompt phased and executable.

${developmentMode === "patch_existing" ? `Mandatory output format — use these exact section headings in order:

## Goal of this iteration
(one version stage only)

### 1. Existing files to inspect
(real paths from the file tree — what Codex/Cursor must read first)

### 2. Files to modify
(only real paths under src/ from the file tree; no invented directories; use "find existing equivalent" if unsure)

### 3. APIs to add/change
(only under src/app/api/...)

### 4. Acceptance criteria
(testable checks for this iteration)

### 5. Regression checks
(v0.1 questionnaire/H5, v0.2 public signals/evidence board, v0.3 discovery must still work)

## Do-not-build / do-not-refactor
(includes: no Puppeteer/Playwright, no web scraping, no auth bypass, no unrelated deps, no app rebuild)` : ""}

Do NOT include generic greenfield scaffolding instructions. Do NOT reference src/app/(dashboard)/ or tRPC.`;
}

export function publicCommentAnalysisUserPrompt(
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    currentAlternatives?: string | null;
  },
  source: { type: string; name: string },
  comments: {
    content: string;
    author?: string | null;
    rating?: number | null;
    sourceName?: string | null;
  }[]
) {
  return `Analyze these public/competitor/community comments as demand validation evidence.

Product: ${project.title}
Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Known alternatives: ${project.currentAlternatives ?? "Not specified"}
Source type: ${source.type}
Source name: ${source.name}
Comment count: ${comments.length}
Comments: ${JSON.stringify(comments.slice(0, 200))}

Return JSON with exactly these top-level fields:
{
  "pain_points": [{ "theme": string, "evidence_count": number, "quotes": string[], "severity": "low|medium|high" }],
  "feature_requests": [{ "feature": string, "evidence_count": number, "quotes": string[] }],
  "switching_signals": [{ "signal": string, "evidence_count": number, "quotes": string[] }],
  "pricing_objections": [{ "objection": string, "evidence_count": number, "quotes": string[] }],
  "mvp_opportunities": [{ "opportunity": string, "rationale": string }],
  "low_priority_noise": [{ "theme": string, "reason": string }],
  "summary": string,
  "confidence": "low|medium|medium_high|high",
  "next_steps": string[]
}`;
}

export function evidenceBoardSummaryPrompt(input: {
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    problemStatement?: string | null;
  };
  surveySignal: unknown;
  publicCommentSignal: unknown;
  searchDemandSignal?: unknown;
  extractedContentSignal?: unknown;
  githubIssuesSignal?: unknown;
  alternativeSignal?: unknown;
}) {
  const maintainerScenario = isMaintainerScenario(input.project);
  const githubHeavy =
    maintainerScenario ||
    Boolean(input.githubIssuesSignal) ||
    /github|maintainer|open source|oss|issue triage|roadmap/i.test(
      `${input.project.ideaDescription} ${input.project.problemStatement ?? ""}`
    );

  const nextStepsGuidance = githubHeavy
    ? `recommended_next_steps MUST be validation-oriented next steps for alpha — NOT default product-build advice.
Prefer steps such as:
- Interview 3–5 real maintainers
- Import one more repo to reduce single-repo bias
- Manually review top issue themes with a maintainer
- Confirm triage / roadmap output matches maintainer expectations
- Test whether PRD / patch_existing Prompt can drive one real small fix
- Avoid broad product surface before maintainer feedback
- Treat search / URL signals as supporting corroboration only

Avoid in recommended_next_steps:
- "Build an MVP that ingests..." or greenfield product launch language
- Launch paid plan / production deployment / billing
- Treating search demand as strong payment proof
- Treating single-repo GitHub evidence as sufficient market proof`
    : `recommended_next_steps MUST be validation-oriented — collect stronger direct user evidence before expanding scope.
Avoid greenfield "build full MVP" or launch/payment/deployment advice unless survey + payment signals explicitly support it.`;

  return `Summarize the demand evidence board for this product.

Project: ${input.project.title}
Idea: ${input.project.ideaDescription}
Target users: ${input.project.targetUsers ?? "Not specified"}
Survey signal: ${JSON.stringify(input.surveySignal)}
Public comment signal: ${JSON.stringify(input.publicCommentSignal)}
Search demand signal: ${JSON.stringify(input.searchDemandSignal ?? null)}
Extracted content signal: ${JSON.stringify(input.extractedContentSignal ?? null)}
GitHub issues signal: ${JSON.stringify(input.githubIssuesSignal ?? null)}
Alternative signals: ${JSON.stringify(input.alternativeSignal ?? null)}

Important:
- Search demand signals are preliminary clues only and should not outweigh survey responses or direct user comments.
- Extracted URL content and GitHub issues are stronger than search snippets, but still weaker than survey responses and payment behavior.
- Alternative/workaround signals can indicate real pain because users already solve the problem another way.
- When GitHub signal includes multiple repos, summarize cross-repo common patterns and per-repo attribution. Do not let the latest repo dominate the conclusion.
- mvp_implications should describe directional product implications — keep narrow; do not prescribe a full greenfield launch.

${nextStepsGuidance}

Return JSON:
{
  "demand_strength": "low|medium|medium_high|high",
  "main_evidence": string[],
  "risks": string[],
  "conflicts": string[],
  "recommended_next_steps": string[],
  "mvp_implications": string[],
  "summary": string
}`;
}

export function discoveryKeywordGenerationUserPrompt(project: {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
}) {
  return `Generate search keywords for market signal discovery.

Product: ${project.title}
Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Problem: ${project.problemStatement ?? "Not specified"}
Current alternatives: ${project.currentAlternatives ?? "Not specified"}

Return JSON with exactly these fields:
{
  "problem_keywords": string[],
  "tool_keywords": string[],
  "alternative_keywords": string[],
  "competitor_keywords": string[],
  "community_keywords": string[],
  "english_keywords": string[]
}

Include both Chinese and English where useful. Prefer specific problem/tool/alternative phrasing over generic terms.`;
}

export function discoverySourceRankingUserPrompt(
  project: { title: string; ideaDescription: string; targetUsers?: string | null },
  sources: { title: string; url: string; snippet?: string | null; platform?: string | null }[]
) {
  return `Rank these search results for relevance to the product idea.

Product: ${project.title}
Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Sources: ${JSON.stringify(sources.slice(0, 40))}

Return JSON:
{
  "ranked_sources": [
    {
      "url": string,
      "relevance_score": number,
      "source_type": "competitor|discussion|article|issue|review_page|landing_page|search_result|unknown",
      "reason": string
    }
  ]
}

Use relevance_score between 0 and 1. Snippets are weak clues only.`;
}

export function discoverySearchDemandUserPrompt(input: {
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    currentAlternatives?: string | null;
  };
  keywords: unknown;
  sources: unknown;
}) {
  return `Analyze search demand signals from keywords and search result snippets.

Product: ${input.project.title}
Idea: ${input.project.ideaDescription}
Target users: ${input.project.targetUsers ?? "Not specified"}
Known alternatives: ${input.project.currentAlternatives ?? "Not specified"}
Keywords: ${JSON.stringify(input.keywords)}
Search results: ${JSON.stringify(input.sources)}

Important:
- Search snippets are preliminary clues, NOT strong demand proof.
- Do not infer payment intent from search activity alone.
- Flag broad/learning keywords as low strength.

Return JSON:
{
  "search_demand_signals": [
    {
      "keyword": string,
      "intent": "learning|buying|tool|comparison|problem|alternative|workflow|migration",
      "strength": "low|medium|medium_high|high",
      "source": string,
      "evidence": string
    }
  ],
  "content_opportunities": string[],
  "seo_opportunities": string[],
  "summary": string
}`;
}

export function alternativeSignalExtractionUserPrompt(input: {
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    currentAlternatives?: string | null;
  };
  extractedContents: unknown;
  publicComments: unknown;
  searchDemandSignals: unknown;
}) {
  return `Extract alternative solutions and existing workarounds relevant to this product idea.

Product: ${input.project.title}
Idea: ${input.project.ideaDescription}
Target users: ${input.project.targetUsers ?? "Not specified"}
Known alternatives: ${input.project.currentAlternatives ?? "Not specified"}
Extracted page content: ${JSON.stringify(input.extractedContents)}
Public comments / GitHub issues: ${JSON.stringify(input.publicComments)}
Search demand signals: ${JSON.stringify(input.searchDemandSignals)}

Rules:
- Marketing pages are not user pain evidence.
- Single GitHub issues are not universal demand.
- Prefer repeated workaround patterns and explicit tool/process mentions.

Return JSON:
{
  "alternative_signals": [
    {
      "description": string,
      "tool_or_method": string,
      "pain_level": "low|medium|high",
      "evidence": string,
      "source": string
    }
  ],
  "summary": string,
  "risks": string[],
  "next_steps": string[]
}`;
}

export const multiSignalSummaryUserPrompt = evidenceBoardSummaryPrompt;
