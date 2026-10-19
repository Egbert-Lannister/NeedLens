/** Isolated engineering tests of the actual importer. No real user files,
 * malicious workbook, deliberate OOM, credential read or network is involved. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,syncBuiltinESMExports} from 'node:module';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const actor=process.env.N2C_IMPORT_TEST_ACTOR||'unspecified_engineering_operator';
assert(['root','source_access_followthrough','unspecified_engineering_operator'].includes(actor),'IMPORT_TEST_ACTOR_NOT_REGISTERED');
const pins={'src/lib/imports/safe-table.ts':'da9830541f3a959e7c3ba3131db0b0e74d829b688eb9eda42002f12e6cccaa4f','src/lib/imports/table-worker.cjs':'90f214d0e85aa939f4ad793b61d7b26c90f267194d68e54897c89076e80c2b06'};
const hash=b=>createHash('sha256').update(b).digest('hex');
for(const [name,pin]of Object.entries(pins))assert.equal(hash(await readFile(path.join(root,name))),pin,'IMPORT_PRODUCTION_SOURCE_CHANGED');
const requireRoot=createRequire(path.join(root,'package.json')),dependencyFiles=['package.json','package-lock.json','node_modules/.package-lock.json'],dependencyVersions={};
for(const name of ['xlsx','papaparse']){
  const packageRoot=path.join(root,'node_modules',name),manifest=path.join(packageRoot,'package.json'),entry=requireRoot.resolve(name);
  assert(entry.startsWith(packageRoot+path.sep),'IMPORT_DEPENDENCY_ENTRY_MISMATCH');
  for(const file of [manifest,entry]){assert(path.relative(root,file)&&!path.relative(root,file).startsWith('..'),'IMPORT_DEPENDENCY_OUTSIDE_ROOT');dependencyFiles.push(path.relative(root,file));}
  dependencyVersions[name]=JSON.parse(await readFile(manifest,'utf8')).version;
}
const dependencyPins=Object.fromEntries(await Promise.all(dependencyFiles.map(async name=>[name.replaceAll('\\','/'),hash(await readFile(path.join(root,name)))])));
const directory=await mkdtemp(path.join(root,'prisma/backups/verification/import-protection-engineering-'));
const startedAt=new Date().toISOString(),records=[],children=[];
const childModule=createRequire(import.meta.url)('node:child_process'),originalSpawn=childModule.spawn;
// Observe the real child and wait for close independently of the wrapper's
// Promise, which rejects immediately after requesting kill. No fake process.
childModule.spawn=function(command,args,options){
  const child=originalSpawn(command,args,options),record={pid:child.pid??null,command,args:[...args],startedAt:new Date().toISOString(),closeObserved:false};
  const closed=new Promise(resolve=>child.once('close',(exitCode,signal)=>{Object.assign(record,{exitCode,signal,closeObserved:true,closedAt:new Date().toISOString()});resolve(record);}));
  children.push({child,record,closed});return child;
};
syncBuiltinESMExports();
const {parseImportTable}=await import(pathToFileURL(path.join(root,'src/lib/imports/safe-table.ts')).href);
const save=(name,value)=>writeFile(path.join(directory,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
async function waitClosed(entry){
  let timer;try{await Promise.race([entry.closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('IMPORT_CHILD_CLOSE_NOT_OBSERVED')),3000);})]);}
  finally{clearTimeout(timer);}
  assert(entry.record.closeObserved);assert.throws(()=>process.kill(entry.record.pid,0),e=>e.code==='ESRCH');return entry.record;
}
async function call(file,{cwd=root}={}){
  const previous=process.cwd(),before=children.length,at=performance.now();let result,error;
  try{process.chdir(cwd);try{result=await parseImportTable(file);}catch(e){error=e;}}
  finally{process.chdir(previous);}
  assert.equal(children.length,before+1,'ACTUAL_IMPORT_CHILD_REQUIRED');const entry=children[before],processReceipt=await waitClosed(entry);
  return {result,error,elapsedMs:Math.round(performance.now()-at),process:processReceipt};
}
// Minimal single-entry ZIP directory. CRC is irrelevant to these guards: each
// negative case is rejected by validateZip before any workbook interpretation.
function zip({body=Buffer.from('finite bytes'),method=0,expanded=body.length,compressed=body.length,count=1,localSignature=0x04034b50}={}){
  const name=Buffer.from('finite.xml'),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(localSignature,0);local.writeUInt16LE(20,4);local.writeUInt16LE(method,8);local.writeUInt32LE(compressed,18);local.writeUInt32LE(expanded,22);local.writeUInt16LE(name.length,26);
  central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(method,10);central.writeUInt32LE(compressed,20);central.writeUInt32LE(expanded,24);central.writeUInt16LE(name.length,28);
  const directoryOffset=local.length+name.length+body.length;end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(directoryOffset,16);
  return Buffer.concat([local,name,body,central,name,end]);
}
const expanded=Buffer.alloc(2*1024*1024,65),deflated=deflateRawSync(expanded);
assert(expanded.length/deflated.length>1000);
const negativeCases=[
  {name:'declared_entry_above_32MiB',bytes:zip({expanded:32*1024*1024+1}),expected:/Workbook decompression limit exceeded/,scope:'Forged expanded-size declaration; no large decompression occurs.'},
  {name:'actual_finite_deflate_ratio_above_1000',bytes:zip({body:deflated,method:8,expanded:expanded.length}),expected:/Workbook decompression limit exceeded/,scope:'Valid finite 2 MiB deflate payload; declared ratio rejected before inflation.'},
  {name:'deflate_actual_size_disagrees_with_directory',bytes:zip({body:deflateRawSync(Buffer.from('finite actual decoded content')),method:8,expanded:3}),expected:/Invalid decompressed entry size/,scope:'Real small inflate result disagrees with declared size.'},
  {name:'stored_actual_size_disagrees_with_directory',bytes:zip({expanded:3}),expected:/Invalid decompressed entry size/,scope:'Stored bytes disagree with declared expanded size.'},
  {name:'truncated_compressed_entry',bytes:zip({compressed:4096}),expected:/Truncated ZIP entry/,scope:'Bounded malformed archive, not a large payload.'},
  {name:'too_many_declared_entries',bytes:zip({count:2001}),expected:/Workbook archive is too complex/,scope:'Entry count guard; no 2001-file allocation.'},
  {name:'unsupported_compression',bytes:zip({method:12}),expected:/Unsupported ZIP compression/,scope:'Unsupported method, not an attempted decompression exploit.'},
];
for(const sample of negativeCases)test('real parser rejects '+sample.name,{timeout:15000},async()=>{
  assert(sample.bytes.length<8192);const result=await call(new File([sample.bytes],sample.name+'.xlsx'));
  assert(result.error);assert.match(result.error.message,sample.expected);assert.equal(result.result,undefined);
  records.push({name:sample.name,kind:'real_production_worker_finite_zip_guard',accepted:false,inputBytes:sample.bytes.length,inputSha256:hash(sample.bytes),reason:result.error.message,scope:sample.scope,elapsedMs:result.elapsedMs,process:result.process});
});
test('actual production parser still preserves a small Chinese CSV',{timeout:15000},async()=>{
  const result=await call(new File(['评论,作者\n需要离线功能,小明'],'synthetic.csv'));
  assert.equal(result.error,undefined);assert.deepEqual(result.result,{headers:['评论','作者'],rows:[{评论:'需要离线功能',作者:'小明'}]});
  records.push({name:'chinese_csv_positive',kind:'real_production_worker',accepted:true,elapsedMs:result.elapsedMs,process:result.process});
});
async function substitute(name,body){
  const cwd=path.join(directory,name);await mkdir(path.join(cwd,'src/lib/imports'),{recursive:true});
  const source=`const fs=require('node:fs'),path=require('node:path'),v8=require('node:v8');\nfs.writeFileSync(path.join(process.cwd(),'worker-observation.json'),JSON.stringify({kind:'synthetic_fault_injection_not_excel',pid:process.pid,execArgv:process.execArgv,heapSizeLimit:v8.getHeapStatistics().heap_size_limit,heapUsed:process.memoryUsage().heapUsed})+'\\n',{flag:'wx'});\nprocess.once('message',()=>{${body}});\n`;
  await writeFile(path.join(cwd,'src/lib/imports/table-worker.cjs'),source,{flag:'wx'});return {cwd,sha256:hash(source)};
}
test('formal wrapper enforces its real 10 second timeout and the real child closes',{timeout:18000},async()=>{
  const fixture=await substitute('timeout-worker','setInterval(()=>{},1000);'),result=await call(new File(['a\nb'],'synthetic.csv'),fixture);
  assert(result.error);assert.match(result.error.message,/Parsing exceeded 10 seconds/);assert(result.elapsedMs>=9800&&result.elapsedMs<17000);
  const observation=JSON.parse(await readFile(path.join(fixture.cwd,'worker-observation.json'),'utf8'));
  assert.equal(observation.pid,result.process.pid);assert(observation.execArgv.includes('--max-old-space-size=128'));assert(observation.execArgv.includes('--max-semi-space-size=8'));
  assert(observation.heapSizeLimit>=128*1024*1024&&observation.heapSizeLimit<=192*1024*1024);assert(observation.heapUsed<32*1024*1024);
  records.push({name:'real_10_second_timeout',kind:'formal_wrapper_substitute_worker_fault_injection_not_excel',accepted:false,reason:result.error.message,elapsedMs:result.elapsedMs,fixtureSha256:fixture.sha256,observation,process:result.process});
});
test('formal wrapper rejects an actual early process exit without claiming an OOM occurred',{timeout:10000},async()=>{
  const fixture=await substitute('exit-worker','process.exit(37);'),result=await call(new File(['a\nb'],'synthetic.csv'),fixture);
  assert(result.error);assert.match(result.error.message,/Parser stopped/);assert.equal(result.process.exitCode,37);assert.equal(result.process.signal,null);
  const observation=JSON.parse(await readFile(path.join(fixture.cwd,'worker-observation.json'),'utf8'));
  records.push({name:'early_exit_37',kind:'formal_wrapper_substitute_worker_fault_injection_not_oom',accepted:false,reason:result.error.message,fixtureSha256:fixture.sha256,elapsedMs:result.elapsedMs,observation,process:result.process});
});
after(async()=>{
  childModule.spawn=originalSpawn;syncBuiltinESMExports();
  for(const entry of children)if(!entry.record.closeObserved){entry.child.kill();await waitClosed(entry);}
  for(const [name,pin]of Object.entries(pins))assert.equal(hash(await readFile(path.join(root,name))),pin,'IMPORT_PRODUCTION_SOURCE_CHANGED');
  for(const [name,pin]of Object.entries(dependencyPins))assert.equal(hash(await readFile(path.join(root,name))),pin,'IMPORT_INSTALLED_DEPENDENCY_CHANGED');
  const report={kind:'import_protection_offline_engineering_v1',actor,startedAt,closedAt:new Date().toISOString(),node:process.version,productionSourcePins:pins,dependencyPins,dependencyVersions,records,expectedCases:10,completedCases:records.length,networkCalls:0,realUserFiles:0,businessDatabaseReads:0,deliberateOom:false,rootFilesChanged:false,limitations:['Finite synthetic malformed ZIP fixtures, not a real malicious workbook corpus.','128 MiB is the old-generation V8 limit, not a 128 MiB total heap, RSS, native or external-buffer limit.','Timeout and exit validation use small substitute workers in a newly created private test directory; they are not Excel parser workload or OOM measurements.','The 64 MiB aggregate decompression branch and actual OOM termination are not exercised.','Wrapper Promise settles before child close; this test independently waits for close and verifies the PID no longer exists.']};
  await save('receipt.json',report);console.log('IMPORT_ENGINEERING_RECEIPT',JSON.stringify({file:path.join(directory,'receipt.json'),cases:records.length,expectedCases:10,networkCalls:0,deliberateOom:false}));
});
