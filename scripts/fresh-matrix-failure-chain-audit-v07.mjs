/** One-off local audit recorder. No credentials, prepare, database writes, or network calls. */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectFailureChain } from "./fresh-matrix-failure-chain-v07.mjs";
import { BATCH, REVIEWED } from "./fresh-matrix-failure-resume-v07.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const pins={consumer:["resume-failure-2026-10-15T06-31-53-787Z-92d6c756","2b1fcf898787cb070d3a7a228947d5e2893e8b4fa0f37217bf3930336634fe39"],developer:["resume-failure-2026-10-15T06-28-20-802Z-75910dc4","71012e79328b255285c6ec04cb24c474f145c51fb8fd17bcd9de4b460ef68b7d"],specific:["resume-failure-2026-10-15T06-31-58-273Z-e3156862","8823e03ba469e29bcd13ad0c31607f2118e6fca22d3aed5159f694c7a51d0571"],sparse:["resume-failure-2026-10-15T06-28-30-594Z-0b17c630","2f7e312b752f69150fab80ed2ce1973c105cdad4dbe019d68cec8942e1857716"]};
const helpers={"fresh-matrix-failure-chain-v07.mjs":"a15050a48aec66cf8e0c5c8a84e258f0ff126d660570d98516924151764d6374","fresh-matrix-late-response-v07.mjs":"63d48cb85e05080a10e876c113c1d164bf544065320760f8756e51f02c0c4aba","fresh-matrix-failure-lineage-v07.mjs":"527b9f6ad13fd0b5c9c0a751b3bbb2b0ba63b5a5776b0bd20b348aa96ef49817","fresh-matrix-terminal-summary-v07.mjs":"ff58e606b9ec30161f92805db51bba5ac2aa3f87838c25a2fb45f7519938b6fb","fresh-matrix-failure-resume-v07.mjs":"ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8"};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
async function verify(){for(const[file,hash]of Object.entries(helpers))if(sha(await readFile(path.join(ROOT,"scripts",file)))!==hash)throw Error("CHAIN_AUDIT_HELPER_CHANGED");}
if(process.argv.length!==3||process.argv[2]!=="--inspect-only")throw Error("CHAIN_AUDIT_INSPECT_ONLY_REQUIRED");
await verify();
const directory=path.join(ROOT,"prisma/backups/verification/bench-v07",BATCH,"second-failure-inspection-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8));await mkdir(directory);
for(const[caseId,[execution,terminalSha256]]of Object.entries(pins)){
  await verify();const options={mode:"inspect",batch:BATCH,caseId,engine:3,execution,armSha256:REVIEWED[caseId].arm,terminalSha256};
  const inspected=await inspectFailureChain(options);await verify();
  const record={kind:"read_only_second_failure_checkpoint_audit_v1",at:new Date().toISOString(),options,helpers,checkpointSha256:inspected.checkpointSha256,checkpoint:inspected.checkpoint,databaseWrites:0,networkCalls:0,prepared:false,executed:false};
  const bytes=JSON.stringify(record,null,2)+"\n",file=path.join(directory,caseId+".json");await writeFile(file,bytes,{flag:"wx"});
  console.log(JSON.stringify({caseId,file,recordSha256:sha(bytes),checkpointSha256:inspected.checkpointSha256,databaseSha256:inspected.checkpoint.databaseSha256,counts:inspected.checkpoint.counts,lateRetryProof:!!inspected.checkpoint.lateRetryProof,databaseWrites:0,networkCalls:0}));
}
