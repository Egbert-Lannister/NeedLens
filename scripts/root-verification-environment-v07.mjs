/** Environment preparation only. No install, process launch, DB or network operation. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {parseEnv} from 'node:util';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),dotenv=require('dotenv');
const SCRIPT_ROOT=path.dirname(fileURLToPath(import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
function regular(file){const s=lstatSync(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'ROOT_VERIFY_REGULAR_FILE_REQUIRED');assert.equal(realpathSync(file).toLowerCase(),path.resolve(file).toLowerCase(),'ROOT_VERIFY_FILE_ALIAS');return s;}
function directory(dir){const s=lstatSync(dir);assert(s.isDirectory()&&!s.isSymbolicLink(),'ROOT_VERIFY_DIRECTORY_REQUIRED');assert.equal(realpathSync(dir).toLowerCase(),path.resolve(dir).toLowerCase(),'ROOT_VERIFY_DIRECTORY_ALIAS');}
function verifiedWindowsEnvironment(){
  // This executor targets the reviewed Windows host, not an ambient PATH or
  // user-selected shell. Other installations require a separate path review.
  assert.equal(process.platform,'win32','ROOT_VERIFY_REVIEWED_WINDOWS_HOST_REQUIRED');
  const windows=path.resolve('C:/Windows'),system32=path.join(windows,'System32'),node=path.resolve(process.execPath),nodeDir=path.dirname(node),cmd=path.join(system32,'cmd.exe');
  for(const dir of [windows,system32,nodeDir])directory(dir);
  for(const file of [node,cmd]){const s=lstatSync(file);assert(s.isFile()&&!s.isSymbolicLink(),'ROOT_VERIFY_STANDARD_EXECUTABLE_REQUIRED');assert.equal(realpathSync(file).toLowerCase(),file.toLowerCase(),'ROOT_VERIFY_STANDARD_EXECUTABLE_ALIAS');}
  assert.equal(path.basename(node).toLowerCase(),'node.exe','ROOT_VERIFY_NODE_EXECUTABLE_REQUIRED');
  return {PATH:[nodeDir,system32].join(path.delimiter),PATHEXT:'.COM;.EXE;.BAT;.CMD',SYSTEMROOT:windows,WINDIR:windows,COMSPEC:cmd};
}

/** Values are parsed locally, discarded, never returned/logged. Root + schema-dir dotenv files only. */
export function readEnvironmentKeyInventory(root){
  root=path.resolve(root);directory(root);const files=[],keys=new Set();
  for(const relative of ['', 'prisma']){
    const folder=path.join(root,relative);try{directory(folder);}catch(e){if(e.code==='ENOENT')continue;throw e;}
    for(const name of readdirSync(folder).filter(n=>/^\.env(?:\.|$)/i.test(n)).sort()){
      const file=path.join(folder,name),stat=regular(file);assert(stat.size<=2*1024*1024,'ROOT_VERIFY_ENV_FILE_TOO_LARGE');
      const bytes=readFileSync(file);let parsedA,parsedB;try{parsedA=parseEnv(bytes.toString('utf8'));parsedB=dotenv.parse(bytes);}catch{throw Error('ROOT_VERIFY_ENV_KEY_PARSE_FAILED');}
      for(const key of [...Object.keys(parsedA),...Object.keys(parsedB)]){assert(/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key),'ROOT_VERIFY_UNSUPPORTED_ENV_KEY');keys.add(key);}
      files.push({path:path.relative(root,file).replaceAll('\\','/'),bytes:bytes.length,sha256:sha(bytes)});
    }
  }
  assert(new Set([...keys].map(k=>k.toUpperCase())).size===keys.size,'ROOT_VERIFY_CASE_COLLIDING_ENV_KEYS');
  return {root,files,keys:[...keys].sort(),valuesReturned:false};
}
function set(env,key,value){for(const existing of Object.keys(env))if(existing.toUpperCase()===key.toUpperCase())delete env[existing];env[key]=value;}
const ALWAYS_EMPTY=['NODE_PATH','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','BROWSER','BROWSER_ARGS','VITE_USER_NODE_ENV','DEBUG','PRISMA_ENGINES_MIRROR','PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING','NPM_TOKEN','NODE_AUTH_TOKEN','NPM_CONFIG__AUTH','NPM_CONFIG__AUTHTOKEN','NPM_CONFIG_PROXY','NPM_CONFIG_HTTPS_PROXY'];

/** Caller must create a NEW empty sandbox. Returned env contains only blanks or reviewed overrides. */
export function rootVerificationEnvironment({root,sandbox,phase='checks',nodeEnv='test',inherited}){
  assert(['checks','npm','engines','build'].includes(phase),'ROOT_VERIFY_UNKNOWN_NETWORK_PHASE');assert(['test','production'].includes(nodeEnv),'ROOT_VERIFY_UNKNOWN_NODE_ENV');
  root=path.resolve(root);sandbox=path.resolve(sandbox);directory(sandbox);assert(sandbox!==root,'ROOT_VERIFY_SANDBOX_NOT_ROOT');
  for(const part of ['home','appdata','localappdata','tmp','npm-cache'])directory(path.join(sandbox,part));
  for(const part of ['empty.npmrc','empty-global.npmrc'])assert.equal(regular(path.join(sandbox,part)).size,0,'ROOT_VERIFY_EMPTY_CONFIG_REQUIRED');
  const inventory=readEnvironmentKeyInventory(root),env=Object.create(null);
  for(const key of [...inventory.keys,...ALWAYS_EMPTY])set(env,key,'');
  // Deliberately do not consume inherited, including PATH/COMSPEC/SystemRoot.
  // Retain the argument for callers/tests to make that boundary observable.
  void inherited;
  const overrides={...verifiedWindowsEnvironment(),CI:'1',NO_COLOR:'1',FORCE_COLOR:'0',NODE_ENV:nodeEnv,HOME:path.join(sandbox,'home'),USERPROFILE:path.join(sandbox,'home'),APPDATA:path.join(sandbox,'appdata'),LOCALAPPDATA:path.join(sandbox,'localappdata'),TEMP:path.join(sandbox,'tmp'),TMP:path.join(sandbox,'tmp'),
    NPM_CONFIG_USERCONFIG:path.join(sandbox,'empty.npmrc'),NPM_CONFIG_GLOBALCONFIG:path.join(sandbox,'empty-global.npmrc'),NPM_CONFIG_CACHE:path.join(sandbox,'npm-cache'),NPM_CONFIG_REGISTRY:'https://registry.npmjs.org',NPM_CONFIG_OFFLINE:'false',NPM_CONFIG_IGNORE_SCRIPTS:'true',NPM_CONFIG_AUDIT:'false',NPM_CONFIG_FUND:'false',NPM_CONFIG_UPDATE_NOTIFIER:'false',NPM_CONFIG_STRICT_SSL:'true',NODE_TLS_REJECT_UNAUTHORIZED:'1',
    CHECKPOINT_DISABLE:'1',PRISMA_HIDE_UPDATE_MESSAGE:'1',PRISMA_SKIP_POSTINSTALL_GENERATE:'true',NEXT_TELEMETRY_DISABLED:'1',DATABASE_URL:`file:${path.join(sandbox,'schema-only-do-not-create.db').replaceAll('\\','/')}`,NEXTAUTH_SECRET:'synthetic-root-verification-only',NEXTAUTH_URL:'http://localhost:32199',NEXT_PUBLIC_APP_URL:'http://localhost:32199',
    OPENAI_API_KEY:'',DEEPSEEK_API_KEY:'',AI_PROVIDER:'openai',OPENAI_BASE_URL:'http://127.0.0.1:1/v1',OPENAI_MODEL:'unconfigured-synthetic-verification',RESEARCH_MODEL_TIMEOUT_MS:'120000',RESEARCH_MODEL_PRICES_JSON:'{}',ALLOW_PRIVATE_LLM_BASE_URL:'0',REDDIT_API_ACCESS_APPROVED:'false',RESEARCH_SOURCE_PROBE:'',LIVE_SITE_ADAPTER_SMOKE:'',
    N2C_ROOT_VERIFY_PHASE:phase,N2C_ROOT_VERIFY_LOG:path.join(sandbox,'network.jsonl'),N2C_ROOT_VERIFY_KEYS:JSON.stringify(inventory.keys),N2C_ROOT_VERIFY_ENV_PINS:JSON.stringify({root:inventory.root,files:inventory.files}),NODE_OPTIONS:`--require=${JSON.stringify(path.join(SCRIPT_ROOT,'root-verification-preload-v07.cjs').replaceAll('\\','/'))}`};
  for(const [key,value] of Object.entries(overrides))set(env,key,value);
  // A project npmrc can override user/global settings; reject, do not inspect auth values.
  try{lstatSync(path.join(root,'.npmrc'));throw Error('ROOT_VERIFY_PROJECT_NPMRC_REQUIRES_REVIEW');}catch(e){if(e.code!=='ENOENT')throw e;}
  return {env,inventory,diagnostic:{phase,nodeEnv,sourceEnvFiles:inventory.files.map(f=>f.path),blankedKeys:inventory.keys.filter(k=>!Object.keys(overrides).some(o=>o.toUpperCase()===k.toUpperCase())),overrideKeys:Object.keys(overrides),ambientKeysInherited:0,verifiedExecutablePaths:[process.execPath,overrides.COMSPEC],valuesIncluded:false,rootWrites:false,executionAuthorized:false}};
}
