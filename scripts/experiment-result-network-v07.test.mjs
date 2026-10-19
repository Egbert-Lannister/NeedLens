/** Child canaries install fake transports BEFORE the real guard; no actual socket/DNS/HTTP. */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync,readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { AsyncLocalStorage } from "node:async_hooks";
import { isIP } from "node:net";
const scripts=path.dirname(fileURLToPath(import.meta.url)),guard=path.join(scripts,"experiment-result-network-v07.cjs");
function canary(body,beforeGuard=""){
 const folder=mkdtempSync(path.join(tmpdir(),"n2c-experiment-network-")),log=path.join(folder,"network.jsonl");
 const setup=`const assert=require('node:assert/strict'),net=require('node:net'),tls=require('node:tls'),https=require('node:https'),http=require('node:http'),dns=require('node:dns'),dgram=require('node:dgram'),cp=require('node:child_process'),path=require('node:path');
 const calls={fetch:0,socket:0,tls:0,http:0,dns:0};let addresses=[{address:'1.1.1.1',family:4}];
 globalThis.fetch=async(_input,init)=>{calls.fetch++;assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');return new Response('{}',{status:200});};
 net.Socket.prototype.connect=function(){calls.socket++;return this;};tls.connect=function(){calls.tls++;return {};};
 for(const mod of[http,https])for(const name of['request','get'])mod[name]=function(){calls.http++;return {};};
 dns.lookup=function(_host,_options,callback){calls.dns++;callback(null,addresses);};dns.promises.lookup=async()=>{calls.dns++;return addresses;};
 for(const object of[dns,dns.promises,dns.Resolver.prototype,dns.promises.Resolver.prototype])for(const name of Object.getOwnPropertyNames(object))if(/^(resolve|reverse|setServers|lookupService)/.test(name)&&typeof object[name]==='function')object[name]=function(){calls.dns++;return [];};
 dgram.Socket.prototype.send=function(){calls.socket++;return this;};
 let childCalls=0;cp.ChildProcess.prototype.spawn=function(){childCalls++;return 1;};for(const name of['exec','execSync','execFile','execFileSync','spawnSync'])cp[name]=function(){childCalls++;return {};};
 ${beforeGuard}
 const network=require(${JSON.stringify(guard)});const endpoint='https://sytokens.cn/v1/chat/completions',init={method:'POST',body:JSON.stringify({model:'gpt-6-luna',messages:[],stream:false}),redirect:'error'};
 (async()=>{${body}})().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});`;
 try{const child=spawnSync(process.execPath,["-e",setup],{env:{SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,N2C_EXPERIMENT_NETWORK_POLICY:"model_only_v1",N2C_EXPERIMENT_NETWORK_LOG:log},encoding:"utf8",windowsHide:true,timeout:15000});assert.equal(child.status,0,child.stderr||child.error?.message);return readFileSync(log,"utf8").trim().split("\n").map(JSON.parse);}finally{const relative=path.relative(tmpdir(),folder);assert.ok(relative.startsWith("n2c-experiment-network-")&&!relative.includes(path.sep));rmSync(folder,{recursive:true,force:true});}
}
test("source native fetch, Node HTTP(S), raw socket/TLS and DNS all stop before fake transport",()=>{
 const receipts=canary(`
  for(const fn of[()=>fetch('https://example.invalid/source',{method:'GET'}),()=>https.request('https://example.invalid/'),()=>http.request('http://example.invalid/'),()=>new net.Socket().connect({host:'example.invalid',port:443}),()=>tls.connect({host:'example.invalid',port:443}),()=>dns.lookup('example.invalid',()=>{}),()=>dns.resolve4('example.invalid')])assert.throws(fn,/SOURCE_EGRESS_NOT_AUTHORIZED/);
  await assert.rejects(()=>dns.promises.lookup('example.invalid'),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.throws(()=>dns.promises.resolve4('example.invalid'),/SOURCE_EGRESS_NOT_AUTHORIZED/);
  assert.throws(()=>new dns.Resolver().resolveTxt('example.invalid'),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.throws(()=>new dns.promises.Resolver().resolveSoa('example.invalid'),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.throws(()=>dns.resolveTlsa('example.invalid'),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.throws(()=>dns.setServers(['127.0.0.1']),/SOURCE_EGRESS_NOT_AUTHORIZED/);
  assert.throws(()=>dns.lookupService('127.0.0.1',443,()=>{}),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.throws(()=>dns.promises.lookupService('127.0.0.1',443),/SOURCE_EGRESS_NOT_AUTHORIZED/);
  const udp=dgram.createSocket('udp4');try{assert.throws(()=>udp.send('synthetic',53,'127.0.0.1'),/SOURCE_EGRESS_NOT_AUTHORIZED/);}finally{udp.close();}
  assert.deepEqual(calls,{fetch:0,socket:0,tls:0,http:0,dns:0});assert.equal(network.state.denied,true);assert.throws(()=>network.withModelEgress(()=>fetch(endpoint,init)),/SOURCE_EGRESS_NOT_AUTHORIZED/);
 `);assert.ok(receipts.length>=10);assert.ok(receipts.every(r=>!r.permitted&&r.externalCallPerformed===false));
});
test("registered model scope accepts only exact nonstreaming POST with redirect:error and public IPv4 DNS",()=>{
 const receipts=canary(`
  await network.withModelEgress(async()=>{await fetch(endpoint,init);const a=await dns.promises.lookup('sytokens.cn',{all:true});assert.deepEqual(a,addresses);tls.connect({host:'1.1.1.1',port:443,servername:'sytokens.cn',rejectUnauthorized:true});https.request(endpoint,{method:'POST'});});
  assert.deepEqual(calls,{fetch:1,socket:0,tls:1,http:1,dns:1});
  assert.throws(()=>fetch(endpoint,init),/SOURCE_EGRESS_NOT_AUTHORIZED/);
 `);assert.ok(receipts.some(r=>r.kind==="fetch"&&r.permitted));assert.ok(receipts.some(r=>r.kind==="tls"&&r.permitted));assert.equal(receipts.at(-1).permitted,false);
});
for(const [label,change]of [["different endpoint","'https://sytokens.cn/v1/models',init"],["redirect following","endpoint,{...init,redirect:'follow'}"],["wrong method","endpoint,{...init,method:'GET'}"],["streaming","endpoint,{...init,body:JSON.stringify({model:'gpt-6-luna',stream:true})}"],["other model","endpoint,{...init,body:JSON.stringify({model:'other'})}"],["ambient cookie","endpoint,{...init,headers:{cookie:'synthetic'}}"]])test(`rejects ${label} even within model scope`,()=>{
 const receipts=canary(`assert.throws(()=>network.withModelEgress(()=>fetch(${change})),/SOURCE_EGRESS_NOT_AUTHORIZED/);assert.equal(calls.fetch,0);`);assert.equal(receipts.at(-1).permitted,false);
});
test("private and mixed DNS answers cannot become allowed socket addresses",()=>{
 const receipts=canary(`addresses=[{address:'1.1.1.1',family:4},{address:'127.0.0.1',family:4}];await assert.rejects(()=>network.withModelEgress(()=>dns.promises.lookup('sytokens.cn',{all:true})),/MODEL_DNS_NOT_PUBLIC_IPV4/);assert.equal(calls.socket,0);assert.equal(calls.tls,0);`);assert.equal(receipts.at(-1).code,"MODEL_DNS_NOT_PUBLIC_IPV4");
});
test("installed Undici cannot bypass the socket/TLS guard using a non-global fetch",()=>{
 const receipts=canary(`const undici=require(${JSON.stringify(path.resolve(scripts,"../node_modules/undici"))});await assert.rejects(()=>undici.fetch('https://example.invalid/source'));assert.deepEqual(calls,{fetch:0,socket:0,tls:0,http:0,dns:0});assert.equal(network.state.denied,true);`);assert.ok(receipts.some(r=>!r.permitted&&["tls","socket"].includes(r.kind)));
});
const fakeCli=`const runtime=${JSON.stringify(path.resolve(scripts,".."))};process.argv[1]=path.join(runtime,'node_modules/vitest/vitest.mjs');process.env.N2C_EXPERIMENT_SNAPSHOT=runtime;process.env.NODE_OPTIONS='--require '+JSON.stringify(${JSON.stringify(guard)});
 const childOptions=()=>({file:process.execPath,args:[process.execPath,'--experimental-import-meta-resolve','--require',path.join(runtime,'node_modules/vitest/suppress-warnings.cjs'),'--conditions','node','--conditions','development',path.join(runtime,'node_modules/vitest/dist/workers/forks.js')],envPairs:Object.entries(process.env).map(([k,v])=>k+'='+v)});`;
test("one exact trusted CLI worker launch retains the preload; a second launch is blocked before dispatch",()=>{
 const receipts=canary(`assert.equal(cp.ChildProcess.prototype.spawn.call({},childOptions()),1);assert.equal(childCalls,1);assert.throws(()=>cp.ChildProcess.prototype.spawn.call({},childOptions()),/EXPERIMENT_CHILD_PROCESS_NOT_AUTHORIZED/);assert.equal(childCalls,1);`,fakeCli);
 assert.equal(receipts.filter(r=>r.code==="EXACT_VITEST_FORK_ALLOWED").length,1);
});
for(const [label,change]of [
 ["shell","options.shell=true"],["other Node binary","options.file='C:/other/node.exe'"],
 ["eval argument","options.args.splice(1,0,'--eval','synthetic')"],["other worker script","options.args[options.args.length-1]='C:/other/worker.js'"],
 ["removed preload","options.envPairs=options.envPairs.filter(pair=>!pair.startsWith('NODE_OPTIONS='))"],
 ["changed preload","options.envPairs=options.envPairs.map(pair=>pair.startsWith('NODE_OPTIONS=')?'NODE_OPTIONS=--require synthetic-other.cjs':pair)"],
 ["extra source credential","options.envPairs.push('TAVILY_API_KEY=synthetic-never-forward')"],
 ["changed model","options.envPairs.push('OPENAI_MODEL=other')"],
])test(`blocks ${label} before child dispatch`,()=>{
 const receipts=canary(`const options=childOptions();${change};assert.throws(()=>cp.ChildProcess.prototype.spawn.call({},options),/EXPERIMENT_CHILD_/);assert.equal(childCalls,0);`,fakeCli);assert.ok(receipts.some(r=>!r.permitted&&r.kind.startsWith("child_process")));
});
test("worker/source shell, execFile, sync and raw spawn paths cannot create a subprocess",()=>{
 // A Windows child command-line canary for these names failed before startup
 // with EPERM. Exercise the unchanged guard in a stricter VM with fake builtins;
 // no subprocess, filesystem transport, DNS or socket implementation is present.
 const receipts=[];let childCalls=0;
 class Child {spawn(){childCalls++;return 1;}}
 class Socket {connect(){throw Error("VM_SOCKET_FORBIDDEN");}}
 class Resolver {resolveTxt(){throw Error("VM_DNS_FORBIDDEN");}}
 class Datagram {send(){throw Error("VM_UDP_FORBIDDEN");}}
 const cp={ChildProcess:Child,spawn:(file,args)=>new Child().spawn({file,args}),fork:(file,args)=>new Child().spawn({file,args})};
 for(const name of["exec","execSync","execFile","execFileSync","spawnSync"])cp[name]=()=>{childCalls++;};
 const builtins={"node:fs":{appendFileSync:(_file,text)=>receipts.push(JSON.parse(text))},"node:path":path,"node:net":{Socket,isIP},"node:tls":{connect:()=>{throw Error("VM_TLS_FORBIDDEN");}},"node:dns":{Resolver,lookup:()=>{},promises:{Resolver:class extends Resolver{},lookup:async()=>[]}},"node:http":{request:()=>{},get:()=>{}},"node:https":{request:()=>{},get:()=>{},globalAgent:{}},"node:dgram":{Socket:Datagram},"node:async_hooks":{AsyncLocalStorage},"node:child_process":cp,"node:module":{syncBuiltinESMExports:()=>{}}};
 const context={require:name=>{assert.ok(Object.hasOwn(builtins,name));return builtins[name];},process:{env:{N2C_EXPERIMENT_NETWORK_POLICY:"model_only_v1",N2C_EXPERIMENT_NETWORK_LOG:path.join(tmpdir(),"synthetic-unused-log")},execPath:process.execPath,platform:"win32",argv:[process.execPath,"synthetic-worker.js"],pid:12345},module:{exports:{}},__filename:guard,URL,Headers};
 vm.runInNewContext(readFileSync(guard,"utf8"),context,{filename:guard,timeout:1000});
 for(const fn of[()=>cp.exec("synthetic"),()=>cp.execSync("synthetic"),()=>cp.execFile("synthetic",[]),()=>cp.execFileSync("synthetic",[]),()=>cp.spawnSync("synthetic",[]),()=>cp.spawn("synthetic",[]),()=>cp.fork("synthetic",[])])assert.throws(fn,/EXPERIMENT_CHILD_PROCESS_NOT_AUTHORIZED/);
 assert.equal(childCalls,0);assert.ok(receipts.some(r=>r.kind==="child_process"&&!r.permitted));
});
