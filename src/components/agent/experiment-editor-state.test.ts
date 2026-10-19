import { describe, expect, it } from "vitest";
import { experimentSchema, type ExperimentCard } from "@/lib/research/v3/experiment-schema";
import { experimentEditorState } from "./experiment-editor-state";

const card: ExperimentCard = {
  template: "prototype", title: "Unvalidated fixture", hypothesisIds: ["h1"], audience: "Target users", recruitment: "Relevant users only",
  steps: ["Observe a real task"], questions: ["What was difficult?"], metrics: [{ name: "Completion", definition: "Task completion", decisionRule: "Proposed threshold", proposed: true }],
  risks: ["Small sample"], materials: ["Prototype"], features: [{ name: "Task screen", hypothesisId: "h1", kind: "experiment", measurement: "Completion observation" }], limitations: ["Not payment validation"],
};
const state = (overrides: Partial<Parameters<typeof experimentEditorState>[0]> = {}) => experimentEditorState({ savedCard: card, savedStatus: "ready", card, raw: JSON.stringify(card, null, 2), thresholdsConfirmed: true, ...overrides });

describe("experiment editor version boundary", () => {
  it("allows exports and results only against an unchanged saved ready version", () => {
    expect(state()).toMatchObject({ dirty: false, canExport: true, canSubmitResults: true });
  });
  it("blocks results and exports after editing a ready card's steps or threshold", () => {
    const changed = { ...card, steps: ["A different experiment"] };
    expect(state({ card: changed, raw: JSON.stringify(changed, null, 2), thresholdsConfirmed: false })).toMatchObject({ dirty: true, canExport: false, canSubmitResults: false });
    const metrics = { ...card, metrics: [{ ...card.metrics[0], decisionRule: "A new rule" }] };
    expect(state({ card: metrics, raw: JSON.stringify(metrics, null, 2) })).toMatchObject({ dirty: true, canExport: false, canSubmitResults: false });
  });
  it("treats unapplied or malformed JSON as dirty instead of silently using old fields", () => {
    expect(state({ raw: "{" })).toMatchObject({ dirty: true, unappliedJson: true, canExport: false, canSubmitResults: false });
    expect(state({ raw: JSON.stringify({ ...card, title: "Pending edit" }, null, 2) })).toMatchObject({ dirty: true, canSubmitResults: false });
  });
  it("requires saving a changed threshold confirmation, not merely toggling the checkbox", () => {
    expect(state({ thresholdsConfirmed: false })).toMatchObject({ dirty: true, canExport: false, canSubmitResults: false });
    expect(state({ savedStatus: "draft", thresholdsConfirmed: true })).toMatchObject({ dirty: true, canSubmitResults: false });
  });
  it("can export a saved unvalidated draft but cannot record results until its version is ready", () => {
    expect(state({ savedStatus: "draft", thresholdsConfirmed: false })).toMatchObject({ dirty: false, canExport: true, canSubmitResults: false });
  });
});

describe("client-safe complete experiment protocol", () => {
  it("accepts all fields without importing server model code", () => {
    expect(experimentSchema.safeParse(card).success).toBe(true);
  });
  it("rejects missing array fields before rendering their map/join operations", () => {
    for (const field of ["steps", "features", "metrics", "questions", "risks", "materials", "limitations"] as const) {
      expect(experimentSchema.safeParse({ ...card, [field]: undefined }).success).toBe(false);
      expect(experimentSchema.safeParse({ ...card, [field]: null }).success).toBe(false);
    }
  });
  it("rejects malformed nested fields and a false claim that proposed thresholds are validated", () => {
    expect(experimentSchema.safeParse({ ...card, metrics: [null] }).success).toBe(false);
    expect(experimentSchema.safeParse({ ...card, metrics: [{ ...card.metrics[0], proposed: false }] }).success).toBe(false);
    expect(experimentSchema.safeParse({ ...card, features: [{ ...card.features[0], kind: "validated_mvp" }] }).success).toBe(false);
    expect(experimentSchema.safeParse({ ...card, features: [{ name: "Incomplete" }] }).success).toBe(false);
    expect(experimentSchema.safeParse({ ...card, steps: [42] }).success).toBe(false);
  });
});
