/** Offline only; no prepare, credential read, real source request or business DB. */
import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {spawnSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {ROOT} from "./current-agent-acceptance-v07.mjs";
import {probeArguments,HELPERS,runProbeChild} from "./zhihu-official-probe-v07.mjs";
import {zhihuProbeEnvironment,ZHIHU_PROFILE} from "./zhihu-source-profile-v07.mjs";
const batch="zhihu-official-20261005-r1",pin="a".repeat(64);
test("new probe requires exact mode, new batch, pins and explicit source-only execution",()=>{
 assert.equal(probeArguments(["--prepare",`--batch=${batch}`,`--source-sha=${pin}`]).mode,"prepare");
 assert.equal(probeArguments(["--inspect",`--batch=${batch}`,`--expected-manifest-sha=${pin}`]).mode,"inspect");
 assert.equal(probeArguments(["--step","--execute-authorized",`--batch=${batch}`,`--expected-manifest-sha=${pin}`]).mode,"step");
 for(const args of[["--step",`--batch=${batch}`,`--expected-manifest-sha=${pin}`],["--prepare","--execute-authorized",`--batch=${batch}`,`--source-sha=${pin}`],["--inspect","--inspect",`--batch=${batch}`,`--expected-manifest-sha=${pin}`],["--prepare","--batch=current-production-20261005-r1",`--source-sha=${pin}`],["--prepare",`--batch=${batch}`,`--source-sha=${pin}`,"--model=gpt-6-luna"]])assert.throws(()=>probeArguments(args));
});
test("helper closure covers all relative JS/TS runtime imports and Vite does not load root env",async()=>{
 const files=new Set(HELPERS);
 for(const name of files){const text=await readFile(path.join(ROOT,"scripts",name),"utf8");for(const match of text.matchAll(/(?:from\s*|import\s*\(\s*)["']\.\/([^"']+\.(?:mjs|cjs|ts))["']/g))assert.ok(files.has(match[1]),`${name} -> ${match[1]} must be pinned`);}
 const config=await readFile(path.join(ROOT,"scripts/zhihu-official-probe-v07.config.ts"),"utf8");assert.match(config,/envDir:false/);assert.match(config,/pool:"forks"/);
});
test("child registration closes cleanly and failed registration kills only the newly returned child",async()=>{
 for(const fail of[false,true]){let killed=0,registered;const child=new EventEmitter();child.pid=1234;child.kill=()=>{killed++;setImmediate(()=>child.emit("close",null,"SIGTERM"));};
  const pending=runProbeChild({},{spawnImpl:()=>child,register:async record=>{registered=record;if(fail)throw Object.assign(Error("disk failure"),{code:"ZHIHU_TEST_REGISTRATION_FAILED"});setImmediate(()=>child.emit("close",0,null));}});
  const result=await pending;assert.equal(registered.pid,1234);assert.equal(killed,fail?1:0);assert.equal(Boolean(result.error),fail);
 }
});
test("actual Vitest probe loads with authorization OFF, without root dotenv or credentials",()=>{
 const {env}=zhihuProbeEnvironment(process.env,{ZHIHU_ACCESS_SECRET:"synthetic-offline-only-key"},ZHIHU_PROFILE);delete env.ZHIHU_ACCESS_SECRET;
 const child=spawnSync(process.execPath,[path.join(ROOT,"node_modules/vitest/vitest.mjs"),"run","--config",path.join(ROOT,"scripts/zhihu-official-probe-v07.config.ts")],{cwd:ROOT,windowsHide:true,env:{...env,N2C_ZHIHU_PROBE_AUTHORIZED:"0"},encoding:"utf8",timeout:60000});
 assert.equal(child.status,0,child.stderr||child.stdout||child.error?.message);assert.match(child.stdout,/1 skipped/);
});
