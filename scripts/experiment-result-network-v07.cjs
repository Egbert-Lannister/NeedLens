/* Isolated experiment process only: no source egress, no scheduling or retries. */
const fs = require("node:fs"), path = require("node:path"), net = require("node:net"), tls = require("node:tls"), dns = require("node:dns"), http = require("node:http"), https = require("node:https"), dgram = require("node:dgram");
const { AsyncLocalStorage } = require("node:async_hooks");
const cp=require("node:child_process");
const HOST = "sytokens.cn", ENDPOINT = "https://sytokens.cn/v1/chat/completions", MODEL = "gpt-6-luna";
const log = process.env.N2C_EXPERIMENT_NETWORK_LOG;
if (process.env.N2C_EXPERIMENT_NETWORK_POLICY !== "model_only_v1" || !log || !path.isAbsolute(log)) throw Error("EXPERIMENT_NETWORK_POLICY_REQUIRED");
const scope = new AsyncLocalStorage();
const state = { denied: false, attempts: 0 };
const runtime=process.env.N2C_EXPERIMENT_SNAPSHOT && path.resolve(process.env.N2C_EXPERIMENT_SNAPSHOT);
const vitestCli=runtime && path.join(runtime,"node_modules/vitest/vitest.mjs"),workerFile=runtime && path.join(runtime,"node_modules/vitest/dist/workers/forks.js"),suppressFile=runtime && path.join(runtime,"node_modules/vitest/suppress-warnings.cjs");
const samePath=(a,b)=>typeof a==="string"&&typeof b==="string"&&path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const cliRole=runtime && samePath(process.argv[1],vitestCli);let childSpawned=false;
function receipt(kind, permitted, code, details) { fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, kind, permitted, code, destination: kind.startsWith("child_process")?"local_process":permitted && kind !== "ipc" ? "configured_gateway" : kind === "ipc" ? "local_named_pipe" : "unapproved_destination", stage:"pre_dispatch", ...(permitted?{}:{externalCallPerformed:false}),...(details?{details}:{}) }) + "\n"); }
function deny(kind, code = "SOURCE_EGRESS_NOT_AUTHORIZED") { state.denied = true; state.attempts++; receipt(kind, false, code); throw Object.assign(Error(code), { code }); }
function host(value) { return String(value || "").toLowerCase().replace(/^\[|\]$/g, ""); }
function public4(address) { if (net.isIP(address) !== 4) return false; const [a,b,c] = address.split(".").map(Number); return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 88 && c === 99) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113); }
function destination(h, port, kind) { const active = scope.getStore(), normalized = host(h); if (!active || Number(port) !== 443 || normalized !== HOST && !active.addresses.has(normalized)) return deny(kind); receipt(kind, true, "MODEL_DESTINATION_ALLOWED"); }
function checkRequest(input, init = {}) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
  let url; try { url = new URL(raw); } catch { return deny("fetch"); }
  const method = String(init.method || input?.method || "GET").toUpperCase();
  if (!scope.getStore() || url.href !== ENDPOINT || url.username || url.password || method !== "POST" || init.dispatcher || init.agent || init.credentials === "include" || init.redirect && init.redirect !== "error") return deny("fetch");
  const headers = new Headers(init.headers || input?.headers);
  if (["cookie","proxy-authorization","host","forwarded","x-forwarded-host"].some(key => headers.has(key))) return deny("fetch");
  let payload; try { payload = JSON.parse(init.body); } catch { return deny("fetch"); }
  if (!payload || payload.model !== MODEL || payload.stream === true) return deny("fetch");
  receipt("fetch", true, "EXACT_MODEL_REQUEST_ALLOWED");
}
const fetch = globalThis.fetch;
if (fetch) globalThis.fetch = function(input, init = {}) { checkRequest(input, init); return fetch(input, { ...init, credentials: "omit", redirect: "error" }); };
function httpArgs(args) {
  let options = {}, address;
  for (const arg of args) { if (typeof arg === "string" || arg instanceof URL) address = new URL(arg); else if (arg && typeof arg === "object") options = { ...options, ...arg }; }
  if (!address) { try { address = new URL(`https://${options.hostname || options.host || ""}${options.path || "/"}`); } catch { return deny("https"); } }
  if (!scope.getStore() || address.href !== ENDPOINT || String(options.method || "GET").toUpperCase() !== "POST" || options.socketPath || options.createConnection || options.lookup || options.rejectUnauthorized === false || options.auth || options.agent && options.agent !== https.globalAgent) return deny("https");
  if (options.hostname && host(options.hostname) !== HOST || options.host && host(options.host) !== HOST || options.port && Number(options.port) !== 443 || options.path && options.path !== "/v1/chat/completions" || options.protocol && options.protocol !== "https:") return deny("https");
  const headers = new Headers(options.headers); if (["host","cookie","proxy-authorization"].some(key => headers.has(key))) return deny("https");
  destination(address.hostname, address.port || 443, "https");
}
for (const name of ["request","get"]) { const original = https[name]; https[name] = function(...args) { httpArgs(args); return original.apply(this,args); }; http[name] = function() { return deny("http"); }; }
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const item = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (item && typeof item === "object") {
    if (item.path) { if (process.platform !== "win32" || !String(item.path).startsWith("\\\\.\\pipe\\")) return deny("ipc"); receipt("ipc",true,"LOCAL_IPC_ALLOWED"); }
    else destination(item.host || item.hostname, item.port, "socket");
  } else if (typeof item === "number") destination(typeof args[1] === "string" ? args[1] : "localhost", item, "socket");
  else if (typeof item === "string" && process.platform === "win32" && item.startsWith("\\\\.\\pipe\\")) receipt("ipc",true,"LOCAL_IPC_ALLOWED");
  else return deny("socket");
  return connect.apply(this,args);
};
const tlsConnect = tls.connect;
tls.connect = function(...args) {
  let options = args.find(arg => arg && typeof arg === "object") || {};
  const hostname = options.host || options.hostname || (typeof args[1] === "string" ? args[1] : "");
  const port = options.port || (typeof args[0] === "number" ? args[0] : undefined);
  if (options.socket || options.rejectUnauthorized === false || options.servername && host(options.servername) !== HOST) return deny("tls");
  destination(hostname,port,"tls"); return tlsConnect.apply(this,args);
};
function resolved(records, active) {
  if (!Array.isArray(records) || !records.length || records.some(r => r.family !== 4 || !public4(r.address))) return deny("dns_result", "MODEL_DNS_NOT_PUBLIC_IPV4");
  for (const row of records) active.addresses.add(row.address);
  return records;
}
const lookup = dns.lookup;
dns.lookup = function(hostname, options, callback) {
  if (typeof options === "function") { callback = options; options = {}; }
  if (!scope.getStore() || host(hostname) !== HOST || typeof callback !== "function") return deny("dns");
  const active = scope.getStore(), all = typeof options === "object" && options.all;
  return lookup.call(this,hostname,{ ...(typeof options === "object" ? options : {}),family:4,all:true },(error, records) => {
    if (error) return callback(error); try { resolved(records,active); } catch (error) { return callback(error); }
    return all ? callback(null,records) : callback(null,records[0].address,4);
  });
};
const promiseLookup = dns.promises.lookup;
dns.promises.lookup = async function(hostname, options = {}) {
  if (!scope.getStore() || host(hostname) !== HOST) return deny("dns");
  const active = scope.getStore(), records = resolved(await promiseLookup.call(this,hostname,{ ...(typeof options === "object" ? options : {}),family:4,all:true }), active);
  return typeof options === "object" && options.all ? records : records[0];
};
// Resolver instances use native UDP and do not pass through net.Socket.connect.
// Cover all currently installed resolve* variants, not a partial method list.
for (const object of [dns,dns.promises,dns.Resolver.prototype,dns.promises.Resolver.prototype]) for (const name of Object.getOwnPropertyNames(object)) if (/^(resolve|reverse|setServers|lookupService)/.test(name) && typeof object[name] === "function") object[name] = function() { return deny("dns"); };
dgram.Socket.prototype.send = function() { return deny("udp"); };
// The inspected Vitest 4/Vite 8 runtime requires exactly one forks worker and
// no esbuild/shell subprocess. Neither source adapters nor that worker may
// spawn another process. This does not constrain hostile native code at OS level.
function childOptions(options) {
  const expected=[process.execPath,"--experimental-import-meta-resolve","--require",suppressFile,"--conditions","node","--conditions","development",workerFile];
  if(!cliRole||childSpawned||state.denied||!samePath(options.file,process.execPath)||options.shell||options.detached||options.windowsVerbatimArguments||!Array.isArray(options.args)||options.args.length!==expected.length||!options.args.every((arg,i)=>[0,3,expected.length-1].includes(i)?samePath(arg,expected[i]):arg===expected[i])){
    receipt("child_process_shape",false,"EXPERIMENT_CHILD_SHAPE_REJECTED",{cliRole:Boolean(cliRole),childSpawned,fileMatches:samePath(options.file,process.execPath),shell:Boolean(options.shell),detached:Boolean(options.detached),verbatim:Boolean(options.windowsVerbatimArguments),argumentCount:options.args?.length,argumentClasses:(options.args||[]).map(arg=>samePath(arg,process.execPath)?"node":samePath(arg,workerFile)?"worker":samePath(arg,suppressFile)?"suppress":["--experimental-import-meta-resolve","--require","--conditions","module","node","development","production"].includes(arg)?arg:"unrecognized_redacted")});
    return deny("child_process","EXPERIMENT_CHILD_PROCESS_NOT_AUTHORIZED");
  }
  const pairs=options.envPairs;if(!Array.isArray(pairs))return deny("child_process","EXPERIMENT_CHILD_ENV_REQUIRED");
  const current=new Map(Object.entries(process.env).map(([k,v])=>[k.toUpperCase(),v])),actual=new Map();
  for(const pair of pairs){const index=pair.indexOf("=");if(index<1)return deny("child_process","EXPERIMENT_CHILD_ENV_INVALID");const key=pair.slice(0,index).toUpperCase(),value=pair.slice(index+1);if(actual.has(key)&&actual.get(key)!==value)return deny("child_process","EXPERIMENT_CHILD_ENV_COLLISION");actual.set(key,value);}
  const extras={TEST:"true",VITEST:"true",NODE_ENV:"test",VITEST_MODE:"RUN",FORCE_TTY:"",NODE_CHANNEL_SERIALIZATION_MODE:"advanced"};
  for(const [key,value]of actual)if(current.get(key)!==value&&extras[key]!==value&&!(key==="NODE_CHANNEL_FD"&&/^\d+$/.test(value))){receipt("child_process_env",false,"EXPERIMENT_CHILD_ENV_KEY_REJECTED",{key:/^[A-Z_][A-Z0-9_]*$/.test(key)?key:"unrecognized_redacted",valuesLogged:false});return deny("child_process","EXPERIMENT_CHILD_ENV_CHANGED");}
  for(const [key,value]of current)if(/^(N2C_EXPERIMENT_|OPENAI_|AI_PROVIDER$|RESEARCH_|WEB_|DEBUG$|REDDIT_|NODE_OPTIONS$|NODE_PATH$|PATH$|PATHEXT$|SYSTEMROOT$|WINDIR$|COMSPEC$|NODE_TLS_REJECT_UNAUTHORIZED$)/.test(key)&&actual.get(key)!==value)return deny("child_process","EXPERIMENT_CHILD_GUARD_OR_CONFIG_DROPPED");
  if(actual.get("NODE_OPTIONS")!==`--require ${JSON.stringify(__filename)}`||actual.get("N2C_EXPERIMENT_NETWORK_POLICY")!=="model_only_v1"||!samePath(actual.get("N2C_EXPERIMENT_SNAPSHOT"),runtime))return deny("child_process","EXPERIMENT_CHILD_GUARD_MISSING");
  childSpawned=true;receipt("child_process",true,"EXACT_VITEST_FORK_ALLOWED");
}
const childSpawn=cp.ChildProcess.prototype.spawn;
cp.ChildProcess.prototype.spawn=function(options){childOptions(options);return childSpawn.call(this,options);};
for(const name of ["exec","execSync","execFile","execFileSync","spawnSync"])cp[name]=function(){return deny("child_process","EXPERIMENT_CHILD_PROCESS_NOT_AUTHORIZED");};
require("node:module").syncBuiltinESMExports();
function withModelEgress(fn) { if (state.denied) return deny("model_after_source_block"); return scope.run({addresses:new Set()},fn); }
module.exports = { withModelEgress, checkRequest, state, policy: "model_only_v1" };
