import { createHash } from "node:crypto";
import { z } from "zod";
import { advanceFactInformation, type FactInformationLedger, type FactInformationUnit } from "./claims";
import { GAP_KINDS } from "./types";

export const INFORMATION_PROGRESS_PROTOCOL="source-content-progress-v2";
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export type InformationProgress={
  protocol:typeof INFORMATION_PROGRESS_PROTOCOL; facts:FactInformationLedger; milestoneKeys:string[];observedNoProgressRounds:number;
  legacy?:{informationKeys:string[];lastEvidenceCount:number;noProgressRounds:number;revision:number;round:number;legacyStateSha256:string;basisSha256:string;reason:"unrecoverable_legacy_key_identity";migratedMilestoneKeys:string[];milestoneMigrationRule:"exact_shape_approved_scope_v1"};
};
export type InformationGainAudit={
  protocol:typeof INFORMATION_PROGRESS_PROTOCOL;measurement:"measured"|"compatibility_baseline";
  newInformationCount:number|null;creditedDelta:number;totalCreditedKeys:number;basisSha256:string;observedNoProgressRounds:number;
  legacyKeyCount?:number;legacyStateSha256?:string;legacyMilestoneExclusionCount?:number;legacyMilestoneExclusionSha256?:string;limitation?:string;
};
type ProgressState={revision:number;round:number;informationKeys?:string[];informationProgress?:InformationProgress;lastEvidenceCount:number;noProgressRounds:number};
export function createInformationProgress():InformationProgress{return {protocol:INFORMATION_PROGRESS_PROTOCOL,facts:{credits:[],seenContentFactKeys:[]},milestoneKeys:[],observedNoProgressRounds:0};}
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const ledgerSchema=z.object({
  protocol:z.literal(INFORMATION_PROGRESS_PROTOCOL),
  facts:z.object({credits:z.array(z.object({key:digest,upstreamFactKey:digest,contentFactKey:digest}).strict()),seenContentFactKeys:z.array(digest)}).strict(),
  milestoneKeys:z.array(z.string()),
  observedNoProgressRounds:z.number().int().nonnegative(),
  legacy:z.object({informationKeys:z.array(z.string()),lastEvidenceCount:z.number().int().nonnegative(),noProgressRounds:z.number().int().nonnegative(),revision:z.number().int().positive(),round:z.number().int().positive(),legacyStateSha256:digest,basisSha256:digest,reason:z.literal("unrecoverable_legacy_key_identity"),migratedMilestoneKeys:z.array(z.string()),milestoneMigrationRule:z.literal("exact_shape_approved_scope_v1")}).strict().optional(),
}).strict();
function checkedProgress(value:InformationProgress):InformationProgress{
  const parsed=ledgerSchema.safeParse(value);
  if(!parsed.success)throw Error("Invalid server information-progress ledger; automatic reset is forbidden");
  const p=parsed.data,seen=new Set(p.facts.seenContentFactKeys),upstreams=new Set<string>(),witnesses=new Set<string>();
  if(seen.size!==p.facts.seenContentFactKeys.length||new Set(p.milestoneKeys).size!==p.milestoneKeys.length)throw Error("Duplicate server information-progress identity");
  for(const c of p.facts.credits){
    if(upstreams.has(c.upstreamFactKey)||witnesses.has(c.contentFactKey)||c.key!==hash(["fact-credit-v2",c.upstreamFactKey])||!seen.has(c.contentFactKey))throw Error("Inconsistent server information-progress credit");
    upstreams.add(c.upstreamFactKey);witnesses.add(c.contentFactKey);
  }
  if(p.legacy&&p.legacy.legacyStateSha256!==hash({informationKeys:p.legacy.informationKeys,lastEvidenceCount:p.legacy.lastEvidenceCount,noProgressRounds:p.legacy.noProgressRounds}))throw Error("Legacy information-progress archive changed");
  if(p.legacy&&(new Set(p.legacy.migratedMilestoneKeys).size!==p.legacy.migratedMilestoneKeys.length||p.legacy.migratedMilestoneKeys.some(k=>!p.legacy!.informationKeys.includes(k))))throw Error("Invalid legacy milestone exclusion archive");
  return p;
}
export type InformationScope={hypothesisId:string;language:"en"|"zh";region?:string};
const normalizedRegion=(region?:string)=>(region||"").normalize("NFKC").trim().toLowerCase();
/** Only exact producer shapes in the CURRENT approved scope can be seen-only
 * exclusions. This does not migrate an old verdict as a current fact/judgment. */
export function legacyMilestoneExclusions(keys:string[],scopes:InformationScope[]):string[]{
  return [...new Set(keys)].filter(key=>{
    let value:unknown;try{value=JSON.parse(key);}catch{return false;}
    if(!Array.isArray(value)||JSON.stringify(value)!==key||!value.every(x=>typeof x==="string"))return false;
    const [protocol,hypothesisId,language,region,kind,status]=value;
    if(!scopes.some(s=>s.hypothesisId===hypothesisId&&s.language===language&&normalizedRegion(s.region)===region))return false;
    return protocol==="evaluation-state-v1"&&value.length===5&&["supported","refuted","conflicted"].includes(kind)
      ||protocol==="evaluation-gap-v1"&&value.length===6&&(GAP_KINDS as readonly string[]).includes(kind)&&status==="answered";
  });
}

/** Server-only progress. The legacy hash set cannot be inverted into fact scope:
 * older evaluation audits lack semanticKey/relation. Seed an explicit current
 * baseline, archive the unchanged old keys, and make NO claim about that round's
 * new information. Zero creditedDelta means no credited measurement, not proof
 * of no information. Do not reset OR increment the stopping counter on migration.
 */
export function advanceInformationProgress(state:ProgressState,units:FactInformationUnit[],milestones:string[],hasPriorEvaluation=false,approvedScopes:InformationScope[]=[]){
  const basisSha256=hash({revision:state.revision,round:state.round,units,milestones,approvedScopes});
  const legacy=!state.informationProgress&&Boolean(hasPriorEvaluation||state.informationKeys?.length||state.lastEvidenceCount||state.noProgressRounds);
  const previous=state.informationProgress?checkedProgress(state.informationProgress):createInformationProgress();
  const fact=advanceFactInformation(previous.facts,units);
  const legacyExclusions=legacy?legacyMilestoneExclusions(state.informationKeys||[],approvedScopes):legacyMilestoneExclusions(previous.legacy?.migratedMilestoneKeys||[],approvedScopes);
  const knownMilestones=new Set([...previous.milestoneKeys,...legacyExclusions]);
  const newMilestones=[...new Set(milestones)].filter(k=>!knownMilestones.has(k));
  const informationProgress:InformationProgress={...previous,facts:fact.ledger,milestoneKeys:[...new Set([...previous.milestoneKeys,...milestones])]};
  if(legacy){
    const prior={informationKeys:[...(state.informationKeys||[])],lastEvidenceCount:state.lastEvidenceCount,noProgressRounds:state.noProgressRounds};
    informationProgress.legacy={...prior,revision:state.revision,round:state.round,legacyStateSha256:hash(prior),basisSha256,reason:"unrecoverable_legacy_key_identity",migratedMilestoneKeys:legacyExclusions,milestoneMigrationRule:"exact_shape_approved_scope_v1"};
  }
  const informationKeys=[...informationProgress.facts.credits.map(c=>c.key),...informationProgress.milestoneKeys];
  const creditedDelta=legacy?0:fact.newKeys.length+newMilestones.length;
  informationProgress.observedNoProgressRounds=legacy?0:creditedDelta?0:previous.observedNoProgressRounds+1;
  const audit:InformationGainAudit={protocol:INFORMATION_PROGRESS_PROTOCOL,measurement:legacy?"compatibility_baseline":"measured",newInformationCount:legacy?null:creditedDelta,creditedDelta,totalCreditedKeys:informationKeys.length,basisSha256,observedNoProgressRounds:informationProgress.observedNoProgressRounds,
    limitation:"Credits are server accounting, not independent semantic verification. Within each hypothesis/market/fact/role, shared normalized original text makes a new batch's independence unconfirmed and receives one conservative credit per overlap group; it does not prove a common original author/source. Existing credits are never retroactively renamed or merged.",
    ...(informationProgress.legacy?{legacyKeyCount:informationProgress.legacy.informationKeys.length,legacyStateSha256:informationProgress.legacy.legacyStateSha256,legacyMilestoneExclusionCount:legacyExclusions.length,legacyMilestoneExclusionSha256:hash(legacyExclusions)}:{})};
  if(informationProgress.legacy)audit.limitation+=" Legacy fact hashes remain archived and cannot be inverted into verified fact identities. Only exact-shape, current-approved-scope v1 milestones are seen-only exclusions, never promoted to current findings. Old evaluation counts are not comparable with this protocol or retroactively rewritten.";
  if(legacy)audit.limitation+=" This round established a compatibility baseline: information delta is UNKNOWN. ResearchEvaluation.newEvidenceCount=0 is only a database compatibility placeholder (no credited measurement), NOT an observed zero. The legacy no-progress counter is audit-only; the v2 observed counter starts at 0 without claiming new information. Two subsequent measured zero-gain rounds are required for that stopping condition.";
  return {informationProgress,informationKeys,lastEvidenceCount:informationKeys.length,noProgressRounds:legacy?state.noProgressRounds:informationProgress.observedNoProgressRounds,audit,creditedDelta};
}

/** Before explicit new-plan revision reset, preserve the previous accounting. */
export function informationProgressResetAudit(state:ProgressState){
  return {sourceRevision:state.revision,informationKeys:[...(state.informationKeys||[])],informationProgress:state.informationProgress?checkedProgress(state.informationProgress):null,lastEvidenceCount:state.lastEvidenceCount,noProgressRounds:state.noProgressRounds};
}
