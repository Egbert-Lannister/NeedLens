/* eslint-disable @typescript-eslint/no-explicit-any -- Fixtures deliberately mutate contract shapes and import a hash-pinned historical runtime. */
import {describe,it,expect,vi} from "vitest";
import {mkdtemp,rm,readFile,copyFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {root,assertDiskCapacity,sameExecutionTarget,closedSourceChild,readActiveParentChildren,fieldControllerInput,assertFieldControllerSelection,recordFieldChildLaunch,assertFieldSource,readFieldSource,captureStored,assertSavedReviewCache,FieldRepairAudit,fieldLineage,seedExecution,verifyFieldLedger,sha,fileHash} from "./field-repair-continuation-v07.mjs";
import {SEMANTIC_SHA,POLICY} from "./versioned-review-audit-v07.mjs";

describe("field repair continuation offline contract",()=>{
  it("locks only its closed child entry, not sibling outcomes or unfinished entries",()=>{
    const child={caseId:"consumer",exitCode:1},before={kind:"passed_probe_full_continuation",results:[child]},after={...before,results:[child,{caseId:"specific",exitCode:0},{caseId:"sparse",exitCode:1}]};
    expect(sha(JSON.stringify(closedSourceChild(before,"consumer")))).toBe(sha(JSON.stringify(closedSourceChild(after,"consumer"))));
    expect(()=>closedSourceChild({...before,results:[child,child]},"consumer")).toThrow();expect(()=>closedSourceChild({...before,results:[{...child,exitCode:0}]},"consumer")).toThrow();expect(()=>closedSourceChild({...before,results:[]},"consumer")).toThrow();
  });
  it("retries only transient JSON truncation, at most three reads with 100 ms gaps",async()=>{
    const good=JSON.stringify({kind:"passed_probe_full_continuation",results:[{caseId:"consumer",exitCode:1}]}),readText=vi.fn().mockResolvedValueOnce("").mockResolvedValueOnce('{"kind":').mockResolvedValueOnce(good),wait=vi.fn().mockResolvedValue(undefined);
    expect((await readActiveParentChildren({readText,wait})).results).toHaveLength(1);expect(readText).toHaveBeenCalledTimes(3);expect(wait.mock.calls).toEqual([[100],[100]]);
    const invalid=vi.fn().mockResolvedValue("{");await expect(readActiveParentChildren({readText:invalid,wait:vi.fn().mockResolvedValue(undefined)})).rejects.toBeInstanceOf(SyntaxError);expect(invalid).toHaveBeenCalledTimes(3);
    const denied=vi.fn().mockRejectedValue(Object.assign(Error("denied"),{code:"EACCES"})),noWait=vi.fn();await expect(readActiveParentChildren({readText:denied,wait:noWait})).rejects.toMatchObject({code:"EACCES"});expect(denied).toHaveBeenCalledTimes(1);expect(noWait).not.toHaveBeenCalled();
  });
  it("controller equality rejects both input order drift and selected fingerprint drift",()=>{
    const a={claims:[{id:"z"},{id:"a"}]},b={claims:[{id:"a"},{id:"z"}]},semantic={selectSemanticReviewBatch:(input:any)=>[{claim:input.claims[0],citationIndex:0,fingerprint:"stable"}]};
    expect(()=>assertFieldControllerSelection(a,structuredClone(a),semantic)).not.toThrow();expect(()=>assertFieldControllerSelection(a,b,semantic)).toThrow("FIELD_CONTROLLER_INPUT_ORDER_MISMATCH");
    let calls=0;expect(()=>assertFieldControllerSelection(a,structuredClone(a),{selectSemanticReviewBatch:()=>[{claim:{id:"z"},citationIndex:0,fingerprint:`drift-${calls++}`}]})).toThrow("FIELD_CONTROLLER_SELECTION_MISMATCH");
  });
  it("Prisma reconstruction uses controller queries without extra ID tie-breakers",async()=>{
    const db={validationRun:{findUniqueOrThrow:vi.fn().mockResolvedValue({id:"r",researchState:'{"revision":1}'})},researchPlan:{findFirstOrThrow:vi.fn().mockResolvedValue({data:'{"hypotheses":[]}'})},researchEvidence:{findMany:vi.fn().mockResolvedValue([{id:"z"},{id:"a"}])},researchClaimV3:{findMany:vi.fn().mockResolvedValue([{id:"z",data:"{}"},{id:"a",data:"{}"}])}},modules={evidence:{readEvidence:(rows:any)=>rows},types:{isExcluded:()=>false}};
    const input=await fieldControllerInput(db,"r",modules),scope={runId:"r",revision:1};expect(input.claims.map((c:any)=>c.id)).toEqual(["z","a"]);expect(input.evidence.map((e:any)=>e.id)).toEqual(["z","a"]);
    expect(db.researchEvidence.findMany).toHaveBeenCalledWith({where:scope});expect(db.researchClaimV3.findMany).toHaveBeenCalledWith({where:scope,orderBy:{createdAt:"asc"}});expect(db.researchPlan.findFirstOrThrow).toHaveBeenCalledWith({where:scope,orderBy:{version:"desc"}});
  });
  it("spawn failure records only safe failure metadata and still verifies source/runtime",async()=>{
    const temp=await mkdtemp(path.join(os.tmpdir(),"n2c-field-launch-"));
    try{const verify=vi.fn().mockResolvedValue(undefined);await expect(recordFieldChildLaunch(temp,{caseId:"consumer"},async()=>{throw Object.assign(Error("private launch secret"),{code:"EACCES"});},verify)).rejects.toThrow("FIELD_CHILD_LAUNCH_FAILED");const bytes=await readFile(path.join(temp,"child-results.json"),"utf8"),result=JSON.parse(bytes);expect(result.results).toEqual([{caseId:"consumer",exitCode:null,launchFailure:{code:"EACCES"}}]);expect(bytes).not.toContain("secret");expect(verify).toHaveBeenCalledTimes(1);}
    finally{if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("UNSAFE_TEMP_CLEANUP");await rm(temp,{recursive:true,force:true});}
  });
  it("closed child outcome survives a later runtime verification failure",async()=>{
    const temp=await mkdtemp(path.join(os.tmpdir(),"n2c-field-closed-"));
    try{await expect(recordFieldChildLaunch(temp,{caseId:"consumer"},async()=>1,async()=>{throw Error("runtime changed");})).rejects.toThrow("runtime changed");expect(JSON.parse(await readFile(path.join(temp,"child-results.json"),"utf8")).results).toEqual([{caseId:"consumer",exitCode:1}]);}
    finally{if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("UNSAFE_TEMP_CLEANUP");await rm(temp,{recursive:true,force:true});}
  });
  it("requires one GiB before preparing or launching, without imposing a total research budget",()=>{
    expect(()=>assertDiskCapacity(1073741824n)).not.toThrow();expect(()=>assertDiskCapacity(1073741823n)).toThrow("FIELD_REPAIR_REQUIRES_ONE_GIB_FREE");
  });
  it("preserves actual execution endpoint/model without comparing historical annotation labels",()=>{
    const target={endpoint:"https://sytokens.cn/v1",adapter:"openai_compatible",gatewayDeclaredModel:"gpt-5.5",adapterModelLabel:"openai/gpt-5.5",selectionAuthority:"original"};
    expect(sameExecutionTarget(target,{...target,selectionAuthority:"diagnostic"})).toBe(true);expect(sameExecutionTarget(target,{...target,gatewayDeclaredModel:"other"})).toBe(false);expect(sameExecutionTarget(target,{...target,endpoint:"https://elsewhere/v1"})).toBe(false);
  });
  it("rejects registration or checkpoint changes before any model call",()=>{
    const checkpoint={run:{status:"failed",stage:"evaluating",engineVersion:3,revision:1,serverAdvance:0,leaseToken:null,leaseUntil:null,purged:false},approvedPlans:1,taskStatuses:{}},metrics={caseId:"consumer",kind:"passed_probe_full_continuation",status:"failed_not_accepted",stage:"evaluating",runStatus:"failed",model:"openai/gpt-5.5",gatewayDeclaredModel:"gpt-5.5"},value={caseId:"consumer",metrics,expectedFinal:checkpoint,current:checkpoint,child:{caseId:"consumer",exitCode:1}};
    expect(()=>assertFieldSource(value)).not.toThrow();for(const mutate of [(v:any)=>v.caseId="specific",(v:any)=>v.child.exitCode=0,(v:any)=>v.metrics.integrityFailure={code:"bad"},(v:any)=>v.current.run.leaseToken="held",(v:any)=>v.current.taskStatuses.pending=1,(v:any)=>v.current.run.stage="analyzing"]){const changed=structuredClone(value);mutate(changed);expect(()=>assertFieldSource(changed)).toThrow();}
  });
  it("verifies actual closed consumer and seeds all 127 valid reviews with zero API calls",async()=>{
    const blocked=vi.spyOn(globalThis,"fetch").mockImplementation(async()=>{throw Error("OFFLINE_NETWORK_FORBIDDEN");});let temp:string|undefined;
    try {
      const source=await readFieldSource("consumer"),beforeHash=await fileHash(source.database),modules={evidence:await vi.importActual<any>(path.join(source.parentSourceRoot,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(source.parentSourceRoot,"src/lib/research/v3/claims.ts")),semantic:await vi.importActual<any>(path.join(source.parentSourceRoot,"src/lib/research/v3/semantic-review.ts")),types:await vi.importActual<any>(path.join(source.parentSourceRoot,"src/lib/research/v3/types.ts"))};
      const stored=captureStored(source.database,modules),selected=modules.semantic.selectSemanticReviewBatch(stored.input),cache=assertSavedReviewCache(source.checkpoint,stored.units,selected);
      expect(cache.retainedValidUnits).toBe(127);expect(cache.pendingUnits).toBe(0);expect(selected).toHaveLength(0);expect(stored.selection.selected).toHaveLength(0);
      temp=await mkdtemp(path.join(os.tmpdir(),"n2c-field-seed-"));const clone=path.join(temp,"controller-query.db");await copyFile(source.database,clone);
      const client=await vi.importActual<{PrismaClient:new(options:any)=>any}>(path.join(root,"node_modules/@prisma/client/default.js")),queryDb=new client.PrismaClient({datasourceUrl:`file:${clone.replaceAll("\\","/")}`});
      try{assertFieldControllerSelection(stored.input,await fieldControllerInput(queryDb,source.checkpoint.run.id,modules),modules.semantic);}finally{await queryDb.$disconnect();}
      expect(await fileHash(clone)).toBe(beforeHash);
      const directory=path.join(temp,"review-audits"),manifest={batch:"offline-field-seed",caseId:"consumer",sourceHashes:source.hashes,target:source.target};
      const audit=new FieldRepairAudit(directory,modules.semantic,fieldLineage(manifest),seedExecution(manifest));await audit.seed(stored.input,stored.input);
      const seedProof={...cache,seedFiles:audit.files.size,selectedUnits:0,apiCallsBySeed:0,semanticModuleSha256:SEMANTIC_SHA,semanticPolicy:POLICY,parentSourceHashes:source.hashes,files:Object.fromEntries(audit.files)};
      expect(audit.files.size).toBe(127);const closure=await audit.close(),verified=await verifyFieldLedger(directory,manifest,source.checkpoint,source.checkpoint,closure,audit.summary(),seedProof);
      expect(verified.historicalSeedApiCalls).toBe(0);expect(verified.dispatchEvents).toBe(0);expect(verified.allArchiveHashesVerified).toBe(true);
      for(const name of audit.files.keys()){const event=JSON.parse(await readFile(path.join(directory,name),"utf8"));expect(event.origin).toBe("source-current-valid");expect(event.execution.apiCallsBySeed).toBe(0);}
      await expect(verifyFieldLedger(directory,manifest,source.checkpoint,source.checkpoint,closure,audit.summary(),{...seedProof,apiCallsBySeed:1})).rejects.toThrow();
      await expect(verifyFieldLedger(directory,{...manifest,batch:"forged"},source.checkpoint,source.checkpoint,closure,audit.summary(),seedProof)).rejects.toThrow();
      expect(await fileHash(source.database)).toBe(beforeHash);expect(blocked).not.toHaveBeenCalled();
      console.log("FIELD_OFFLINE_SEED",JSON.stringify({caseId:"consumer",retainedValidReviews:127,newApiCalls:0,parentDatabaseUnchanged:true,parentClosedChildHash:source.hashes.closedChildEntry}));
    }finally{blocked.mockRestore();if(temp){if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error("UNSAFE_TEMP_CLEANUP");await rm(temp,{recursive:true,force:true});}}
  });
});
