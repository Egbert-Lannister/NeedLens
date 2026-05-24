export const PROMPT_VERSION = "mvp-v0.2-lite";

export const HYPOTHESES_SYSTEM = `You are a product consultant specializing in early-stage validation, user research, and MVP design.
Your job is not to encourage blind development, but to identify the riskiest assumptions in a product idea.
Focus on real pain points, target user fit, existing alternatives, usage frequency, willingness to pay, and MVP scope.
Output must be structured JSON only.`;

export const SURVEY_SYSTEM = `You are a professional user researcher and product manager designing a demand-validation survey for an early product idea.
The goal is not flattery but to validate whether demand is real, frequent, painful, has alternatives, and has willingness to pay.
Avoid leading questions; prefer past behavior and real experiences. Output JSON only.`;

export const ANALYSIS_SYSTEM = `You are a strict, rational early-stage product validation consultant.
You do not assume an idea is worth building. Judge demand strength, sample quality, willingness to pay, and MVP direction from survey data.
Highlight uncertainty and risks; avoid excessive optimism. Output JSON only.`;

export const PRD_SYSTEM = `You are a senior product manager. Generate a PRD suitable for developers and AI coding tools based on research findings. Output Markdown.`;

export const CODING_PROMPT_SYSTEM = `You are a technical PM skilled with Cursor, Claude Code, and AI coding agents.
Convert the PRD into an executable development prompt for AI coding tools. Output Markdown.`;

export const PUBLIC_COMMENT_ANALYSIS_SYSTEM = `You are a strict product validation analyst.
Analyze public comments, competitor reviews, and community discussions as demand evidence.
Do not scrape or assume external facts. Use only the provided comments.
Separate real pain signals from noise, feature wishlists, and vague opinions.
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
  return `Break down 5 to 8 key validation hypotheses for this product idea.

Product name: ${project.title}
Idea: ${project.ideaDescription}
Target users: ${project.targetUsers ?? "Not specified"}
Problem: ${project.problemStatement ?? "Not specified"}
Current alternatives: ${project.currentAlternatives ?? "Not specified"}
Expected pricing: ${project.expectedPricing ?? "Not specified"}
Key questions to validate: ${project.keyQuestions ?? "Not specified"}

Return JSON array. Each item: hypothesis, why_it_matters, validation_method, risk_level (high|medium|low), related_questions (array of strings).`;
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
  signalContext?: unknown
) {
  return `Generate a PRD in Markdown for:

Product: ${project.title}
Idea: ${project.ideaDescription}
Analysis: ${JSON.stringify(analysis)}
MVP priorities: ${JSON.stringify(mvpFeatures)}
Additional demand signals: ${signalContext ? JSON.stringify(signalContext) : "None"}

Requirements:
- Decide MVP scope using both survey feedback and public pain signals when available.
- Do not put low_priority_noise into the MVP scope.
- If survey feedback and public comments conflict, call out the risk explicitly.
- Explain why key MVP features are included and why deferred features are excluded.

Include: background, target users, core problem, evidence summary, MVP goals, user stories, scope, pages, flows, data model suggestions, non-functional requirements, out of scope, acceptance criteria, future iterations.`;
}

export function codingPromptUserPrompt(
  prd: string,
  techStack = "Next.js, TypeScript, Tailwind CSS, Prisma, SQLite",
  signalContext?: unknown
) {
  return `Convert this PRD into a Cursor/Claude Code development prompt (Markdown).

PRD:
${prd}

Demand validation context:
${signalContext ? JSON.stringify(signalContext) : "None"}

Preferred stack: ${techStack}

Requirements:
- Make it clear why the selected MVP features should be built.
- Include a do-not-build section based on low-priority noise and weak evidence.
- If survey and public comments conflict, preserve that as a product risk.
- Keep the implementation prompt phased and executable.

Include: project goal, evidence-informed MVP rationale, tech stack, page list, tables, APIs, core flows, UI style, build order, do-not-build list, acceptance criteria, phased prompts.`;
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
  project: { title: string; ideaDescription: string; targetUsers?: string | null };
  surveySignal: unknown;
  publicCommentSignal: unknown;
}) {
  return `Summarize the demand evidence board for this product.

Project: ${input.project.title}
Idea: ${input.project.ideaDescription}
Target users: ${input.project.targetUsers ?? "Not specified"}
Survey signal: ${JSON.stringify(input.surveySignal)}
Public comment signal: ${JSON.stringify(input.publicCommentSignal)}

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

export const multiSignalSummaryUserPrompt = evidenceBoardSummaryPrompt;
