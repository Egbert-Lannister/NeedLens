/** Synthetic offline material only: never a real review or accepted input archive. */
import { fixedGroups } from "./semantic-fidelity-probe-v07.mjs";
import { unitProjection } from "./versioned-review-audit-v07.mjs";
export function corpusFixture(){
  const plan={objective:"Check a stated idea",targetUsers:"People doing a task",markets:[{language:"en",priority:1}],hypotheses:["h1","h2"].map(id=>({id,question:"What is known?",importance:"core",requiresDirectFeedback:false})),sourceIds:["v2ex"],tasks:[],assumptions:["Unverified premise"]};
  const evidence=Array.from({length:17},(_,i)=>({id:`e${i}`,sourceId:"v2ex",externalId:`original-${i}`,url:`https://example.invalid/${i}`,title:`Title ${i}`,author:`account-${i}`,text:`Opening ${i}. Exact original ${i}. Ending ${i}.`,kind:"discussion",language:"en",publishedAt:"2020-01-01",retrievedAt:"2026-01-01",method:"fixture",completeness:"full",hypothesisIds:["h1","h2"],contentHash:`content-${i}`,independentKey:`upstream-${i}`,metadata:{languageVerified:true,marketVerified:false}}));
  const claims=Array.from({length:23},(_,i)=>{const e=evidence[i<17?i:i-17];return {id:`fixture-${i}`,hypothesisId:i>=20?"h2":"h1",language:"en",semanticKey:`key-${i}`,statement:"Fallible compound interpretation",stance:"support",limitations:["Fallible limitation"],relation:"new",citations:[{evidenceId:e.id,quote:`Exact original ${e.id.slice(1)}.`}],evidenceIds:[e.id],independentKeys:[e.independentKey]};});
  const input={plan,evidence,claims,corrections:[{hypothesisId:"h1",evidenceId:"e0",kind:"interpretation",reason:"Synthetic correction, not a fact"}]};
  const units=claims.map((claim,i)=>({auditId:`a${i+1}`,archivedProjection:JSON.parse(JSON.stringify(unitProjection(input,{claim,record:evidence.find(e=>e.id===claim.citations[0].evidenceId),citationIndex:0})))}));
  return {input,units,groups:fixedGroups(input),scope:"Synthetic engineering fixture; not quality acceptance"};
}
