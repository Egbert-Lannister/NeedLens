/** Deterministic synthetic export checks; no provider, participants or external services. */
import { expect, it, vi } from "vitest";
vi.mock("../model", () => ({ researchJson: vi.fn(() => { throw Error("Exports must not call a model"); }) }));
import { experimentMarkdown, experimentSchema, type ExperimentCard } from "./experiments";
import { researchJson } from "../model";

const card: ExperimentCard = { template: "prototype", title: "Synthetic follow-through test", hypothesisIds: ["h1"], audience: "Consenting synthetic fixture users", recruitment: "User recruits participants; application does not contact anyone", steps: ["Record task completion"], questions: ["What got in the way?"], metrics: [{ name: "completion", definition: "Recorded attempts", decisionRule: "Suggested only: inspect 5 attempts", proposed: true }], risks: ["Consent required"], materials: ["中文访谈提纲", "Clickable prototype (local only)", "Observation sheet with no personal data"], features: [{ name: "Prototype note", hypothesisId: "h1", kind: "experiment", measurement: "Task completion" }], limitations: ["Not independently verified; no proof of payment"] };

it("exports every required material along with unvalidated status and proposed decision rules", () => {
  const original = structuredClone(card), markdown = experimentMarkdown(experimentSchema.parse(card));
  expect(markdown).toContain("## Materials / 所需材料\n");
  for (const material of card.materials) expect(markdown).toContain(`- ${material}`);
  expect(markdown).toContain("UNVALIDATED EXPERIMENT / 未验证实验");
  expect(markdown).toContain("## Proposed metrics / 待确认指标");
  expect(markdown).toContain(card.metrics[0].decisionRule);
  expect(markdown).toContain("Prototype note (experiment) → h1: Task completion");
  expect(card).toEqual(original); expect(researchJson).not.toHaveBeenCalled();
});

it("does not invent materials when the editable card contains none", () => {
  const markdown = experimentMarkdown({ ...card, materials: [] });
  expect(markdown).toContain("## Materials / 所需材料\n\n\n## Steps");
  for (const material of card.materials) expect(markdown).not.toContain(material);
  expect(researchJson).not.toHaveBeenCalled();
});
