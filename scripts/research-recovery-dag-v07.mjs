/** Per-inspection content DAG. A blob is loaded once, then rehashed once at seal; no cross-inspection cache. */
import {readFile,readdir,lstat,realpath} from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
export const digest=v=>createHash("sha256").update(v).digest("hex");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),ensure=(ok,code)=>{if(!ok)throw Error(code);};
export function createRecoveryDAG({boundary,readBytes=readFile}={}){
  boundary=path.resolve(boundary);const blobs=new Map(),directories=new Map(),nodes=new Map(),active=new Set(),checks=[];
  const stats={blobLoads:0,blobRechecks:0,nodeLoads:0,nodeCacheHits:0};
  function scoped(file){const absolute=path.resolve(file),relative=path.relative(boundary,absolute);ensure(!path.isAbsolute(relative)&&relative!==".."&&!relative.startsWith(".."+path.sep),"RECOVERY_PATH_OUTSIDE_BOUNDARY");return absolute;}
  async function exact(file){file=scoped(file);const s=await lstat(file);ensure(!s.isSymbolicLink()&&(await realpath(file)).toLowerCase()===file.toLowerCase()&&(s.isDirectory()||s.isFile()&&s.nlink===1),"RECOVERY_PATH_ALIAS_OR_TYPE");if(s.isDirectory()&&!directories.has(file))directories.set(file,(await readdir(file)).sort());return s;}
  async function blob(file){file=scoped(file);if(blobs.has(file))return blobs.get(file);const s=await exact(file);ensure(s.isFile()&&s.size<=64*1024*1024,"RECOVERY_BLOB_SIZE_OR_TYPE");const bytes=await readBytes(file);stats.blobLoads++;const value={path:file,bytes,sha256:digest(bytes)};blobs.set(file,value);return value;}
  async function node(identity,load){ensure(!active.has(identity),"RECOVERY_ANCESTRY_CYCLE");if(nodes.has(identity)){stats.nodeCacheHits++;return nodes.get(identity);}active.add(identity);try{const value=await load();nodes.set(identity,value);stats.nodeLoads++;return value;}finally{active.delete(identity);}}
  async function checkDirectories(){for(const [file,names]of directories){const s=await lstat(file);ensure(s.isDirectory()&&!s.isSymbolicLink()&&(await realpath(file)).toLowerCase()===file.toLowerCase()&&same(names,(await readdir(file)).sort()),"RECOVERY_DIRECTORY_CHANGED_DURING_READ");}}
  async function seal(){ensure(!active.size,"RECOVERY_UNFINISHED_DAG");for(const check of checks)await check();await checkDirectories();for(const [file,value]of blobs){await exact(file);const bytes=await readBytes(file);stats.blobRechecks++;ensure(bytes.length===value.bytes.length&&digest(bytes)===value.sha256,"RECOVERY_BLOB_CHANGED_DURING_READ");}await checkDirectories();for(const check of checks)await check();return {...stats,uniqueBlobs:blobs.size,uniqueNodes:nodes.size};}
  return {exact,blob,node,seal,assertAtSeal:check=>checks.push(check),stats};
}
