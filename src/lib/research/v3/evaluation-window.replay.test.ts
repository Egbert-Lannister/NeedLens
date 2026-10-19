/** Optional, read-only regression against one CLOSED local archive.
 * PowerShell: $env:NEED2CODE_WINDOW_REPLAY_SPARSE='1'; node node_modules/vitest/vitest.mjs run src/lib/research/v3/evaluation-window.replay.test.ts --disableConsoleIntercept
 * No API, database write, cache upgrade or evaluation generation. This fixes the
 * historical v2 semantic labels to isolate WINDOW SCHEDULING, not model quality.
 * Default CI does not read archives. This is not full historical prompt replay.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, it } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";

const enabled=process.env.NEED2CODE_WINDOW_REPLAY_SPARSE==="1";
const sha=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
const groupKey=(claim:ResearchClaim)=>JSON.stringify([claim.hypothesisId,claim.language,(claim.region||"").normalize("NFKC").trim().toLowerCase(),claim.citations.map(c=>[c.evidenceId,c.quote]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
type WindowResult={claims:ResearchClaim[];eligibleOriginalUnits:number;selectedOriginalUnits:number;omittedOriginalUnits:number;omittedOpposingOriginalUnits:number;eligibleSchedulingFamilies?:number;selectedSchedulingFamilies?:number};
type WindowModule={window:(claims:ResearchClaim[],limit:number,records?:ReadonlyMap<string,EvidenceRecord>)=>WindowResult;sourceSha256:string};

it.skipIf(!enabled)("replays closed sparse window scheduling without touching historical input or old semantic labels",async()=>{
  const {DatabaseSync}=await import("node:sqlite"),ts=await import("typescript"),require=createRequire(import.meta.url);
  const root=process.cwd(),snapshot=path.join(root,"prisma/backups/verification/bench-v07/provider-versioned-repair-20260929-r1/snapshot");
  const dbPath=path.join(root,"prisma/backups/verification/bench-v07/probe-full-continuation-20261003-r1/sparse-engine3/research.db");
  const mapPath=path.join(root,"prisma/backups/verification/bench-v07/terminal-review-provenance/538a6cbc31e74d19dbd4461c.json");
  const beforeDb=sha(readFileSync(dbPath)),mappingText=readFileSync(mapPath,"utf8");
  expect(beforeDb).toBe("406b3f307c4193034de37d64e36818789fab7a3126ed195c716bda7b53f9a2aa");
  expect(sha(mappingText)).toBe("e0c4c5b20cb426e49a4951791cd10648b22030dcf6c1ef32b063da3024bdcc7b");
  const assertNoJournal=()=>{for(const suffix of ["-wal","-journal"])expect(statSync(dbPath+suffix,{throwIfNoEntry:false})?.size||0).toBe(0);};
  assertNoJournal();
  const expectedFrozenHashes:Record<string,string>={
    "src/lib/research/evidence.ts":"af1ef7503fc7a9ed0c439fb515231f37b062ead738eb78269439c3eb1d3f3241",
    "src/lib/research/v3/types.ts":"7835f3dda6baa603603262baa30c33679e53fdcae822cfe26982b8fc7e2d8154",
    "src/lib/research/v3/semantic-review.ts":"4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325",
  };
  const cache=new Map<string,Record<string,unknown>>(),moduleHashes:Record<string,string>={};let modelCalls=0;
  const compile=(source:string)=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  function load(relative:string):Record<string,unknown>{
    if(cache.has(relative))return cache.get(relative)!;
    if(!["src/lib/research/evidence.ts","src/lib/research/v3/types.ts","src/lib/research/v3/semantic-review.ts"].includes(relative))throw Error("UNREGISTERED_REPLAY_MODULE");
    const loaded={exports:{} as Record<string,unknown>};cache.set(relative,loaded.exports);
    const source=readFileSync(path.join(snapshot,relative),"utf8");moduleHashes[relative]=sha(source);
    expect(moduleHashes[relative]).toBe(expectedFrozenHashes[relative]);
    const dependency=(id:string):unknown=>{
      if(id==="node:crypto"||id==="zod")return require(id);
      if(id==="../model")return {researchJson(){modelCalls++;throw Error("MODEL_DISABLED_IN_WINDOW_REPLAY");}};
      if(id==="./types")return load("src/lib/research/v3/types.ts");
      throw Error("UNREGISTERED_REPLAY_DEPENDENCY");
    };
    new Function("exports","require","module",compile(source))(loaded.exports,dependency,loaded);
    return loaded.exports;
  }
  function windowModule(file:string,expectedSha?:string):WindowModule{
    const source=readFileSync(file,"utf8"),start=source.indexOf("const unique ="),end=source.indexOf("const marketMatches =");
    if(expectedSha)expect(sha(source)).toBe(expectedSha);
    if(start<0||end<start)throw Error("REPLAY_WINDOW_BOUNDARY_CHANGED");
    const loaded={exports:{}};
    new Function("exports","module",compile(source.slice(start,end)+"\nexports.window=balancedClaimWindow;"))(loaded.exports,loaded);
    return {...loaded.exports as Omit<WindowModule,"sourceSha256">,sourceSha256:sha(source)};
  }
  const newWindowPath=path.join(root,"src/lib/research/v3/evaluation.ts");
  const old=windowModule(path.join(snapshot,"src/lib/research/v3/evaluation.ts"),"a65e9e4122cad135b64c90c91bedadefb647b215987b5a49b465c5c202294f14"),next=windowModule(newWindowPath);
  expect(old.sourceSha256).toBe("a65e9e4122cad135b64c90c91bedadefb647b215987b5a49b465c5c202294f14");
  const db=new DatabaseSync(dbPath,{readOnly:true});
  let state:{revision:number;round:number;corrections?:unknown[];dirtyHypothesisIds?:string[];baseEvaluation?:unknown},plan:ResearchPlan,claims:ResearchClaim[],final:ResearchEvaluation;
  let rows:Array<{id:string;data:string;contentHash:string;independentKey:string;hypothesisIds:string}>;
  try{
    db.exec("BEGIN");
    const runs=db.prepare("SELECT id,researchState,status,currentStage,leaseToken,leaseUntil,serverAdvance FROM ValidationRun").all() as Array<{id:string;researchState:string;status:string;currentStage:string;leaseToken:string|null;leaseUntil:number|null;serverAdvance:number}>;
    expect(runs).toHaveLength(1);const run=runs[0];
    expect(run).toMatchObject({status:"completed",currentStage:"complete",leaseToken:null,leaseUntil:null,serverAdvance:0});state=JSON.parse(run.researchState);
    plan=JSON.parse((db.prepare("SELECT data FROM ResearchPlan WHERE runId=? ORDER BY version DESC LIMIT 1").get(run.id) as {data:string}).data);
    // These are the original controller's actual ordering rules. Never add an ID
    // tie-break or evidence ordering and claim a historical selector replay.
    rows=db.prepare("SELECT id,data,contentHash,independentKey,hypothesisIds FROM ResearchEvidence WHERE runId=? AND revision=?").all(run.id,state.revision) as typeof rows;
    claims=(db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt ASC").all(run.id,state.revision) as Array<{id:string;data:string}>).map(row=>({...JSON.parse(row.data),id:row.id}));
    final=JSON.parse((db.prepare("SELECT data FROM ResearchEvaluation WHERE runId=? AND revision=? ORDER BY round DESC LIMIT 1").get(run.id,state.revision) as {data:string}).data);
    db.exec("ROLLBACK");
  }finally{db.close();}
  expect(state.revision).toBe(1);expect(state.round).toBe(2);expect(state.dirtyHypothesisIds?.length||0).toBe(0);expect(state.baseEvaluation).toBeFalsy();
  const {readEvidence}=load("src/lib/research/evidence.ts") as unknown as typeof import("../evidence");
  const {isExcluded}=load("src/lib/research/v3/types.ts") as unknown as typeof import("./types");
  const semantic=load("src/lib/research/v3/semantic-review.ts") as unknown as typeof import("./semantic-review");
  expect(semantic.SEMANTIC_POLICY_REVISION).toBe("2026-09-29-source-bound-v2");
  expect(moduleHashes).toEqual(expectedFrozenHashes);
  const evidence=readEvidence(rows).filter(e=>!isExcluded(e)),units=semantic.semanticReviewUnits({plan,evidence,claims,corrections:state.corrections});
  expect(rows).toHaveLength(164);expect(claims).toHaveLength(223);expect(units).toHaveLength(496);expect(units.every(u=>u.review)).toBe(true);
  const candidates=units.filter(u=>u.review!.role!=="irrelevant").map(u=>({...u.claim,statement:u.review!.groundedStatement||"No grounded interpretation; original AI claim is unsupported.",originalUnverifiedStatement:u.claim.statement,semanticAssessment:u.review!,stance:u.review!.role as ResearchClaim["stance"],citations:[u.claim.citations[u.citationIndex]],evidenceIds:[u.record.id],originalClaimLimitations:u.claim.limitations,limitations:[...new Set(u.review!.limitations)]}));
  const input={plan,evidence,claims,corrections:state.corrections},inputHash=sha(JSON.stringify(input)),candidateHash=sha(JSON.stringify(candidates)),records=new Map(evidence.map(e=>[e.id,e]));
  expect(inputHash).toBe("0e6b46a032c0c60d7e01058a1ba786aa39e321399dea1b6afc49449d94704287");
  expect(candidateHash).toBe("6c012f896faabdd21586442b57664afd1b20205b43c5ff69f023d031523b2f74");
  expect(candidates).toHaveLength(440);expect(candidates.every(c=>c.stance==="context")).toBe(true);
  const original=old.window(candidates,128),updated=next.window(candidates,128,records);
  expect(original).toMatchObject({eligibleOriginalUnits:235,selectedOriginalUnits:128,omittedOriginalUnits:107,omittedOpposingOriginalUnits:0});
  expect(updated).toMatchObject({eligibleOriginalUnits:235,selectedOriginalUnits:128,omittedOriginalUnits:107,omittedOpposingOriginalUnits:0,selectedSchedulingFamilies:37});
  expect(original.claims).toHaveLength(260);expect(updated.claims).toHaveLength(217);
  const family=(c:ResearchClaim)=>{const e=records.get(c.citations[0].evidenceId)!;return JSON.stringify([e.sourceId,e.canonicalUrl||e.url||e.id]);};
  const summarize=(result:WindowResult)=>({groups:result.selectedOriginalUnits,interpretations:result.claims.length,omittedGroups:result.omittedOriginalUnits,families:new Set(result.claims.map(family)).size,byHypothesis:Object.fromEntries(plan.hypotheses.map(h=>[h.id,{groups:new Set(result.claims.filter(c=>c.hypothesisId===h.id).map(groupKey)).size,interpretations:result.claims.filter(c=>c.hypothesisId===h.id).length}]))});
  expect(summarize(original).families).toBe(20);
  for(const h of ["H3","H4"]){expect(summarize(original).byHypothesis[h].groups).toBe(64);expect(summarize(updated).byHypothesis[h].groups).toBe(64);}
  const mapping=JSON.parse(mappingText) as {idMaps:{evidence:Record<string,string>}},targets:Record<string,Record<string,{eligibleInterpretations:number;oldBucketRanks:number[];newBucketRanks:number[];oldSelectedInterpretations:number;newSelectedInterpretations:number}>>={};
  for(const ref of ["r25","r61"]){
    const id=mapping.idMaps.evidence[ref];expect(records.has(id)).toBe(true);targets[ref]={};
    for(const h of ["H3","H4"]){
      const scoped=candidates.filter(c=>c.hypothesisId===h);
      const rank=(list:ResearchClaim[])=>{const groups=[...new Set(list.map(groupKey))];return [...new Set(list.filter(c=>c.citations[0].evidenceId===id).map(c=>groups.indexOf(groupKey(c))+1))].sort((a,b)=>a-b);};
      targets[ref][h]={eligibleInterpretations:scoped.filter(c=>c.citations[0].evidenceId===id).length,oldBucketRanks:rank(old.window(scoped,100000).claims),newBucketRanks:rank(next.window(scoped,100000,records).claims),oldSelectedInterpretations:original.claims.filter(c=>c.hypothesisId===h&&c.citations[0].evidenceId===id).length,newSelectedInterpretations:updated.claims.filter(c=>c.hypothesisId===h&&c.citations[0].evidenceId===id).length};
    }
  }
  expect(targets).toEqual({
    r25:{H3:{eligibleInterpretations:5,oldBucketRanks:[115,117,118],newBucketRanks:[30,57,74],oldSelectedInterpretations:0,newSelectedInterpretations:3},H4:{eligibleInterpretations:2,oldBucketRanks:[85],newBucketRanks:[26],oldSelectedInterpretations:0,newSelectedInterpretations:2}},
    r61:{H3:{eligibleInterpretations:3,oldBucketRanks:[95],newBucketRanks:[21],oldSelectedInterpretations:0,newSelectedInterpretations:3},H4:{eligibleInterpretations:1,oldBucketRanks:[93],newBucketRanks:[28],oldSelectedInterpretations:0,newSelectedInterpretations:1}},
  });
  const selectedKeys=new Set(updated.claims.map(groupKey));
  expect(candidates.every(c=>!selectedKeys.has(groupKey(c))||updated.claims.includes(c))).toBe(true);
  expect(updated.claims.every(c=>candidates.includes(c))).toBe(true);
  expect(sha(JSON.stringify(input))).toBe(inputHash);expect(sha(JSON.stringify(candidates))).toBe(candidateHash);
  expect(final.unknowns.some(s=>s.includes("128/235")&&s.includes("260/440"))).toBe(true);
  assertNoJournal();expect(sha(readFileSync(dbPath))).toBe(beforeDb);expect(modelCalls).toBe(0);
  expect(sha(readFileSync(newWindowPath))).toBe(next.sourceSha256);
  console.info(JSON.stringify({mode:"read-only-window-reconstruction; fixed historical semantic labels; not full historical prompt replay or new semantic-quality acceptance",historicalSemanticPolicy:semantic.SEMANTIC_POLICY_REVISION,revision:state.revision,round:state.round,inputSha256:inputHash,candidateSha256:candidateHash,databaseSha256:beforeDb,provenanceSha256:sha(mappingText),frozenModuleHashes:moduleHashes,oldWindowSourceSha256:old.sourceSha256,newWindowSourceSha256:next.sourceSha256,inputCounts:{authorizedOriginals:evidence.length,claimRows:claims.length,reviewedCitationUnits:units.length,eligibleInterpretations:candidates.length},old:summarize(original),next:summarize(updated),targets,allSelectedGroupInterpretationsRetained:true,sourceInputsAndDatabaseUnchanged:true,modelCalls},null,2));
},30000);
