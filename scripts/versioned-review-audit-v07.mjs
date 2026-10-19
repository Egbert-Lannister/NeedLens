/** Narrow append-only review audit protocol. No database writes or model calls. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha } from "./continue-benchmark-v07.mjs";
export const SEMANTIC_SHA = "4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325";
export const POLICY = "2026-09-29-source-bound-v2";
const json = value => JSON.stringify(value);
const same = (a,b) => json(a) === json(b);
const fail = code => { throw Object.assign(Error(code), {code}); };
const prefix = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length <= b.length && a.every((v,i)=>same(v,b[i]));
export const unitKey = unit => `${unit.claim.id}:${unit.citationIndex}`;
export function assertAppendOnly(before, after, claimId) {
  if (!same(before.plan,after.plan) || !same(before.corrections || [],after.corrections || [])) fail("REVIEW_SCOPE_CHANGED");
  const old = before.claims.find(c=>c.id===claimId), current = after.claims.find(c=>c.id===claimId);
  if (!old || !current) fail("REVIEWED_CLAIM_REMOVED");
  const allowed = new Set(["semanticReview","citations","limitations","evidenceIds","independentKeys"]);
  const fixed = c => Object.fromEntries(Object.entries(c).filter(([key])=>!allowed.has(key)));
  if (!same(fixed(old),fixed(current))) fail("NON_APPEND_CLAIM_CHANGE");
  for (const field of ["citations","limitations","evidenceIds","independentKeys"]) if (!prefix(old[field] || [],current[field] || [])) fail("NON_APPEND_CLAIM_CHANGE");
  for (const citation of old.citations) {
    const a=before.evidence.find(e=>e.id===citation.evidenceId), b=after.evidence.find(e=>e.id===citation.evidenceId);
    if (!a || !b || !same(a,b)) fail("REVIEW_ORIGINAL_CHANGED");
  }
  return {citationsAdded:current.citations.length-old.citations.length, limitationsAdded:current.limitations.length-old.limitations.length};
}
/** Exact independently interpreted uN payload, with uN normalized; prompt/module pinned separately. */
export function unitProjection(input,unit) {
  const {claim,record,citationIndex}=unit, quote=claim.citations[citationIndex].quote, at=record.text.indexOf(quote);
  if(at<0) fail("QUOTE_NOT_ORIGINAL");
  return {semanticPolicyRevision:POLICY, objective:input.plan.objective,targetUsers:input.plan.targetUsers,
    hypothesis:input.plan.hypotheses.find(h=>h.id===claim.hypothesisId),market:{language:claim.language,region:claim.region},
    unit:{unitRef:"u0",originalUnverifiedStatement:claim.statement,originalProposedStance:claim.stance,originalClaimLimitations:claim.limitations,
      quote,before:record.text.slice(Math.max(0,at-600),at),after:record.text.slice(at+quote.length,at+quote.length+600),
      sourceContext:{title:record.title,url:record.url,sourceId:record.sourceId,kind:record.kind,originalOpening:record.text.slice(0,1400),openingIsPartial:record.text.length>1400,language:record.language,region:record.metadata?.marketVerified===true?record.market:undefined,publishedAt:record.publishedAt,retrievedAt:record.retrievedAt,completeness:record.completeness,method:record.method}},
    corrections:(input.corrections || []).flatMap(c=>c && typeof c==="object" && c.hypothesisId===claim.hypothesisId && (typeof c.evidenceId!=="string" || c.evidenceId===record.id)?[{unitRefs:["u0"],kind:c.kind,reason:c.reason}]:[])};
}
function proof(input,unit) {
  return structuredClone({plan:input.plan,corrections:input.corrections || [],claims:[unit.claim],evidence:input.evidence.filter(e=>unit.claim.citations.some(c=>c.evidenceId===e.id))});
}
export class VersionedReviewAudit {
  constructor(directory,semantic,lineage) { this.directory=directory;this.semantic=semantic;this.lineage=lineage;this.latest=new Map();this.pending=new Map();this.files=new Map();this.sequence=0;this.dispatched=new Map(); }
  async append(type,payload) {
    const event={protocol:"append-only-review-audit-v1",type,lineage:this.lineage,semanticModuleSha256:SEMANTIC_SHA,...payload};
    const bytes=json(event)+"\n", digest=sha(bytes), file=`${String(++this.sequence).padStart(5,"0")}-${type}-${digest.slice(0,16)}.json`;
    await writeFile(path.join(this.directory,file),bytes,{flag:"wx"});this.files.set(file,digest);return {file,sha256:digest};
  }
  async verifyArchives() { for(const [file,digest] of this.files) if(sha(await readFile(path.join(this.directory,file),"utf8"))!==digest) fail("REVIEW_ARCHIVE_CHANGED"); }
  async capture(input,unit,origin) {
    const key=unitKey(unit), projection=structuredClone(unitProjection(input,unit)), prior=this.latest.get(key), entry={key,review:structuredClone(unit.review),reviewHash:sha(json(unit.review)),fingerprint:unit.fingerprint,projection,projectionHash:sha(json(projection)),proof:proof(input,unit),origin};
    entry.archive=await this.append("review-version",{key,origin,previousArchive:prior?.archive,review:entry.review,reviewHash:entry.reviewHash,fingerprint:entry.fingerprint,projection:entry.projection,projectionHash:entry.projectionHash,canonicalProof:entry.proof});
    this.latest.set(key,entry);this.pending.delete(key);this.dispatched.delete(key);
  }
  async seed(ancestor,current) {
    await mkdir(this.directory,{recursive:false});
    const oldUnits=this.semantic.semanticReviewUnits(ancestor), units=this.semantic.semanticReviewUnits(current), originals=new Map(oldUnits.filter(u=>u.review).map(u=>[unitKey(u),u]));
    const valid=new Map(units.filter(u=>u.review).map(u=>[unitKey(u),u]));
    for(const claim of current.claims) for(const review of claim.semanticReview?.citations || []) {
      const key=`${claim.id}:${review.citationIndex}`, candidate=valid.get(key) || originals.get(key);
      if(originals.has(key) && !same(originals.get(key).review,review)) fail("ANCESTOR_REVIEW_CHANGED_WITHOUT_ARCHIVE");
      if(!candidate?.review || !same(candidate.review,review)) fail("MISSING_CANONICAL_REVIEW_INPUT");
      const input=valid.has(key)?current:ancestor;
      if(!valid.has(key)) assertAppendOnly(ancestor,current,claim.id);
      await this.capture(input,candidate,valid.has(key)?"source-current-valid":"r5-original-valid-proof");
    }
    for(const [key,unit] of originals) if(!this.latest.has(key)) fail("ANCESTOR_REVIEW_REMOVED");
    await this.observe(current);return this.summary();
  }
  async observe(input) {
    await this.verifyArchives();
    const units=this.semantic.semanticReviewUnits(input), indexed=new Map(units.map(u=>[unitKey(u),u]));
    for(const [key,prior] of this.latest) {
      const unit=indexed.get(key);if(!unit) fail("REVIEW_UNIT_UNAVAILABLE");
      const changes=assertAppendOnly(prior.proof,input,unit.claim.id), projectionHash=sha(json(unitProjection(input,unit)));
      if(changes.citationsAdded>0) {
        const oldClaim=prior.proof.claims[0], added=unit.claim.citations.slice(oldClaim.citations.length);
        if(added.some((c,i)=>oldClaim.citations.some(o=>o.evidenceId===c.evidenceId && o.quote===c.quote) || added.slice(0,i).some(o=>same(o,c)) || !indexed.has(`${unit.claim.id}:${oldClaim.citations.length+i}`))) fail("CITATION_APPEND_NOT_NEW_AUTHORIZED_QUOTE");
      }
      const actualUnitInputChanged=projectionHash!==prior.projectionHash;
      const coarseOnly=!actualUnitInputChanged && !unit.review && unit.fingerprint!==prior.fingerprint && changes.citationsAdded>0;
      if(actualUnitInputChanged || coarseOnly || this.pending.has(key)) {
        if(actualUnitInputChanged && !changes.limitationsAdded) fail("UNAUTHORIZED_REVIEW_INPUT_CHANGE");
        const pending=this.pending.get(key), changedPending=pending && (pending.projectionHash!==projectionHash || pending.fingerprint!==unit.fingerprint);
        if(changedPending && this.dispatched.has(key)) fail("PENDING_REVIEW_INPUT_CHANGED");
        if(changedPending) assertAppendOnly(pending.proof,input,unit.claim.id);
        if(!pending || changedPending) {
          const canonicalProof=proof(input,unit);
          const archive=await this.append("invalidation",{key,reason:actualUnitInputChanged?"append_only_limitations_changed_actual_unit_input":"coarse_claim_fingerprint_invalidated_by_citation_append",actualUnitInputChanged,redundantReReview:!actualUnitInputChanged,auditEventIsNotEvidence:true,reviewItselfAddsNoOriginalMaterial:true,interpretationDelta:"Existing engine rules evaluate changed roles; harness does not rewrite information gain",previousInvalidation:pending?.archive,previousArchive:prior.archive,oldReview:prior.review,oldReviewHash:prior.reviewHash,oldFingerprint:prior.fingerprint,newFingerprint:unit.fingerprint,oldProjectionHash:prior.projectionHash,newProjectionHash:projectionHash,newCanonicalProof:canonicalProof});
          this.pending.set(key,{projectionHash,fingerprint:unit.fingerprint,archive,proof:canonicalProof});
        }
        if(unit.review) {
          if(this.dispatched.get(key)?.projectionHash!==projectionHash || this.dispatched.get(key)?.fingerprint!==unit.fingerprint) fail("REVIEW_CHANGED_WITHOUT_AUTHORIZED_DISPATCH");
          await this.capture(input,unit,"authorized_append_only_rereview");
        }
      } else {
        if(!unit.review) fail("CACHE_GRANULARITY_MISMATCH");
        if(sha(json(unit.review))!==prior.reviewHash) fail("UNCHANGED_UNIT_REVIEW_OVERWRITTEN");
      }
    }
    for(const unit of units.filter(u=>u.review && !this.latest.has(unitKey(u)))) {
      const key=unitKey(unit), hash=sha(json(unitProjection(input,unit)));
      if(this.dispatched.get(key)?.projectionHash!==hash || this.dispatched.get(key)?.fingerprint!==unit.fingerprint) fail("NEW_REVIEW_WITHOUT_AUTHORIZED_DISPATCH");
      await this.capture(input,unit,"new_unit_review");
    }
    return this.summary();
  }
  async beforeSemanticCall(input) {
    await this.observe(input);const selected=this.semantic.selectSemanticReviewBatch(input);
    if(!selected.length) fail("NO_PENDING_SEMANTIC_UNITS");
    for(const unit of selected) {
      const key=unitKey(unit), hash=sha(json(unitProjection(input,unit)));
      if(unit.review || this.latest.has(key) && this.pending.get(key)?.projectionHash!==hash) fail("UNCHANGED_UNIT_REREVIEW_FORBIDDEN");
      this.dispatched.set(key,{projectionHash:hash,fingerprint:unit.fingerprint});
    }
    await this.append("dispatch",{units:selected.map(u=>({key:unitKey(u),...this.dispatched.get(unitKey(u)),reason:this.latest.has(unitKey(u))?"authorized_append_only_rereview":"new_unit"}))});
    return this.summary();
  }
  summary() { return {archivedReviewUnits:this.latest.size,pendingInvalidations:this.pending.size,writeOnceAuditFiles:this.files.size}; }
  async close() {
    let integrityVerified=true;try { await this.verifyArchives(); } catch { integrityVerified=false; }
    const index={protocol:"append-only-review-audit-v1",lineage:this.lineage,semanticModuleSha256:SEMANTIC_SHA,integrityVerified,files:Object.fromEntries(this.files),latest:[...this.latest].map(([key,value])=>({key,archive:value.archive,reviewHash:value.reviewHash,projectionHash:value.projectionHash,fingerprint:value.fingerprint})),pending:[...this.pending].map(([key,value])=>({key,archive:value.archive,projectionHash:value.projectionHash,fingerprint:value.fingerprint})),dispatched:Object.fromEntries(this.dispatched)};
    const bytes=json(index)+"\n";await writeFile(path.join(this.directory,"audit-index.json"),bytes,{flag:"wx"});return {integrityVerified,file:"review-audits/audit-index.json",sha256:sha(bytes)};
  }
}
