// Verification child processes only. Body-free logging, no credential URL/query output.
const fs=require('node:fs'),net=require('node:net'),http=require('node:http'),https=require('node:https'),dns=require('node:dns'),path=require('node:path'),{fileURLToPath}=require('node:url'),{createHash}=require('node:crypto');
const phase=process.env.N2C_ROOT_VERIFY_PHASE,log=process.env.N2C_ROOT_VERIFY_LOG;
if(!['checks','npm','engines','build'].includes(phase)||!log)throw Error('ROOT_VERIFY_PRELOAD_CONFIGURATION_REQUIRED');
const hosts={checks:new Set(),npm:new Set(['registry.npmjs.org']),engines:new Set(['binaries.prisma.sh']),build:new Set(['fonts.googleapis.com','fonts.gstatic.com'])};
const local=host=>['localhost','127.0.0.1','::1'].includes(host);
const event=value=>fs.appendFileSync(log,JSON.stringify({at:new Date().toISOString(),pid:process.pid,phase,...value})+'\n');
const localPhase=()=>['checks','build'].includes(phase);
const permittedDestination=(host,port)=>localPhase()&&local(host)||hosts[phase].has(host)&&Number(port)===443;
function check(host,port=443,kind='socket'){
  host=String(host||'localhost').toLowerCase().replace(/^\[|\]$/g,'');
  const permitted=permittedDestination(host,port);
  event({kind,destination:local(host)?'loopback':hosts[phase].has(host)?host:'unapproved-host',port:Number.isFinite(Number(port))?Number(port):null,permitted});
  if(!permitted)throw Error('ROOT_VERIFY_EXTERNAL_NETWORK_BLOCKED');
}
function url(input){const u=new URL(input);if(u.username||u.password||!['http:','https:'].includes(u.protocol))throw Error('ROOT_VERIFY_UNSAFE_NETWORK_URL');if(!local(u.hostname)&&u.protocol!=='https:')throw Error('ROOT_VERIFY_HTTPS_REQUIRED');check(u.hostname,u.port||(u.protocol==='https:'?443:80),'http');}
function httpArgs(args,tls){let base;for(const v of args)if(typeof v==='string'||v instanceof URL){url(v);base=new URL(v);if(!tls&&!local(base.hostname))throw Error('ROOT_VERIFY_HTTPS_REQUIRED');}for(const v of args)if(v&&typeof v==='object'&&!(v instanceof URL)){if(v.socketPath||v.auth)throw Error('ROOT_VERIFY_UNSAFE_HTTP_OPTIONS');const host=v.hostname||v.host||base?.hostname||'localhost';const parsed=new URL(`${tls?'https':'http'}://${String(host).includes(':')&&!String(host).startsWith('[')&&String(host).split(':').length>2?'['+host+']':host}`);if(!tls&&!local(parsed.hostname))throw Error('ROOT_VERIFY_HTTPS_REQUIRED');check(parsed.hostname,v.port||parsed.port||base?.port||(tls?443:80),'http');}}
for(const [mod,tls]of[[http,false],[https,true]])for(const name of ['request','get']){const original=mod[name];mod[name]=function(...args){httpArgs(args,tls);return original.apply(this,args);};}
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){const a=Array.isArray(args[0])?args[0][0]:args[0];if(a&&typeof a==='object'){if(a.path){if(!localPhase()||!String(a.path).startsWith('\\\\.\\pipe\\'))throw Error('ROOT_VERIFY_NONLOCAL_IPC_BLOCKED');}else check(a.host||a.hostname,a.port);}else if(typeof a==='number')check(typeof args[1]==='string'?args[1]:'localhost',a);else if(typeof a==='string'){if(!localPhase()||!a.startsWith('\\\\.\\pipe\\'))throw Error('ROOT_VERIFY_NONLOCAL_IPC_BLOCKED');}else throw Error('ROOT_VERIFY_SOCKET_ARGUMENTS_UNVERIFIED');return connect.apply(this,args);};
const fetch=globalThis.fetch;if(fetch)globalThis.fetch=function(input,init){url(typeof input==='string'?input:input instanceof URL?input.href:input.url);return fetch(input,init);};
for(const name of ['lookup','resolve','resolve4','resolve6','resolveAny','resolveCname','resolveMx','resolveTxt','resolveSrv','resolveNs','reverse']){
  if(typeof dns[name]==='function'){const original=dns[name];dns[name]=function(host,...args){check(host,443,'dns');return original.call(this,host,...args);};}
  if(typeof dns.promises[name]==='function'){const original=dns.promises[name];dns.promises[name]=function(host,...args){check(host,443,'dns');return original.call(this,host,...args);};}
}
let keys;try{keys=JSON.parse(process.env.N2C_ROOT_VERIFY_KEYS);}catch{throw Error('ROOT_VERIFY_KEY_INVENTORY_REQUIRED');}
if(!Array.isArray(keys)||keys.some(k=>typeof k!=='string'||!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k)))throw Error('ROOT_VERIFY_KEY_INVENTORY_INVALID');
const expected=new Map(keys.map(key=>[key,process.env[key]]));
if([...expected.values()].some(v=>v===undefined))throw Error('ROOT_VERIFY_ENV_KEY_NOT_SHADOWED');
event({kind:'environment_entry',shadowedKeyCount:keys.length,valuesLogged:false});
process.once('exit',()=>{const changed=keys.filter(key=>process.env[key]!==expected.get(key));event({kind:'environment_exit',unchanged:changed.length===0,changedKeys:changed,valuesLogged:false});if(changed.length)process.exitCode=1;});

// Freeze exactly the inventoried dotenv files. A newly added key/file after the
// parent builds childenv must fail BEFORE a framework can load that live value.
let pins;try{pins=JSON.parse(process.env.N2C_ROOT_VERIFY_ENV_PINS);}catch{throw Error('ROOT_VERIFY_ENV_PINS_REQUIRED');}
if(!pins||typeof pins.root!=='string'||!Array.isArray(pins.files))throw Error('ROOT_VERIFY_ENV_PINS_INVALID');
if(fs.existsSync(path.join(pins.root,'.npmrc')))throw Error('ROOT_VERIFY_PROJECT_NPMRC_REQUIRES_REVIEW');
const hash=value=>createHash('sha256').update(value).digest('hex'),readSync=fs.readFileSync,read=fs.readFile,promisesRead=fs.promises.readFile;
const registry=new Map();
for(const item of pins.files){if(!/^((prisma\/)?)\.env(?:\.[^/\\]+)?$/i.test(item.path)||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('ROOT_VERIFY_ENV_PINS_INVALID');const file=path.resolve(pins.root,item.path);if(registry.has(file.toLowerCase()))throw Error('ROOT_VERIFY_ENV_PINS_DUPLICATE');registry.set(file.toLowerCase(),item);}
function envFile(input){if(typeof input==='number')return null;const raw=input instanceof URL?fileURLToPath(input):Buffer.isBuffer(input)?input.toString():input;if(typeof raw!=='string')return null;const file=path.resolve(raw),dir=path.dirname(file).toLowerCase();if(dir===path.resolve(pins.root).toLowerCase()&&path.basename(file).toLowerCase()==='.npmrc')return file;return /^\.env(?:\.|$)/i.test(path.basename(file))&&[path.resolve(pins.root).toLowerCase(),path.resolve(pins.root,'prisma').toLowerCase()].includes(dir)?file:null;}
function inspectBytes(file,bytes){const item=registry.get(file.toLowerCase());if(!item||bytes.length!==item.bytes||hash(bytes)!==item.sha256){event({kind:'environment_file_changed',relativePath:path.relative(pins.root,file).replaceAll('\\','/'),valuesLogged:false});process.exitCode=1;throw Error('ROOT_VERIFY_ENV_FILE_CHANGED');}}
const seen=[];for(const relative of ['', 'prisma']){const folder=path.join(pins.root,relative);let names;try{names=fs.readdirSync(folder);}catch(e){if(e.code==='ENOENT')continue;throw e;}for(const name of names.filter(n=>/^\.env(?:\.|$)/i.test(n))){const file=path.join(folder,name),s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink())throw Error('ROOT_VERIFY_ENV_FILE_CHANGED');inspectBytes(file,readSync(file));seen.push(file.toLowerCase());}}
if(seen.length!==registry.size||seen.some(f=>!registry.has(f)))throw Error('ROOT_VERIFY_ENV_FILE_CHANGED');
function encoding(options){return typeof options==='string'?options:options?.encoding;}
fs.readFileSync=function(file,options){const target=envFile(file);if(!target)return readSync.apply(this,arguments);const bytes=readSync(file);inspectBytes(target,bytes);const enc=encoding(options);return enc?bytes.toString(enc):bytes;};
fs.readFile=function(file,options,callback){const target=envFile(file);if(!target)return read.apply(this,arguments);if(typeof options==='function'){callback=options;options=undefined;}return read.call(this,file,(error,bytes)=>{if(error)return callback(error);try{inspectBytes(target,bytes);}catch(e){return callback(e);}const enc=encoding(options);callback(null,enc?bytes.toString(enc):bytes);});};
fs.promises.readFile=async function(file,options){const target=envFile(file);if(!target)return promisesRead.apply(this,arguments);const bytes=await promisesRead.call(this,file);inspectBytes(target,bytes);const enc=encoding(options);return enc?bytes.toString(enc):bytes;};
require('node:module').syncBuiltinESMExports();
module.exports={permittedDestination};
