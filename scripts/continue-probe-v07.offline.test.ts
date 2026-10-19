import {describe,it,expect,vi,afterEach} from "vitest";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {readPassedProbe,captureStored,verifyProbeTransition,verifyImportedProvenance,SOURCE_BATCH,root,sha} from "./continue-probe-v07.mjs";
import {InheritedProbeAudit,importPassedProbe} from "./inherit-probe-audit-v07.mjs";
import {verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {targetConfig,bindClientTransport,fileHash} from "./continue-benchmark-v07.mjs";
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0)){if(!path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("UNSAFE_TEMP_CLEANUP");await rm(dir,{recursive:true,force:true});}});
async function modulesAt(source:string){return {evidence:await vi.importActual<any>(path.join(source,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(source,"src/lib/research/v3/claims.ts")),semantic:await vi.importActual<any>(path.join(source,"src/lib/research/v3/semantic-review.ts")),types:await vi.importActual<any>(path.join(source,"src/lib/research/v3/types.ts"))};}
describe("passed probe full continuation offline",()=>{
  it.each(["consumer","specific","sparse"])("imports actual %s successful probe without a model call or source write",async(caseId)=>{
    const blocked=vi.spyOn(globalThis,"fetch").mockImplementation(async()=>{throw Error("OFFLINE_NETWORK_FORBIDDEN");});
    try {
      const source=await readPassedProbe(caseId),modules=await modulesAt(source.sourceRoot),before=captureStored(path.join(source.parent.directory,"research.db"),modules),after=captureStored(path.join(source.directory,"research.db"),modules);verifyProbeTransition(source,before,after);
      const dir=await mkdtemp(path.join(os.tmpdir(),"n2c-inherited-probe-"));dirs.push(dir);
      const liveExecution={kind:"live_continuation",batch:"offline-only",caseId,model:"openai/gpt-5.5",sourceProbeBatch:SOURCE_BATCH};
      const audit=await InheritedProbeAudit.restore({parentDirectory:path.join(source.directory,"inherited-review-audits"),directory:path.join(dir,"review-audits"),parentOptions:source.parent.auditOptions,semantic:modules.semantic,execution:liveExecution,parentIndexDestination:path.join(dir,"parent-audit-index.json")});
      const base={audit,beforeInput:before.input,afterInput:after.input,probeInputProof:source.inputProof,probeOutputProof:source.outputProof,probeDispatches:source.dispatches,probeUsage:source.newUsage,probeHashes:source.hashes,probeBatch:SOURCE_BATCH,caseId,bridgeFile:path.join(dir,"probe-import.json"),liveExecution};
      const bridge=await importPassedProbe(base);expect(bridge.apiCallsByThisImport).toBe(0);expect(audit.lineage).toEqual(source.parent.auditOptions.lineage);
      expect(blocked).not.toHaveBeenCalled();expect(source.newUsage).toHaveLength(1);
      // Completed probe units are not next again; saved exact original review bytes survive.
      const selected=new Set(modules.semantic.selectSemanticReviewBatch(after.input).map((u:any)=>`${u.claim.id}:${u.citationIndex}`));
      if(before.selection.purpose==="research_v3_semantic_review")for(const item of before.selection.selected){expect(selected.has(item.key)).toBe(false);expect(audit.latest.get(item.key).review.model).toBe("openai/gpt-5.5");expect(audit.latest.get(item.key).review).toEqual(after.units.find((u:any)=>`${u.claim.id}:${u.citationIndex}`===item.key).review);}
      else for(const item of before.selection.selected)expect(after.selection.selected.map((s:any)=>s.key)).not.toContain(item.key);
      // The input/output proof cannot be replaced by an arbitrary changed claim.
      const changed=structuredClone(after);changed.input.claims[0].statement+=" tampered";expect(()=>verifyProbeTransition(source,before,changed)).toThrow();
      const valid=after.units.find((u:any)=>u.review);if(valid){const bad=structuredClone(after.input);bad.claims.find((c:any)=>c.id===valid.claim.id).semanticReview.citations.find((r:any)=>r.citationIndex===valid.citationIndex).model="tampered";await expect(audit.observe(bad)).rejects.toThrow();}
      const closure=await audit.close(),result=await verifyAuditLedger(path.join(dir,"review-audits"),{...source.parent.auditOptions,closure,finalReviews:source.checkpoint.retainedReviews,expectedSummary:audit.summary()});expect(result.allArchiveHashesVerified).toBe(true);expect(await verifyImportedProvenance(dir,source,bridge,closure)).toMatchObject({importedCalls:0,ancestorPrefixVerified:true});
      // Import metadata is itself immutable and cannot claim a different parent.
      await expect(verifyImportedProvenance(dir,source,{...bridge,probeBatch:"other"},closure)).rejects.toThrow();
      const parentIndex=JSON.parse(await readFile(path.join(dir,"parent-audit-index.json"),"utf8"));for(const [file,hash] of Object.entries(parentIndex.files))expect(await fileHash(path.join(dir,"review-audits",file))).toBe(hash);
      await readPassedProbe(caseId,source.hashes);console.log("OFFLINE_PROBE_IMPORT",JSON.stringify({caseId,sourceUnchanged:true,probeCalls:1,importCalls:0,archivedUnits:audit.summary().archivedReviewUnits,pending:audit.summary().pendingInvalidations,importEventRange:bridge.events}));
      await expect(importPassedProbe({...base,probeUsage:[...source.newUsage,...source.newUsage]})).rejects.toThrow("PROBE_IMPORT_USAGE_MISMATCH");
    }finally{blocked.mockRestore();}
  });
  it("rejects unregistered case before reading or cloning any database",async()=>{await expect(readPassedProbe("developer")).rejects.toThrow("UNREGISTERED_PASSED_PROBE");});
  it("real installed SDK fake transport preserves model/endpoint/redirect/secret guard",async()=>{
    const require=createRequire(path.join(root,"package.json")),OpenAI=require("openai"),client=new OpenAI({apiKey:"fake-offline-key",baseURL:"https://sytokens.cn/v1",maxRetries:0}),target=targetConfig("https://sytokens.cn/v1","gpt-5.5");
    const transport=vi.fn(async(url:any,init:any)=>{expect(String(url)).toBe("https://sytokens.cn/v1/chat/completions");expect(init.redirect).toBe("error");expect(new Headers(init.headers).has("content-length")).toBe(false);expect(JSON.parse(init.body).model).toBe("gpt-5.5");return new Response(JSON.stringify({id:"offline",object:"chat.completion",created:0,model:"gpt-5.5",choices:[{index:0,message:{role:"assistant",content:'{"ok":true}'},finish_reason:"stop"}]}),{status:200,headers:{"content-type":"application/json"}});});
    const config=bindClientTransport({client,provider:"openai",model:"gpt-5.5",label:"openai/gpt-5.5"},target,transport,()=>{},["fake-source-secret"]);await config.client.chat.completions.create({model:"gpt-5.5",messages:[{role:"user",content:"no secret"}]});expect(transport).toHaveBeenCalledTimes(1);await expect(config.client.chat.completions.create({model:"gpt-5.5",messages:[{role:"user",content:"fake-source-secret"}]})).rejects.toThrow();expect(transport).toHaveBeenCalledTimes(1);
  });
});
