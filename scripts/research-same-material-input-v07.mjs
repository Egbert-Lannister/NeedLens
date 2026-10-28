/** Read-only format adapter, not a new recovery executor or a fresh-research claim. */
import {readFile,lstat} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {inspectReview} from "./current-agent-semantic-review-v07.mjs";
import {OWNER,SOURCES,assertNoSecrets} from "./current-agent-acceptance-v07.mjs";
import {publicMetadata,publicUrl} from "./fresh-matrix-semantic-contract-v07.mjs";
import {createRecoveryDAG,digest} from "./research-recovery-dag-v07.mjs";
import {EVIDENCE_PROTOCOL} from "./research-recovery-contract-v07.mjs";
import {inspectClosedProcess} from "./research-sealed-process-v07.mjs";

export const SAME_MATERIAL_PROTOCOL="same-material-bound-input-v1";
export const SAME_MATERIAL_LANE="same_material_current_code_reassessment";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),HOME="prisma/backups/verification/bench-v07";
const ensure=(ok,code)=>{if(!ok)throw Error(code);},hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s),plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const TABLES=["ValidationRun","ResearchPlan","ResearchEvidence","ResearchClaimV3"];
const publicIds=new Set([...SOURCES,"web"]);
const absent=async file=>lstat(file).then(()=>false,e=>{if(e.code==="ENOENT")return true;throw e;});
async function pinHistoricalHarness(proof,root){
  if(proof===undefined)return undefined;
  ensure(/^prisma\/backups\/verification\/bench-v07\/same-material-bound-[\w-]+\/harness$/.test(proof.directory)&&Array.isArray(proof.files),"SAME_MATERIAL_HISTORICAL_HARNESS_PROOF_INVALID");
  const directory=path.resolve(root,proof.directory),boundary=path.dirname(directory),dag=createRecoveryDAG({boundary}),pins=[proof.manifest,...proof.files];
  for(const pin of pins){
    ensure(pin&&typeof pin.path==="string"&&!path.isAbsolute(pin.path)&&!pin.path.split(/[\\/]/).includes("..")&&hash(pin.sha256)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0,"SAME_MATERIAL_HISTORICAL_HARNESS_PROOF_INVALID");
    const file=path.resolve(root,pin.path);
    ensure(file===path.join(boundary,"manifest.json")||path.dirname(file)===directory,"SAME_MATERIAL_HISTORICAL_HARNESS_PATH_INVALID");
    const data=await dag.blob(file);ensure(data.sha256===pin.sha256&&data.bytes.length===pin.bytes,"SAME_MATERIAL_HISTORICAL_HARNESS_CHANGED");
  }
  dag.assertAtSeal(async()=>ensure(await absent(path.join(boundary,".active-execution")),"SAME_MATERIAL_HISTORICAL_HARNESS_REACTIVATED"));
  return {dag,pins};
}

/** Format-specific gate, deliberately not the full-review partition builder.
 * Existing current inspector retains its public-only/frozen source checks. */
export async function readCurrentMaterialSource(source,{root=ROOT,processAlive}={}){
  ensure(source&&/^current-production-\d{8}-r[1-9]\d*$/.test(source.allowedSourceBatch)&&hash(source.manifestSha256)&&hash(source.packetSha256),"SAME_MATERIAL_EXPLICIT_SOURCE_PINS_REQUIRED");
  const gate=await inspectReview({workspaceRoot:root,source:source.path,allowedSourceBatch:source.allowedSourceBatch,historicalHarness:source.historicalHarness});
  ensure(gate.sourceManifestSha256===source.manifestSha256,"SAME_MATERIAL_SOURCE_MANIFEST_CHANGED");
  const historical=await pinHistoricalHarness(gate.historicalHarnessProof,root);
  const file=path.resolve(root,source.path),output=path.dirname(file),arm=path.dirname(output),folder=path.dirname(arm),dag=createRecoveryDAG({boundary:folder}),pins=[];
  const read=async f=>{const b=await dag.blob(f);assertNoSecrets(b.bytes,[]);pins.push({path:path.relative(root,f).replaceAll("\\","/"),sha256:b.sha256,bytes:b.bytes.length});return JSON.parse(b.bytes);};
  const packet=await read(file);ensure(pins.at(-1).sha256===source.packetSha256,"SAME_MATERIAL_SOURCE_PACKET_CHANGED");
  const manifest=await read(path.join(folder,"manifest.json"));ensure(pins.at(-1).sha256===source.manifestSha256,"SAME_MATERIAL_SOURCE_MANIFEST_CHANGED");
  const run=await read(path.join(output,"run.json")),metrics=await read(path.join(output,"metrics.json")),result=await read(path.join(output,"process-result.json")),execution=await read(path.join(output,"execution.json")),identity=await read(path.join(arm,"identity.json"));
  const owner=await read(path.join(output,"released-executor-lock/owner.json")),child=await read(path.join(output,"released-executor-lock/child.json"));
  ensure(manifest.fairThreeEngineComparison===false&&result.exitCode===0&&result.signal===null&&!result.spawnFailure&&result.execution===path.basename(output)&&result.caseId===gate.caseId&&Number.isFinite(Date.parse(result.closedAt))&&Number.isFinite(Date.parse(execution.startedAt))&&Date.parse(result.closedAt)>=Date.parse(execution.startedAt)&&run.id===identity.runId&&run.id===metrics.runId,"SAME_MATERIAL_NATURAL_TERMINAL_REQUIRED");
  ensure(owner.execution===path.basename(output),"SAME_MATERIAL_EXECUTOR_IDENTITY_CHANGED");
  const processProofs=[];for(const pid of [owner.pid,child.pid])processProofs.push(await inspectClosedProcess(pid,result.closedAt,processAlive?{isAlive:processAlive}:{}));
  const report=await dag.blob(path.join(output,"report.md"));assertNoSecrets(report.bytes,[]);pins.push({path:path.relative(root,path.join(output,"report.md")).replaceAll("\\","/"),sha256:report.sha256,bytes:report.bytes.length});
  ensure(report.bytes.toString()===packet.report&&run.research.artifacts.report===packet.report,"SAME_MATERIAL_SOURCE_REPORT_CHANGED");
  const originalPins=pins.sort((a,b)=>a.path.localeCompare(b.path)),terminalSha256=digest(JSON.stringify(originalPins)),localIdentity={batch:source.allowedSourceBatch,caseId:gate.caseId,engine:3,execution:path.basename(output),sourceManifestSha256:source.manifestSha256,sourcePacketSha256:source.packetSha256,terminalSha256};
  dag.assertAtSeal(async()=>{ensure(await absent(path.join(arm,".active-execution")),"SAME_MATERIAL_SOURCE_REACTIVATED");for(const pid of [owner.pid,child.pid])await inspectClosedProcess(pid,result.closedAt,processAlive?{isAlive:processAlive}:{});});await dag.seal();if(historical)await historical.dag.seal();
  return {packet:{localIdentity},inspection:{caseId:gate.caseId,source,originalPins,terminalSha256,processProofs,...(historical?{historicalHarnessProof:gate.historicalHarnessProof}:{}),producerProof:{owner:OWNER,basis:"Existing current inspectReview gate and pinned original worker/public-only scope; original source response joins and old model-content review validity are not inferred.",ancestorOrResume:"Original current producer retains its own resume lineage; this input is not a new fresh run."},gate,fairThreeEngineComparison:false,qualityAcceptance:false,humanReview:"not_performed"}};
}

/** Strict source conversion. The actual bound prepare function later decides
 * whether old review identities still authorize each quote; this adapter never
 * manufactures, moves, refreshes or broadens those permissions. */
export function bindSameMaterialRows({run,rows,caseId,producerProof}){
  ensure(["consumer","developer","specific","sparse"].includes(caseId)&&producerProof?.owner===OWNER,"SAME_MATERIAL_OWNER_OR_CASE");
  ensure(run?.status==="completed"&&run.engine_version===3&&run.server_advance===false&&typeof run.id==="string"&&run.id&&typeof run.project_id==="string"&&run.project_id&&Number.isSafeInteger(run.research?.revision)&&run.research.revision>0,"SAME_MATERIAL_COMPLETED_RUN_REQUIRED");
  ensure(TABLES.every(t=>Array.isArray(rows[t]))&&rows.ValidationRun.length===1,"SAME_MATERIAL_EXACT_TABLES_REQUIRED");
  const r=run.research,record=rows.ValidationRun[0],state=JSON.parse(record.researchState);
  ensure(record.id===run.id&&record.projectId===run.project_id&&record.engineVersion===3&&record.status===run.status&&record.objective===run.objective&&!record.serverAdvance&&state.revision===r.revision&&state.snapshotId===r.snapshotId,"SAME_MATERIAL_STORED_RUN_CHANGED");
  for(const table of ["ResearchPlan","ResearchEvidence","ResearchClaimV3"])ensure(rows[table].every(row=>row.runId===run.id&&row.revision===r.revision),"SAME_MATERIAL_FOREIGN_RUN_OR_REVISION");
  const plans=rows.ResearchPlan.slice().sort((a,b)=>b.version-a.version),plan=plans[0];
  ensure(plan?.approvedAt&&same(JSON.parse(plan.data),r.plan)&&r.plan.objective===run.objective&&state.planVersion===plan.version,"SAME_MATERIAL_APPROVED_PLAN_CHANGED");
  ensure(Array.isArray(r.evidence)&&r.evidence.length===rows.ResearchEvidence.length&&new Set(r.evidence.map(e=>e.id)).size===r.evidence.length&&new Set(rows.ResearchEvidence.map(e=>e.id)).size===r.evidence.length,"SAME_MATERIAL_EVIDENCE_IDENTITIES");
  for(const evidence of r.evidence){
    const row=rows.ResearchEvidence.find(e=>e.id===evidence.id),data=JSON.parse(row?.data||"null");
    ensure(row&&plain(data)&&["sourceId","kind","url","contentHash"].every(k=>row[k]===evidence[k])&&data.text===evidence.text&&data.sourceId===evidence.sourceId&&data.url===evidence.url&&same(JSON.parse(row.hypothesisIds),evidence.hypothesisIds),"SAME_MATERIAL_ORIGINAL_DIFFERS_FROM_RUN");
    ensure(publicIds.has(evidence.sourceId)&&publicUrl(evidence.url)&&publicMetadata(evidence.metadata)&&publicMetadata(data.metadata)&&!["manual","survey","interview","private_import"].includes(evidence.kind)&&!/private|interview|upload|manual/i.test(evidence.method||""),"SAME_MATERIAL_PRIVATE_MATERIAL_REFUSED");
  }
  ensure(new Set(rows.ResearchClaimV3.map(c=>c.id)).size===rows.ResearchClaimV3.length,"SAME_MATERIAL_DUPLICATE_CLAIM");
  const claims=rows.ResearchClaimV3.map(row=>{
    const data=JSON.parse(row.data);ensure(plain(data)&&data.hypothesisId===row.hypothesisId&&data.statement===row.statement&&data.storageKey===row.semanticKey&&Array.isArray(data.evidenceIds)&&data.evidenceIds.every(id=>r.evidence.some(e=>e.id===id))&&Array.isArray(data.citations)&&data.citations.every(c=>r.evidence.some(e=>e.id===c.evidenceId&&typeof c.quote==="string"&&c.quote&&e.text.includes(c.quote))),"SAME_MATERIAL_CLAIM_ORIGINAL_BINDING_CHANGED");
    return {...data,id:row.id}; // Same row-id binding as the formal Controller.
  });
  let gaps;const limitations=[];
  if(rows.ResearchGapV3){ensure(Array.isArray(rows.ResearchGapV3)&&rows.ResearchGapV3.every(g=>g.runId===run.id&&g.revision===r.revision),"SAME_MATERIAL_GAP_SCOPE_CHANGED");gaps=rows.ResearchGapV3.map(g=>JSON.parse(g.data));}
  else limitations.push("Prior ResearchGapV3 rows were not supplied. The current formal initialGaps(plan) must create fresh open gaps; no prior answered status is inherited. This is the same originals/claims/plan, not an assertion of identical full evaluation context.");
  const input={userId:OWNER,plan:r.plan,evidence:r.evidence,claims,corrections:state.corrections||[],sourceStatuses:state.sourceStatuses||[],...(gaps?{gaps}:{}),reviewScope:{runId:run.id,revision:r.revision},previous:null,...(state.dirtyHypothesisIds?{dirtyHypothesisIds:state.dirtyHypothesisIds}:{})};
  return {input,gapPolicy:gaps?"pinned_original_gaps":"formal_initial_gaps",identity:{owner:OWNER,caseId,runId:run.id,projectId:run.project_id,reviewScope:input.reviewScope},limitations:[...limitations,"Existing claim/review bytes remain unchanged. Current formal prepare/identity checks may withhold stale permissions; no identity transplantation is authorized.","Same-material assessment tests evaluation and deterministic report rendering, not discovery, deep collection, new evidence, Controller transactions, HTTP authentication, or a fair three-engine comparison."]};
}

/** Mandatory existing inspectReview gate. No credentials,
 * provider calls, DB reads, DB copies, prepare writes, or automatic execution. */
export async function inspectSameMaterialInput({source,statePins,root=ROOT,processAlive}={}, {readCurrentInput=readCurrentMaterialSource}={}){
  ensure(plain(statePins)&&TABLES.every(t=>hash(statePins[t]))&&Object.keys(statePins).every(t=>[...TABLES,"ResearchGapV3"].includes(t))&&(!statePins.ResearchGapV3||hash(statePins.ResearchGapV3)),"SAME_MATERIAL_EXPLICIT_STATE_PINS_REQUIRED");
  const current=await readCurrentInput(source,{root,...(processAlive?{processAlive}:{})}),identity=current.packet.localIdentity;
  ensure(identity.batch===source.allowedSourceBatch&&identity.sourceManifestSha256===source.manifestSha256&&identity.sourcePacketSha256===source.packetSha256&&current.inspection.qualityAcceptance===false&&current.inspection.fairThreeEngineComparison===false,"SAME_MATERIAL_CURRENT_GATE_CHANGED");
  const historical=await pinHistoricalHarness(current.inspection.historicalHarnessProof,root);
  const file=path.resolve(root,source.path),output=path.dirname(file),arm=path.dirname(output),boundary=path.join(root,HOME,source.allowedSourceBatch),dag=createRecoveryDAG({boundary});await dag.exact(output);
  const read=async f=>{const b=await dag.blob(f);assertNoSecrets(b.bytes,[]);return b;};
  const runFile=path.join(output,"run.json"),runBytes=await read(runFile),oldPin=current.inspection.originalPins.find(p=>path.resolve(root,p.path)===runFile);ensure(oldPin?.sha256===runBytes.sha256,"SAME_MATERIAL_RUN_NOT_SEALED");
  const rows={},pins=[];
  for(const table of Object.keys(statePins).sort()){
    const f=path.join(output,`database-${table}.json`),b=await read(f);ensure(b.sha256===statePins[table],"SAME_MATERIAL_FROZEN_STATE_CHANGED");rows[table]=JSON.parse(b.bytes);pins.push({table,path:path.relative(root,f).replaceAll("\\","/"),sha256:b.sha256,bytes:b.bytes.length});
  }
  const bound=bindSameMaterialRows({run:JSON.parse(runBytes.bytes),rows,caseId:identity.caseId,producerProof:current.inspection.producerProof});
  const manifest={protocol:EVIDENCE_PROTOCOL,identity:{...identity,...bound.identity},materials:bound.input.evidence.map(e=>({id:e.id,url:e.url,textSha256:digest(e.text),contentHash:e.contentHash,sourceId:e.sourceId,language:e.language||null,market:e.market||null})),provenance:{basis:current.inspection.producerProof,sourceFormat:"current-production",sourceTerminalSha256:current.inspection.terminalSha256,sourcePins:current.inspection.originalPins,statePins:pins,...(historical?{historicalHarnessPins:historical.pins}:{}),perOriginalResponseJoin:"not_inferred_from_timestamps_or_text",sourceAuthenticity:"not_inferred_from_transport",privateMaterialAllowed:false},acceptanceLane:SAME_MATERIAL_LANE,nativeFreshRun:false,fairThreeEngineComparison:false,qualityAcceptance:false,costUsd:null};
  for(const pin of current.inspection.originalPins){const b=await read(path.resolve(root,pin.path));ensure(b.sha256===pin.sha256&&b.bytes.length===pin.bytes,"SAME_MATERIAL_SOURCE_CHANGED");}
  dag.assertAtSeal(async()=>ensure(await absent(path.join(arm,".active-execution")),"SAME_MATERIAL_SOURCE_REACTIVATED"));const diagnostics=await dag.seal();if(historical)diagnostics.historicalHarness=await historical.dag.seal();
  return {protocol:SAME_MATERIAL_PROTOCOL,acceptanceLane:SAME_MATERIAL_LANE,source,statePins,identity:bound.identity,input:bound.input,inputSha256:digest(JSON.stringify(bound.input)),gapPolicy:bound.gapPolicy,publicEvidenceManifest:manifest,publicEvidenceManifestSha256:digest(JSON.stringify(manifest)),limitations:bound.limitations,sourceInspection:current.inspection,diagnostics,readOnly:true,databaseReads:0,databaseWrites:0,networkCalls:0,nativeFreshRun:false,fairThreeEngineComparison:false,qualityAcceptance:false};
}

export function sameMaterialArguments(args){
 const v={};for(const a of args){const m=/^--([a-z-]+)=(.+)$/.exec(a);ensure(m&&!Object.hasOwn(v,m[1])&&["source","allow-source-batch","expected-source-manifest-sha","expected-source-packet-sha","run-sha","plan-sha","evidence-sha","claims-sha","gaps-sha"].includes(m[1]),"SAME_MATERIAL_ARGUMENT_INVALID");v[m[1]]=m[2];}
 return {source:{path:v.source,allowedSourceBatch:v["allow-source-batch"],manifestSha256:v["expected-source-manifest-sha"],packetSha256:v["expected-source-packet-sha"]},statePins:{ValidationRun:v["run-sha"],ResearchPlan:v["plan-sha"],ResearchEvidence:v["evidence-sha"],ResearchClaimV3:v["claims-sha"],...(v["gaps-sha"]?{ResearchGapV3:v["gaps-sha"]}:{})}};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const r=await inspectSameMaterialInput(sameMaterialArguments(process.argv.slice(2)));console.log(JSON.stringify({protocol:r.protocol,identity:r.identity,inputSha256:r.inputSha256,publicEvidenceManifestSha256:r.publicEvidenceManifestSha256,counts:{evidence:r.input.evidence.length,claims:r.input.claims.length,suppliedGaps:r.input.gaps?.length??null},gapPolicy:r.gapPolicy,acceptanceLane:r.acceptanceLane,limitations:r.limitations,readOnly:true,databaseReads:0,databaseWrites:0,networkCalls:0,qualityAcceptance:false},null,2));}
 catch(e){console.error(JSON.stringify({error:/^[A-Z][A-Z0-9_]+$/.test(e?.message||"")?e.message:"SAME_MATERIAL_INPUT_FAILED"}));process.exitCode=1;}
}
