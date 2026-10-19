/** Independent append-only policy-transition ledger. No API or database writes. */
import {mkdir,readFile,writeFile,readdir} from "node:fs/promises";
import path from "node:path";
import {isDeepStrictEqual} from "node:util";
import {sha} from "./continue-benchmark-v07.mjs";
import {assertAppendOnly,unitProjection as oldProjection,POLICY as OLD_POLICY,SEMANTIC_SHA as OLD_SHA} from "./versioned-review-audit-v07.mjs";
export {OLD_POLICY,OLD_SHA};
export const POLICY="2026-10-03-source-fidelity-v4",PROTOCOL="policy-transition-review-audit-v1";
export const ensure=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
export const jsonValue=value=>JSON.parse(JSON.stringify(value));
export const same=(a,b)=>isDeepStrictEqual(jsonValue(a),jsonValue(b));
export const keyOf=unit=>`${unit.claim.id}:${unit.citationIndex}`;
const digest=value=>sha(JSON.stringify(value));
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const proof=(input,unit)=>jsonValue({plan:input.plan,corrections:input.corrections||[],claims:[unit.claim],evidence:input.evidence.filter(e=>unit.claim.citations.some(c=>c.evidenceId===e.id))});

/** Keep the production template's exact insertion order, including author. */
export function currentUnit(unit,unitRef="u0"){
  const {claim,record,citationIndex}=unit,quote=claim.citations[citationIndex].quote,at=record.text.indexOf(quote);ensure(at>=0,"TRANSITION_QUOTE_NOT_ORIGINAL");
  return {unitRef,originalUnverifiedStatement:claim.statement,originalProposedStance:claim.stance,originalClaimLimitations:claim.limitations,
    quote,before:record.text.slice(Math.max(0,at-600),at),after:record.text.slice(at+quote.length,at+quote.length+600),
    sourceContext:{title:record.title,url:record.url,sourceId:record.sourceId,kind:record.kind,author:record.author,
      originalOpening:record.text.slice(0,1400),openingIsPartial:record.text.length>1400,language:record.language,
      region:record.metadata?.marketVerified===true?record.market:undefined,publishedAt:record.publishedAt,retrievedAt:record.retrievedAt,completeness:record.completeness,method:record.method}};
}
export function expectedSemanticInput(input,batch){
  ensure(batch.length>0,"TRANSITION_EMPTY_DISPATCH");
  const units=batch.map((u,i)=>currentUnit(u,`u${i}`));
  const corrections=(input.corrections||[]).flatMap(c=>{
    if(!c||typeof c!=="object"||c.hypothesisId!==batch[0].claim.hypothesisId)return [];
    const unitRefs=batch.flatMap((u,i)=>typeof c.evidenceId!=="string"||c.evidenceId===u.record.id?[`u${i}`]:[]);
    return unitRefs.length?[{unitRefs,kind:c.kind,reason:c.reason}]:[];
  });
  return jsonValue({semanticPolicyRevision:POLICY,outputLimits:{reviews:batch.length,groundedStatementMaxCharacters:1200,reasonMaxCharacters:600,limitationsMaxItems:4,limitationMaxCharacters:240},
    evidenceIsolation:"All units come from one original record. Each grounded statement uses only that unit's quote, not neighboring units or orientation context.",objective:input.plan.objective,targetUsers:input.plan.targetUsers,
    hypothesis:input.plan.hypotheses.find(h=>h.id===batch[0].claim.hypothesisId),market:{language:batch[0].claim.language,region:batch[0].claim.region},units,corrections});
}
export function currentProjection(input,unit){
  const full=expectedSemanticInput(input,[unit]);
  return jsonValue({semanticPolicyRevision:POLICY,objective:full.objective,targetUsers:full.targetUsers,hypothesis:full.hypothesis,market:full.market,unit:full.units[0],corrections:full.corrections});
}
/** Raw bytes and semantic equality are separate proofs. Never reserialize a parsed
 * payload and pretend the result is the observed request bytes. Repair output text
 * is not archived; only hashes of it and the exact original-input bytes are kept. */
export function validateSemanticRequest(raw,expected,target){
  ensure(typeof raw==="string","TRANSITION_REQUEST_NOT_BYTES");let payload,submitted;
  try{payload=JSON.parse(raw);submitted=JSON.parse(payload.messages[1].content);}catch{ensure(false,"TRANSITION_REQUEST_NOT_JSON");}
  ensure(payload.model===target.gatewayDeclaredModel&&payload.temperature===0.2&&payload.response_format?.type==="json_object"&&payload.messages?.length===2&&payload.messages[0].role==="system"&&typeof payload.messages[0].content==="string"&&payload.messages[1].role==="user","TRANSITION_SDK_SHAPE_CHANGED");
  const repair=Object.hasOwn(submitted,"originalInput");
  if(repair){const allowed=new Set(["originalInput","invalidOutput","invalidOutputOmitted","validation","instruction"]);ensure(Object.keys(submitted).every(k=>allowed.has(k))&&typeof submitted.instruction==="string"&&submitted.validation&&same(submitted.originalInput,expected),"TRANSITION_REPAIR_INPUT_CHANGED");}
  else ensure(same(submitted,expected),"TRANSITION_MODEL_INPUT_CHANGED");
  const observedOriginal=repair?JSON.stringify(submitted.originalInput):payload.messages[1].content;
  ensure(observedOriginal===JSON.stringify(expected),"TRANSITION_TEMPLATE_SERIALIZATION_CHANGED");
  return {kind:repair?"structural_repair":"initial_or_transport_retry",registeredInputSha256:digest(expected),observedOriginalInputSha256:sha(observedOriginal),userMessageSha256:sha(payload.messages[1].content),rawRequestSha256:sha(raw),parsedRequestSha256:digest(payload),systemSha256:sha(payload.messages[0].content),rawRequestBytes:Buffer.byteLength(raw,"utf8"),semanticInputEqual:true,templateBytesEqual:true};
}

/** Operations are replayable; each immutable event has an input/content version.
 * Imported reviews retain their OLD policy identity and never seed the new cache. */
export class PolicyTransitionAudit{
  constructor(directory,{oldSemantic,semantic,lineage,semanticSha256,target,parentArchives,replayFiles}){
    ensure(oldSemantic.SEMANTIC_POLICY_REVISION===OLD_POLICY&&semantic.SEMANTIC_POLICY_REVISION===POLICY&&/^[a-f0-9]{64}$/.test(semanticSha256)&&semanticSha256!==OLD_SHA,"TRANSITION_POLICY_MODULE_CONTRACT");
    Object.assign(this,{directory,oldSemantic,semantic,lineage,semanticSha256,target,parentArchives,replayFiles});
    this.files=new Map();this.latest=new Map();this.pending=new Map();this.archivedHashes=new Map();this.dispatched=new Map();this.dispatches=new Map();this.sequence=0;this.seeded=false;this.parentInput=null;this.lastInput=null;
  }
  async put(name,value){const bytes=JSON.stringify(value)+"\n",hash=sha(bytes);if(this.files.has(name)){ensure(this.files.get(name)===hash,"TRANSITION_ARCHIVE_COLLISION");return {file:name,sha256:hash};}
    if(this.replayFiles){ensure(this.replayFiles[name]===hash&&sha(await readFile(path.join(this.directory,name),"utf8"))===hash,"TRANSITION_REPLAY_EVENT_CHANGED");}
    else await writeFile(path.join(this.directory,name),bytes,{flag:"wx"});this.files.set(name,hash);return {file:name,sha256:hash};}
  async append(type,payload){const event=jsonValue({protocol:PROTOCOL,type,lineage:this.lineage,semanticModuleSha256:this.semanticSha256,...payload}),hash=digest(event);return this.put(`${String(++this.sequence).padStart(6,"0")}-${type}-${hash.slice(0,16)}.json`,event);}
  async inputRef(input){const value=jsonValue(input);return this.put(`input-${digest(value)}.json`,value);}
  async operation(method,input,extra={}){return this.append("operation",{method,...(input?{input:await this.inputRef(input)}:{}),...extra});}
  async verifyArchives(){for(const [name,hash]of this.files)ensure(sha(await readFile(path.join(this.directory,name),"utf8"))===hash,"TRANSITION_ARCHIVE_CHANGED");}
  addHash(key,hash){const set=this.archivedHashes.get(key)||new Set();set.add(hash);this.archivedHashes.set(key,set);}
  async seed(input){
    ensure(!this.seeded,"TRANSITION_DUPLICATE_SEED");if(!this.replayFiles)await mkdir(this.directory);await this.operation("seed",input);
    const old=this.oldSemantic.semanticReviewUnits(input),next=this.semantic.semanticReviewUnits(input),newByKey=new Map(next.map(u=>[keyOf(u),u]));
    ensure(old.length>0&&old.every(u=>u.review)&&next.length===old.length&&next.every(u=>!u.review),"TRANSITION_OLD_REVIEW_REUSED_OR_INCOMPLETE");
    ensure(this.parentArchives.size===old.length,"TRANSITION_PARENT_ARCHIVE_COUNT");
    for(const unit of old){const key=keyOf(unit),parent=this.parentArchives.get(key),n=newByKey.get(key);ensure(parent&&n&&parent.event.reviewHash===digest(unit.review)&&same(parent.event.review,unit.review),"TRANSITION_PARENT_REVIEW_MISMATCH");
      const historical=parent.event,oldUnit=this.oldSemantic.semanticReviewUnits(historical.canonicalProof).find(u=>keyOf(u)===key);
      ensure(oldUnit?.review&&same(oldUnit.review,unit.review)&&oldUnit.fingerprint===historical.fingerprint&&same(oldProjection(historical.canonicalProof,oldUnit),historical.projection),"TRANSITION_OLD_CANONICAL_PROOF_INVALID");
      ensure(unit.fingerprint===historical.fingerprint&&same(oldProjection(input,unit),historical.projection),"TRANSITION_CURRENT_PARENT_CONTEXT_MISMATCH");
      const archive=await this.append("historical-review-archive",{key,origin:"historical_old_policy_zero_api",policy:OLD_POLICY,oldSemanticModuleSha256:OLD_SHA,parentArchive:parent.archive,review:unit.review,reviewHash:digest(unit.review),fingerprint:historical.fingerprint,projection:historical.projection,projectionHash:digest(historical.projection),canonicalProof:historical.canonicalProof,apiCalls:0});
      const oldEntry={key,policy:OLD_POLICY,review:unit.review,reviewHash:digest(unit.review),fingerprint:unit.fingerprint,projection:jsonValue(oldProjection(input,unit)),proof:proof(input,unit),archive};this.latest.set(key,oldEntry);this.addHash(key,oldEntry.reviewHash);
      await this.invalidate(input,n,"semantic_policy_transition",oldEntry);
    }
    this.seeded=true;this.parentInput=jsonValue(input);this.lastInput=jsonValue(input);return this.summary();
  }
  async invalidate(input,unit,reason,prior){const key=keyOf(unit),projection=currentProjection(input,unit),canonicalProof=proof(input,unit),old=this.pending.get(key);
    const archive=await this.append("invalidation",{key,reason,oldPolicy:prior.policy,newPolicy:POLICY,previousArchive:prior.archive,previousInvalidation:old?.archive,oldReviewHash:prior.reviewHash,oldFingerprint:prior.fingerprint,newFingerprint:unit.fingerprint,oldProjectionHash:digest(prior.projection),newProjectionHash:digest(projection),newCanonicalProof:canonicalProof,zeroNewEvidence:true,apiCalls:0});
    this.pending.set(key,{fingerprint:unit.fingerprint,projection,proof:canonicalProof,archive});this.dispatched.delete(key);
  }
  async observeInternal(input){
    ensure(this.seeded,"TRANSITION_NOT_SEEDED");for(const claim of this.parentInput.claims)assertAppendOnly(this.parentInput,input,claim.id);
    const units=this.semantic.semanticReviewUnits(input),indexed=new Map(units.map(u=>[keyOf(u),u]));
    for(const [key,prior]of this.latest){const unit=indexed.get(key);ensure(unit,"TRANSITION_ARCHIVED_UNIT_REMOVED");const changes=assertAppendOnly(prior.proof,input,unit.claim.id),projection=currentProjection(input,unit),pending=this.pending.get(key);
      const changed=unit.fingerprint!==(pending?.fingerprint||prior.fingerprint)||!same(projection,pending?.projection||prior.projection);
      if(changed){ensure(!this.dispatched.has(key),"TRANSITION_DISPATCH_INPUT_CHANGED");ensure(changes.citationsAdded>0||changes.limitationsAdded>0,"TRANSITION_UNAUTHORIZED_INPUT_CHANGE");
        const added=unit.claim.citations.slice(prior.proof.claims[0].citations.length);ensure(added.every((c,i)=>!prior.proof.claims[0].citations.some(o=>same(o,c))&&!added.slice(0,i).some(o=>same(o,c))&&indexed.has(`${unit.claim.id}:${prior.proof.claims[0].citations.length+i}`)),"TRANSITION_CITATION_APPEND_NOT_NEW");
        await this.invalidate(input,unit,"authorized_append_only_input_change",prior);
      }
      if(unit.review){
        if(this.pending.has(key)||prior.policy!==POLICY){await this.capture(input,unit,"authorized_rereview");}
        else ensure(digest(unit.review)===prior.reviewHash,"TRANSITION_UNCHANGED_REVIEW_OVERWRITTEN");
      }else if(prior.policy===POLICY&&!this.pending.has(key))ensure(false,"TRANSITION_NEW_CACHE_DISAPPEARED");
    }
    for(const unit of units.filter(u=>u.review&&!this.latest.has(keyOf(u))))await this.capture(input,unit,"new_unit_review");
    // Raw stale cache can remain only when its exact review bytes are archived.
    // New-policy claim cache may replace all old-policy siblings at once; their
    // disappearance is authorized by the policy archive, not mistaken as loss.
    for(const claim of input.claims)for(const review of claim.semanticReview?.citations||[]){const key=`${claim.id}:${review.citationIndex}`;ensure(this.archivedHashes.get(key)?.has(digest(review)),"TRANSITION_RAW_REVIEW_WITHOUT_ARCHIVE");}
    this.lastInput=jsonValue(input);return this.summary();
  }
  async observe(input){await this.verifyArchives();await this.operation("observe",input);return this.observeInternal(input);}
  async capture(input,unit,origin){const key=keyOf(unit),dispatch=this.dispatched.get(key),d=dispatch&&this.dispatches.get(dispatch),projection=currentProjection(input,unit);
    ensure(d&&d.request&&d.usage?.status==="success"&&d.units.some(u=>u.key===key&&u.fingerprint===unit.fingerprint&&u.projectionHash===digest(projection)),"TRANSITION_REVIEW_WITHOUT_SUCCESSFUL_DISPATCH");
    const prior=this.latest.get(key),archive=await this.append("review-version",{key,origin,policy:POLICY,previousArchive:prior?.archive,dispatch,usageId:d.usage.id,review:unit.review,reviewHash:digest(unit.review),fingerprint:unit.fingerprint,projection,projectionHash:digest(projection),canonicalProof:proof(input,unit)});
    this.latest.set(key,{key,policy:POLICY,review:unit.review,reviewHash:digest(unit.review),fingerprint:unit.fingerprint,projection,proof:proof(input,unit),archive});this.addHash(key,digest(unit.review));this.pending.delete(key);this.dispatched.delete(key);
  }
  async beforeSemanticCall(input){await this.verifyArchives();await this.operation("dispatch",input);await this.observeInternal(input);const selected=this.semantic.selectSemanticReviewBatch(input);ensure(selected.length&&selected.every(u=>!u.review),"TRANSITION_NO_PENDING_UNITS");
    const units=selected.map(u=>({key:keyOf(u),fingerprint:u.fingerprint,projectionHash:digest(currentProjection(input,u))})),expected=expectedSemanticInput(input,selected);
    const archive=await this.append("dispatch",{units,expectedInput:expected,expectedInputSha256:digest(expected),newPolicy:POLICY});const id=archive.file;
    this.dispatches.set(id,{units,expected,request:null,usage:null});for(const u of units)this.dispatched.set(u.key,id);return id;
  }
  async request(id,raw){const d=this.dispatches.get(id);ensure(d&&!d.request,"TRANSITION_UNREGISTERED_REQUEST");const checked=validateSemanticRequest(raw,d.expected,this.target);await this.operation("request",null,{dispatch:id,proof:checked});await this.recordRequestProof(id,checked);return checked;}
  async recordRequestProof(id,checked){const d=this.dispatches.get(id);ensure(d&&!d.request&&checked.registeredInputSha256===digest(d.expected)&&checked.observedOriginalInputSha256===digest(d.expected)&&checked.semanticInputEqual===true&&checked.templateBytesEqual===true,"TRANSITION_REQUEST_PROOF_INVALID");ensure(["registeredInputSha256","observedOriginalInputSha256","userMessageSha256","rawRequestSha256","parsedRequestSha256","systemSha256"].every(k=>/^[a-f0-9]{64}$/.test(checked[k]))&&Number.isSafeInteger(checked.rawRequestBytes)&&checked.rawRequestBytes>0,"TRANSITION_REQUEST_HASH_INVALID");d.request=checked;await this.append("request-proof",{dispatch:id,...checked});}
  async recordUsage(id,usage){await this.operation("usage",null,{dispatch:id,usage});const d=this.dispatches.get(id);ensure(d&&!d.usage&&usage.purpose==="research_v3_semantic_review"&&usage.model===this.target.adapterModelLabel&&["success","failed"].includes(usage.status)&&usage.estimatedCostUsd===null&&!([...this.dispatches.values()].some(other=>other.usage?.id===usage.id)),"TRANSITION_USAGE_INVALID");ensure(d.request||usage.status==="failed","TRANSITION_SUCCESS_WITHOUT_REQUEST");d.usage=jsonValue(usage);await this.append("usage-binding",{dispatch:id,usage});}
  summary(){return {historicalArchivedUnits:this.parentArchives.size,newPolicyReviewedUnits:[...this.latest.values()].filter(x=>x.policy===POLICY).length,pendingInvalidations:this.pending.size,dispatches:this.dispatches.size,requests:[...this.dispatches.values()].filter(d=>d.request).length,usageRows:[...this.dispatches.values()].filter(d=>d.usage).length,importApiCalls:0};}
  closure(){return {protocol:PROTOCOL,lineage:this.lineage,semanticModuleSha256:this.semanticSha256,policy:POLICY,oldPolicy:OLD_POLICY,files:Object.fromEntries(this.files),summary:this.summary(),latest:[...this.latest].map(([key,v])=>({key,policy:v.policy,archive:v.archive,reviewHash:v.reviewHash,fingerprint:v.fingerprint})),pending:[...this.pending].map(([key,v])=>({key,archive:v.archive,fingerprint:v.fingerprint})),uncommittedDispatchUnits:[...this.dispatched],finalInputSha256:digest(this.lastInput)};}
  async close(){await this.verifyArchives();const index=this.closure();ensure(!this.replayFiles,"TRANSITION_REPLAY_CANNOT_WRITE");await writeFile(path.join(this.directory,"audit-index.json"),JSON.stringify(index)+"\n",{flag:"wx"});return {file:"review-audits/audit-index.json",sha256:sha(JSON.stringify(index)+"\n"),summary:index.summary};}
}

export async function verifyTransitionLedger(directory,options,{closure,finalInput,newUsage,initialInput}){
  const index=await parse(path.join(directory,"audit-index.json"));ensure(sha(await readFile(path.join(directory,"audit-index.json"),"utf8"))===closure.sha256,"TRANSITION_CLOSURE_CHANGED");
  const names=await readdir(directory);ensure(same(names.sort(),[...Object.keys(index.files),"audit-index.json"].sort()),"TRANSITION_UNINDEXED_ARCHIVE");
  const audit=new PolicyTransitionAudit(directory,{...options,replayFiles:index.files}),operations=[];
  for(const name of Object.keys(index.files)){ensure(path.basename(name)===name&&sha(await readFile(path.join(directory,name),"utf8"))===index.files[name],"TRANSITION_LEDGER_FILE_CHANGED");if(/^\d+-operation-/.test(name))operations.push(await parse(path.join(directory,name)));}
  for(const op of operations){const input=op.input?await parse(path.join(directory,op.input.file)):null;if(op.input)ensure(index.files[op.input.file]===op.input.sha256,"TRANSITION_INPUT_LINK_CHANGED");
    if(op.method==="seed"){ensure(same(input,initialInput),"TRANSITION_SEED_INPUT_CHANGED");await audit.seed(input);}
    else if(op.method==="observe")await audit.observe(input);
    else if(op.method==="dispatch")await audit.beforeSemanticCall(input);
    else if(op.method==="request"){await audit.operation("request",null,{dispatch:op.dispatch,proof:op.proof});await audit.recordRequestProof(op.dispatch,op.proof);}
    else if(op.method==="usage")await audit.recordUsage(op.dispatch,op.usage);
    else ensure(false,"TRANSITION_UNKNOWN_OPERATION");
  }
  ensure(same(audit.closure(),index)&&same(audit.lastInput,finalInput)&&same(audit.summary(),closure.summary),"TRANSITION_LEDGER_REPLAY_MISMATCH");
  const recorded=[...audit.dispatches.values()].flatMap(d=>d.usage?[d.usage]:[]),actual=newUsage.filter(u=>u.purpose==="research_v3_semantic_review");
  ensure(same(recorded.slice().sort((a,b)=>a.id.localeCompare(b.id)),actual.slice().sort((a,b)=>a.id.localeCompare(b.id))),"TRANSITION_LEDGER_USAGE_MISMATCH");
  return {eventsReplayed:audit.sequence,filesVerified:audit.files.size,historicalApiCalls:0,sourcePolicyNotReusable:true,semanticAcceptance:false,...audit.summary()};
}
