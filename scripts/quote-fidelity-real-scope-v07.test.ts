/** Real saved wrong phase-one outputs, READ ONLY. This proves payload isolation
 * and old-cache withholding, NOT that the new model checker has passed. */
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EvidenceRecord,ResearchPlan } from "../src/lib/research/types";
import type { ResearchClaim } from "../src/lib/research/v3/types";
const model=vi.hoisted(()=>({json:vi.fn(()=>{throw Error("No model call permitted in read-only scope replay");})}));
vi.mock("../src/lib/research/model",()=>({researchJson:model.json}));
import { quoteFidelityPayload } from "../src/lib/research/v3/quote-fidelity";
import { semanticReviewUnits } from "../src/lib/research/v3/semantic-review";
import { hasCurrentQuoteFidelity } from "../src/lib/research/v3/quote-fidelity-policy";
import { readEvidence } from "../src/lib/research/evidence";
const root=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5");
const cases=[
  {name:"Kepori",arm:"consumer",execution:"2026-10-04T13-50-35-348Z-35a96194",call:"000002",unit:"u2",borrowed:"Search by keyword",wrong:"keyword search"},
  {name:"MarkMark",arm:"consumer",execution:"2026-10-04T13-50-35-348Z-35a96194",call:"000001",unit:"u0",borrowed:"offline web archives",wrong:"offline web archives"},
  {name:"Nest Egg Lite",arm:"sparse",execution:"2026-10-04T13-50-41-600Z-9aed5614",call:"000001",unit:"u2",borrowed:"CATEGORIES AND LOCATIONS",wrong:"categories and sub-categories"},
  {name:"Partender",arm:"sparse",execution:"2026-10-04T13-50-41-600Z-9aed5614",call:"000003",unit:"u2",borrowed:"Monitor actual depletions",wrong:"monitoring actual depletions"},
  {name:"Bruno #8593",arm:"specific",execution:"2026-10-04T14-51-52-271Z-e85b54a3",call:"000021",unit:"u0",borrowed:"",wrong:""},
];
type OldUnit={unitRef:string;quote:string;originalUnverifiedStatement:string;sourceContext:{url:string}};
beforeEach(()=>{model.json.mockClear();vi.stubGlobal("fetch",()=>{throw Error("No network permitted");});});
afterEach(()=>vi.unstubAllGlobals());
describe("five actual cross-quote failures: new production input isolation, no semantic acceptance claim",()=>{
  for(const c of cases)it(`${c.name}: preserves actual failed interpretation without treating its old cache as approved`,()=>{
    const calls=resolve(root,`${c.arm}-engine3`,c.execution,"calls");
    const request=JSON.parse(readFileSync(resolve(calls,`${c.call}.request.json`),"utf8")),prior=JSON.parse(request.messages[1].content);
    const response=JSON.parse(readFileSync(resolve(calls,`${c.call}.response.raw.json`),"utf8")),output=JSON.parse(response.choices[0].message.content);
    const original=(prior.units as OldUnit[]).find(u=>u.unitRef===c.unit)!;
    const db=new DatabaseSync(resolve(root,`${c.arm}-engine3/research.db`),{readOnly:true});
    try{
      const plan=JSON.parse(db.prepare("SELECT data FROM ResearchPlan ORDER BY version DESC LIMIT 1").get()!.data as string) as ResearchPlan;
      const evidence:EvidenceRecord[]=readEvidence(db.prepare("SELECT id,data,hypothesisIds,contentHash,independentKey FROM ResearchEvidence").all() as Parameters<typeof readEvidence>[0]);
      const claims=db.prepare("SELECT id,data FROM ResearchClaimV3 ORDER BY createdAt ASC").all().map(r=>({...JSON.parse(r.data as string),id:r.id})) as ResearchClaim[];
      const input={plan,evidence,claims},before=JSON.stringify(claims);
      const matching=semanticReviewUnits(input).filter(u=>u.claim.hypothesisId===prior.hypothesis.id&&u.claim.statement===original.originalUnverifiedStatement&&u.claim.citations[u.citationIndex].quote===original.quote&&u.record.url===original.sourceContext.url);
      expect(matching).toHaveLength(1);const unit=matching[0];expect(unit.review).toBeDefined();expect(hasCurrentQuoteFidelity(unit)).toBe(false);
      const saved=output.reviews.find((r:{unitRef:string})=>r.unitRef===c.unit);
      expect(unit.review).toMatchObject({groundedStatement:saved.groundedStatement,reason:saved.reason,limitations:saved.limitations});
      const payload=quoteFidelityPayload(input,matching);
      expect(payload.exactQuote).toBe(original.quote);expect(payload.units).toHaveLength(1);
      expect(payload.units[0].originalCandidate.statement).toBe(original.originalUnverifiedStatement);
      expect(payload.units[0].fields.find(f=>f.fieldRef==="statement")!.text).toBe(saved.groundedStatement);
      expect(Object.keys(payload.sourceIdentity).sort()).toEqual(["kind","sourceId","url"]);
      expect(payload).not.toHaveProperty("before");expect(payload).not.toHaveProperty("after");expect(payload).not.toHaveProperty("originalOpening");
      if(c.borrowed){expect(payload.exactQuote).not.toContain(c.borrowed);expect(saved.groundedStatement).toContain(c.wrong);expect(unit.record.text).toContain(c.borrowed);}
      if(c.name==="Bruno #8593"){
        expect(unit.citationIndex).toBe(0);expect(unit.claim.citations).toHaveLength(2);
        const validSibling=semanticReviewUnits(input).find(u=>u.claimIndex===unit.claimIndex&&u.citationIndex===1)!;
        expect(validSibling.review).toBeDefined();expect(quoteFidelityPayload(input,[validSibling]).exactQuote).toBe(unit.claim.citations[1].quote);
        expect(()=>quoteFidelityPayload(input,[unit,validSibling])).toThrow("cannot mix");
      }
      expect(JSON.stringify(claims)).toBe(before);expect(model.json).not.toHaveBeenCalled();
    }finally{db.close();}
  });
});
