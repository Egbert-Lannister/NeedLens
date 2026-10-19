/** Read-only neutral packet for the three closed logical-step probes. No model calls. */
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {home,sha,fileHash,verifyProbeManifest,readProbeSource,verifyInheritedAudit} from "./probe-failed-unit-v07.mjs";
import {inspectDatabase} from "./continue-benchmark-v07.mjs";
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const parse=async file=>JSON.parse(await readFile(file,"utf8"));
const ensure=(ok,message)=>{if(!ok)throw Error(message);};
export function neutralUnit({id,kind,plan,claim,citation,record,review}) {
  ensure(citation.quote?.trim() && record.text.includes(citation.quote),"Quote must be an exact original substring");
  const hypothesis=plan.hypotheses.find(h=>h.id===claim.hypothesisId);
  ensure(hypothesis,"Registered hypothesis required");
  const {id:_id,...hypothesisFields}=hypothesis;void _id;
  return {id,kind,objective:plan.objective,targetUsers:plan.targetUsers,markets:plan.markets,hypothesis:hypothesisFields,
    original:{title:record.title,url:record.url,sourceId:record.sourceId,kind:record.kind,text:record.text,author:record.author,
      language:record.language,market:record.market,publishedAt:record.publishedAt,retrievedAt:record.retrievedAt,
      completeness:record.completeness,method:record.method,languageVerified:record.metadata?.languageVerified,marketVerified:record.metadata?.marketVerified},
    quote:citation.quote,claim:{statement:claim.statement,stance:claim.stance,limitations:claim.limitations,language:claim.language,region:claim.region},
    ...(review?{review:{audienceFit:review.audienceFit,grounding:review.grounding,role:review.role,groundedStatement:review.groundedStatement,reason:review.reason,limitations:review.limitations}}:{})};
}
export async function prepareProbeReview() {
  const folder=path.join(home,"model-unit-probe-20260929-gpt55-r1"),manifest=await parse(path.join(folder,"manifest.json")),children=await parse(path.join(folder,"child-results.json"));
  await verifyProbeManifest(manifest);ensure(children.results.length===manifest.arms.length && children.results.every(r=>r.exitCode===0),"All probe children must be closed and successful");
  const units=[],fingerprints=[];
  for(const arm of manifest.arms) {
    const output=path.join(folder,arm.directory),database=path.join(output,"research.db"),metrics=await parse(path.join(output,"metrics.json")),proof=await parse(path.join(output,"logical-output-proof.json")),initial=await parse(path.join(output,"logical-input-proof.json")),final=await parse(path.join(output,"final-checkpoint.json"));
    ensure(metrics.status==="protocol_step_passed_not_semantic_acceptance" && metrics.logicalAdvances===1 && !metrics.failure,"Successful single-step metrics required");
    ensure(equal(proof.beforeSelection,initial.selection) && equal(final,inspectDatabase(database)),"Probe input or final database changed");
    const source=await readProbeSource(arm.caseId,arm.sourceHashes);await verifyInheritedAudit(output,arm,source);
    const paths=["research.db","metrics.json","logical-input-proof.json","logical-output-proof.json","final-checkpoint.json"].map(f=>path.join(output,f));
    const before=await Promise.all(paths.map(fileHash));
    const db=new DatabaseSync(database,{readOnly:true});
    try {
      const plan=JSON.parse(db.prepare("SELECT data FROM ResearchPlan ORDER BY version DESC LIMIT 1").get().data);
      const records=new Map(db.prepare("SELECT id,data FROM ResearchEvidence").all().map(row=>[row.id,JSON.parse(row.data)]));
      const claims=new Map(db.prepare("SELECT id,data FROM ResearchClaimV3").all().map(row=>[row.id,{...JSON.parse(row.data),id:row.id}]));
      if(metrics.purpose==="research_v3_semantic_review") {
        for(const selected of initial.selection.selected) {
          const at=selected.key.lastIndexOf(":"),claim=claims.get(selected.key.slice(0,at)),index=Number(selected.key.slice(at+1)),citation=claim?.citations[index],review=claim?.semanticReview?.citations.find(r=>r.citationIndex===index);
          ensure(citation && review && claim.semanticReview.fingerprint===selected.fingerprint,"Selected review missing or fingerprint changed");
          units.push(neutralUnit({id:`u${units.length+1}`,kind:"citation_interpretation",plan,claim,citation,record:records.get(citation.evidenceId),review}));
        }
      } else {
        const parent=new DatabaseSync(path.join(source.directory,"research.db"),{readOnly:true});
        try {
          for(const changed of proof.newOrChangedClaims) {
            const claim=claims.get(changed.id);ensure(equal(claim,changed),"Changed claim differs from saved proof");
            const old=parent.prepare("SELECT data FROM ResearchClaimV3 WHERE id=?").get(claim.id),oldClaim=old?JSON.parse(old.data):null;
            for(const citation of claim.citations.filter(c=>!oldClaim?.citations.some(o=>o.evidenceId===c.evidenceId && o.quote===c.quote)))
              units.push(neutralUnit({id:`u${units.length+1}`,kind:"extracted_claim_not_yet_semantically_reviewed",plan,claim,citation,record:records.get(citation.evidenceId)}));
          }
        } finally {parent.close();}
      }
    } finally {db.close();}
    ensure(equal(before,await Promise.all(paths.map(fileHash))),"Probe artifacts changed during neutral preparation");fingerprints.push(...before);
  }
  ensure(units.length>0,"No generated content available for review");
  const opaqueId=sha(JSON.stringify(fingerprints)).slice(0,24),packet={opaqueId,scope:"Fixed new-content slice only. Original records are complete saved texts, not a current source-site verification. Do not infer run completion or global semantic accuracy. Citation interpretations and extracted claims are different stages.",units};
  const destination=path.join(home,"blind-review-20260929",`probe-${opaqueId}.json`);await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,JSON.stringify(packet,null,2)+"\n",{flag:"wx"});
  return {path:destination,opaqueId,units:units.length,packetSha256:await fileHash(destination)};
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if(process.argv.length!==2)throw Error("No runtime arguments accepted");
  console.log(JSON.stringify(await prepareProbeReview()));
}
