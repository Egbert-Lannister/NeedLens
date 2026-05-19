export const PROMPT_VERSION = "mvp-v0.1";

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
  mvpFeatures: unknown
) {
  return `Generate a PRD in Markdown for:

Product: ${project.title}
Idea: ${project.ideaDescription}
Analysis: ${JSON.stringify(analysis)}
MVP priorities: ${JSON.stringify(mvpFeatures)}

Include: background, target users, core problem, MVP goals, user stories, scope, pages, flows, data model suggestions, non-functional requirements, out of scope, acceptance criteria, future iterations.`;
}

export function codingPromptUserPrompt(prd: string, techStack = "Next.js, TypeScript, Tailwind CSS, Prisma, SQLite") {
  return `Convert this PRD into a Cursor/Claude Code development prompt (Markdown).

PRD:
${prd}

Preferred stack: ${techStack}

Include: project goal, tech stack, page list, tables, APIs, core flows, UI style, build order, do-not-build list, acceptance criteria, phased prompts.`;
}
