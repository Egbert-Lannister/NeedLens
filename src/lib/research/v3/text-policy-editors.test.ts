import { describe, expect, it, vi } from "vitest";
vi.mock("../model",()=>({researchJson:vi.fn()}));
vi.mock("@/lib/db",()=>({prisma:{}}));
import { planSchemaFor, taskSchemaFor } from "../planner";
import { experimentSchema, experimentSchemaFor, type ExperimentCard } from "./experiment-schema";
import { validateExperiment } from "./experiments";
import { RESEARCH_TEXT_POLICY, withResearchTextPolicy } from "../text-contract";
import { memoryRelevanceSchemaFor } from "../memory/query";
const plan={objective:"A question",targetUsers:"People",markets:[{language:"en" as const,priority:1}],hypotheses:[{id:"h",question:"Does it help?",importance:"core" as const,requiresDirectFeedback:true}],sourceIds:["web"],tasks:[],assumptions:[]};
const card:ExperimentCard={template:"interview",title:"Unvalidated",hypothesisIds:["h"],audience:"People",recruitment:"Consenting participants",steps:["Observe"],questions:[],metrics:[{name:"Metric",definition:"Observe action",decisionRule:"Suggested only",proposed:true}],risks:[],materials:[],features:[{name:"Experiment",hypothesisId:"h",kind:"experiment",measurement:"Not payment"}],limitations:[]};
describe("explicit author-text editor and plan contracts",()=>{
  it("bounds explicit memory assessment prose while old unmarked schemas remain unchanged",()=>{
    const value={results:[{versionId:"registered-version",relevant:true,rationale:"Qualified source match. ".repeat(50),marketMatches:true,targetMatches:true,staleRisk:true,limitations:["Still requires fresh verification. ".repeat(20)]}]};
    expect(memoryRelevanceSchemaFor(RESEARCH_TEXT_POLICY).parse(value)).toEqual(value);
    value.results[0].limitations=["x".repeat(1025)];
    expect(memoryRelevanceSchemaFor(RESEARCH_TEXT_POLICY).safeParse(value).success).toBe(false);
    expect(withResearchTextPolicy(RESEARCH_TEXT_POLICY,()=>memoryRelevanceSchemaFor().parse(value))).toEqual(value);
  });
  it("bounds new plans/tasks without editing them or silently migrating old plans",()=>{
    const extended={...plan,assumptions:["a".repeat(4096)]};expect(planSchemaFor(RESEARCH_TEXT_POLICY).parse(extended)).toEqual(extended);
    extended.assumptions[0]+="x";expect(planSchemaFor(RESEARCH_TEXT_POLICY).safeParse(extended).success).toBe(false);
    expect(withResearchTextPolicy(RESEARCH_TEXT_POLICY,()=>planSchemaFor().safeParse(extended).success)).toBe(true);
    expect(taskSchemaFor(RESEARCH_TEXT_POLICY).safeParse({id:"t",kind:"discover",sourceId:"web",query:"Topic",language:"en",hypothesisIds:["h"],rationale:"r".repeat(4097)}).success).toBe(false);
  });
  it("roundtrips the complete experimental limitation and checks run policy on save",()=>{
    const value={...card,textPolicy:RESEARCH_TEXT_POLICY,limitations:["Still unvalidated. ".repeat(80)]};
    const parsed=experimentSchema.parse(JSON.parse(JSON.stringify(value)));expect(parsed).toEqual(value);
    expect(validateExperiment(parsed,plan,RESEARCH_TEXT_POLICY)).toEqual(value);
    expect(()=>withResearchTextPolicy(RESEARCH_TEXT_POLICY,()=>validateExperiment(parsed,plan))).toThrow("POLICY_MISMATCH");
    expect(experimentSchema.safeParse({...value,textPolicy:"unknown"}).success).toBe(false);
    expect(experimentSchemaFor(RESEARCH_TEXT_POLICY).safeParse({...card,limitations:["x".repeat(2049)]}).success).toBe(false);
    expect(experimentSchema.parse({...card,limitations:["x".repeat(2049)]}).textPolicy).toBeUndefined();
  });
});
