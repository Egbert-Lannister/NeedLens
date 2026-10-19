/** Independent closed-ledger replay. Never imported by the frozen worker.
 * Keep the original state machine, but replace repeated disk-prefix scans with
 * checks against a sealed hash index. Original bytes are checked at every read;
 * complete inventories and hashes are checked before and after replay.
 * This proves a fixed closed artifact set, not continuous filesystem monitoring.
 */
import {readFile,readdir,lstat} from "node:fs/promises";
import path from "node:path";
import {PolicyTransitionAudit,ensure,same} from "./policy-transition-review-audit-v07.mjs";
import {sha} from "./continue-benchmark-v07.mjs";

export const READONLY_REPLAY_PROTOCOL="closed-ledger-immutable-index-replay-v1";
const validHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const digest=value=>sha(JSON.stringify(value));
function freeze(value){if(value&&typeof value==="object"){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
function validName(name){return typeof name==="string"&&path.basename(name)===name&&/^[a-zA-Z0-9-]+\.json$/.test(name)&&name!=="audit-index.json";}

export async function verifyTransitionLedgerReadOnly(directory,options,{closure,finalInput,newUsage,initialInput}){
  ensure(validHash(closure?.sha256),"READONLY_LEDGER_CLOSURE_HASH_INVALID");
  const io={protocol:READONLY_REPLAY_PROTOCOL,fileReads:0,bytesRead:0,maximumFileBytes:0,fullHashScans:0,prefixChecks:0,checkpointBodyCacheEntries:0};
  // No growing collection of checkpoint bodies: only the current input, original
  // state-machine state and small request-proof projection survive an iteration.
  async function bytes(name,expected){
    const file=path.join(directory,name),info=await lstat(file);
    ensure(info.isFile()&&!info.isSymbolicLink(),"READONLY_LEDGER_NONREGULAR_FILE");
    const value=await readFile(file);io.fileReads++;io.bytesRead+=value.length;io.maximumFileBytes=Math.max(io.maximumFileBytes,value.length);
    ensure(sha(value)===expected,"READONLY_LEDGER_FILE_CHANGED");return value;
  }
  const indexBytes=await bytes("audit-index.json",closure.sha256),index=freeze(JSON.parse(indexBytes.toString("utf8")));
  ensure(index.files&&typeof index.files==="object"&&!Array.isArray(index.files),"READONLY_LEDGER_INDEX_INVALID");
  const entries=Object.entries(index.files);
  ensure(entries.every(([name,hash])=>validName(name)&&validHash(hash)),"READONLY_LEDGER_INDEX_PATH_INVALID");
  const hashes=new Map(entries),allNames=[...hashes.keys(),"audit-index.json"].sort();
  async function inventory(){
    const entries=await readdir(directory,{withFileTypes:true});
    ensure(entries.every(e=>e.isFile()&&!e.isSymbolicLink())&&same(entries.map(e=>e.name).sort(),allNames),"READONLY_LEDGER_INVENTORY_CHANGED");
  }
  async function fullScan(){
    await inventory();await bytes("audit-index.json",closure.sha256);
    for(const [name,hash]of hashes)await bytes(name,hash);
    await inventory();io.fullHashScans++;
  }
  async function json(name){ensure(hashes.has(name),"READONLY_LEDGER_INPUT_NOT_INDEXED");return JSON.parse((await bytes(name,hashes.get(name))).toString("utf8"));}
  await fullScan();
  const events=[];
  class ClosedReplay extends PolicyTransitionAudit{
    async put(name,value){
      const generated=JSON.stringify(value)+"\n",hash=sha(generated);
      ensure(hashes.get(name)===hash,"READONLY_LEDGER_GENERATED_EVENT_CHANGED");
      if(this.files.has(name)){ensure(this.files.get(name)===hash,"TRANSITION_ARCHIVE_COLLISION");return {file:name,sha256:hash};}
      // Exact canonical bytes, not merely semantic JSON equality. Each newly
      // generated file is checked once; repeated references use the sealed hash.
      ensure((await bytes(name,hash)).equals(Buffer.from(generated,"utf8")),"READONLY_LEDGER_GENERATED_BYTES_CHANGED");
      this.files.set(name,hash);
      if(value.type==="dispatch"||value.type==="request-proof")events.push({...JSON.parse(generated),file:name});
      return {file:name,sha256:hash};
    }
    async verifyArchives(){
      // The only writer to this map is put(), which has proved exact original
      // bytes. This preserves each prefix check without re-reading that prefix.
      for(const [name,hash]of this.files)ensure(hashes.get(name)===hash,"READONLY_LEDGER_PREFIX_CHANGED");
      io.prefixChecks++;
    }
  }
  const audit=new ClosedReplay(directory,{...options,replayFiles:index.files});
  for(const [name]of entries){
    if(!/^\d+-operation-/.test(name))continue;
    const op=await json(name);
    if(op.input)ensure(validName(op.input.file)&&hashes.get(op.input.file)===op.input.sha256,"TRANSITION_INPUT_LINK_CHANGED");
    const input=op.input?await json(op.input.file):null;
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
  await fullScan();
  return {audit:{eventsReplayed:audit.sequence,filesVerified:audit.files.size,historicalApiCalls:0,sourcePolicyNotReusable:true,semanticAcceptance:false,...audit.summary()},index,events,io:{...io,indexedFiles:hashes.size,retainedRequestProofEvents:events.length,finalInputSha256:digest(finalInput)}};
}
