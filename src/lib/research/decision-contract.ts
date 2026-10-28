import { z } from "zod";

/** Browser-safe contracts. Frames are proposals until their containing plan is approved. */
export const DECISION_FRAME_PROTOCOL = "decision-frame-v1" as const;
export const DECISION_BRIEF_PROTOCOL = "decision-brief-v1" as const;
export const DECISION_ACTIONS = ["public_research", "user_validation", "prototype", "build", "hold"] as const;
export const EVIDENCE_METHODS = ["public_sources", "project_records", "observation", "interview", "trial"] as const;
const text = z.string().trim().min(1).max(2400);
const identifier = z.string().trim().min(1).max(160);
const references = z.array(identifier).max(64).refine(ids => new Set(ids).size === ids.length, "References must be unique");

export const decisionFrameSchema = z.object({
  protocol: z.literal(DECISION_FRAME_PROTOCOL),
  question: text,
  stage: z.enum(["explore", "validate", "prototype", "build"]),
  scope: text,
  investmentLimit: text,
  options: z.array(z.object({ id: identifier, label: text, action: z.enum(DECISION_ACTIONS) }).strict()).min(2).max(6),
}).strict().superRefine((frame, context) => {
  if (new Set(frame.options.map(option => option.id)).size !== frame.options.length)
    context.addIssue({ code: "custom", path: ["options"], message: "Decision option IDs must be unique" });
});
export type DecisionFrame = z.infer<typeof decisionFrameSchema>;

/** New prose is interpretation/proposal; exact source statements remain in the bound evaluation. */
export const decisionBriefContentSchema = z.object({
  recommendation: z.object({ optionId: identifier, headline: text, rationale: text, statementIds: references }).strict(),
  findings: z.array(z.object({ title: text, statementIds: references.refine(ids => ids.length > 0, "A finding needs reviewed statements"), implication: text }).strict()).max(8),
  alternatives: z.array(z.object({ explanation: text, statementIds: references, implication: text }).strict()).max(8),
  unknowns: z.array(z.object({ id: identifier, question: text, decisionImpact: text, method: z.enum(EVIDENCE_METHODS), statementIds: references }).strict()).max(10),
  nextStep: z.object({
    title: text, method: z.enum(EVIDENCE_METHODS), unknownIds: references,
    materials: z.array(text).min(1).max(8), steps: z.array(text).min(1).max(8), observations: z.array(text).min(1).max(8),
    changeConditions: z.array(z.object({ condition: text, optionId: identifier }).strict()).min(1).max(6),
  }).strict(),
  limitations: z.array(text).max(10),
}).strict().superRefine((content, context) => {
  const unknownIds = new Set(content.unknowns.map(item => item.id));
  if (unknownIds.size !== content.unknowns.length) context.addIssue({ code: "custom", path: ["unknowns"], message: "Unknown IDs must be unique" });
  if (content.nextStep.unknownIds.some(id => !unknownIds.has(id))) context.addIssue({ code: "custom", path: ["nextStep", "unknownIds"], message: "Use only registered unknown IDs" });
});
export type DecisionBriefContent = z.infer<typeof decisionBriefContentSchema>;

export const decisionBriefCheckSchema = z.object({
  id: identifier, verdict: z.enum(["bounded", "unsupported", "uncertain"]),
  // Optional for already saved v1 reviews; new reviews explain their verdict.
  reason: z.string().trim().min(1).max(600).optional(),
}).strict();
export const decisionBriefSchema = z.object({
  protocol: z.literal(DECISION_BRIEF_PROTOCOL), inputHash: identifier, evaluationHash: identifier, frame: decisionFrameSchema,
  content: decisionBriefContentSchema, basisStatementIds: references, counterEvidenceStatementIds: references,
  sourceLimitations: z.array(z.string()).max(2000),
  review: z.object({
    status: z.literal("pass"), reviewer: z.literal("model"), humanReview: z.literal(false),
    model: identifier, inputHash: identifier, contentHash: identifier, checks: z.array(decisionBriefCheckSchema).min(1).max(300),
  }).strict(),
  generatedAt: z.string().datetime(),
}).strict();
export type DecisionBrief = z.infer<typeof decisionBriefSchema>;
