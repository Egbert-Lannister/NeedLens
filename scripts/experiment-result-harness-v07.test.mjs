/** Loads the real frozen harness with authorization OFF; no parent, DB or network execution. */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp,rm,readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT,TARGET,treeDigest } from "./current-agent-acceptance-v07.mjs";
import { freezeExperimentHarness,experimentEnvironment } from "./experiment-result-acceptance-v07.mjs";
test("frozen bridge imports, real Vitest forks and model-only preload load without authorization",async()=>{
 const folder=await mkdtemp(path.join(tmpdir(),"n2c-experiment-load-"));
 try{
  const before=await freezeExperimentHarness(folder),log=path.join(folder,"network.jsonl");
  const env={...experimentEnvironment(process.env,{baseUrl:TARGET.endpoint,apiKey:"synthetic-offline-key-not-a-real-key"}),N2C_EXPERIMENT_AUTHORIZED:"0",N2C_EXPERIMENT_SNAPSHOT:ROOT,N2C_EXPERIMENT_NETWORK_POLICY:"model_only_v1",N2C_EXPERIMENT_NETWORK_LOG:log,NODE_OPTIONS:`--require ${JSON.stringify(path.join(folder,"harness/experiment-result-network-v07.cjs"))}`};
  const child=spawnSync(process.execPath,[path.join(ROOT,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(folder,"harness/experiment-result-acceptance-v07.config.ts")],{cwd:folder,env,encoding:"utf8",windowsHide:true,timeout:60000});
  const receipts=await readFile(log,"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e;});
  assert.equal(child.status,0,(child.stderr||child.stdout||child.error?.message)+receipts);assert.match(child.stdout,/1 skipped/);assert.equal(await treeDigest(folder,"harness"),before);
  const rows=receipts.trim()?receipts.trim().split("\n").map(JSON.parse):[];assert.ok(rows.every(r=>["ipc","child_process"].includes(r.kind)&&r.permitted));assert.equal(rows.filter(r=>r.code==="EXACT_VITEST_FORK_ALLOWED").length,1);
 }finally{const relative=path.relative(tmpdir(),folder);assert.ok(relative.startsWith("n2c-experiment-load-")&&!relative.includes(path.sep));await rm(folder,{recursive:true,force:true});}
});
