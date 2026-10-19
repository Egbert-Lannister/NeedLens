// Offline constructor/guard tests. One local Node preload subprocess; no DB/HTTP/DNS.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {BATCH,MODES,OWNER,PROJECT,PORT,HISTORIC,OBJECTIVES,paths,environment,assertMilestone,assertBuildIdentity} from './ui-engine-rollback-acceptance-v07.mjs';
import {EMPTY_ENV} from './ui-memory-move-acceptance-v07.mjs';
const {hostOnly,checkHttp,checkSocket}=createRequire(import.meta.url)('./fixture-loopback-only-v07.cjs');

test('all defaults use only the fixed new DB and synthetic credentials, never inherited provider settings',()=>{
  const p=paths('WORKSPACE/Need2Code');
  assert.match(p.database,/verification-v07-ui-engine-rollback-20261004-r3[\\/]ui\.db$/);
  assert.equal(BATCH,'verification-v07-ui-engine-rollback-20261004-r3');
  assert.equal(PORT,3068);assert.equal(OWNER,'v07-ui-owner');assert.equal(PROJECT,'ui-engine-rollback-project');
  for(const mode of Object.keys(MODES)){
    const env=environment({PATH:'local-path',DATABASE_URL:'file:real.db',OPENAI_API_KEY:'secret',UNKNOWN_API_KEY:'secret',NODE_OPTIONS:'--require unsafe',HTTPS_PROXY:'secret'},p,mode);
    assert.equal(env.PATH,'local-path');assert.equal(env.RESEARCH_AGENT_ENGINE,mode);
    assert.equal(env.UNKNOWN_API_KEY,undefined);assert.equal(env.NEXTAUTH_URL,'http://localhost:3068');
    assert.equal(env.V07_UI_FIXTURE_FOLDER,p.folder);assert.equal(env.DATABASE_URL,`file:${p.database.replaceAll('\\','/')}`);
    for(const key of EMPTY_ENV)assert.equal(env[key],'');
    assert.equal(env.N2C_FIXTURE_LOOPBACK_ONLY,'1');assert.match(env.NODE_OPTIONS,/fixture-loopback-only-v07\.cjs/);
    assert(!env.NODE_OPTIONS.includes('\\'),'Node preload path must not contain Windows escape characters');
    assert.doesNotMatch(env.NODE_OPTIONS,/unsafe/);assert.equal(env.NEXT_TELEMETRY_DISABLED,'1');
  }
  assert.throws(()=>environment({},p,'unknown'));
});
test('real local Node starts with the exact Windows-safe preloader and blocks external calls before transport',()=>{
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),env=environment(process.env,paths(root),'v3');
  const code=String.raw`
    const assert=require('node:assert/strict');
    assert.equal(process.env.N2C_FIXTURE_LOOPBACK_ONLY,'1');
    assert.equal(process.env.OPENAI_API_KEY,'');
    assert.throws(()=>fetch('https://synthetic-preload.invalid/never-connect'),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);
    assert.throws(()=>require('node:http').request('http://synthetic-preload.invalid/never-connect'),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);
    assert.throws(()=>require('node:dns').lookup('synthetic-preload.invalid'),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);
    assert.throws(()=>require('node:net').connect({host:'198.51.100.1',port:1}),/SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED/);
    process.stdout.write('SYNTHETIC_PRELOADER_PASS');
  `;
  assert.equal(execFileSync(process.execPath,['--input-type=commonjs','--eval',code],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:10000}),'SYNTHETIC_PRELOADER_PASS');
});
const history=Object.fromEntries(Object.values(HISTORIC).map(id=>[id,{ValidationRun:[{id,hash:`unchanged-${id}`}]}]));
function state(modes=[]){return {history:structuredClone(history),runs:[...Object.entries(HISTORIC).map(([mode,id])=>({id,objective:`Synthetic old ${mode}`,engineVersion:MODES[mode],serverAdvance:false})),...modes.map(mode=>({id:`new-${mode}`,objective:OBJECTIVES[mode],engineVersion:MODES[mode],serverAdvance:mode==='legacy'}))]};}
test('milestones verify engine routing without implying model, source or browser acceptance',()=>{
  assertMilestone(state(),{history},'initial');
  for(const mode of Object.keys(MODES))assertMilestone(state([mode]),{history},mode);
  assertMilestone(state(Object.keys(MODES)),{history},'all');
  assert.throws(()=>assertMilestone(state(['v3']),{history},'all'));
  assert.throws(()=>assertMilestone(state(['v3']),{history},'initial'));
  assert.throws(()=>assertMilestone(state(),{history},'invented'));
});
test('rejects historical rewrites, wrong default routing, background v3 and duplicate run creation',()=>{
  const edited=state(['v3']);edited.history[HISTORIC.v2].ValidationRun[0].hash='rewritten';assert.throws(()=>assertMilestone(edited,{history},'v3'));
  const wrong=state(['v2']);wrong.runs.at(-1).engineVersion=3;assert.throws(()=>assertMilestone(wrong,{history},'v2'));
  const background=state(['v3']);background.runs.at(-1).serverAdvance=true;assert.throws(()=>assertMilestone(background,{history},'v3'));
  const duplicate=state(['v2','v2']);assert.throws(()=>assertMilestone(duplicate,{history},'v2'));
  const unknown=state(['legacy']);unknown.runs.at(-1).objective='Unregistered research';assert.throws(()=>assertMilestone(unknown,{history},'legacy'));
});
test('loopback guard rejects host tricks, remote transports and socket-path HTTP without making calls',()=>{
  for(const host of ['localhost','LOCALHOST','127.0.0.1','::1','[::1]','localhost:3068','127.0.0.1:3068','[::1]:3068'])assert.equal(hostOnly(host),true,host);
  for(const host of ['example.invalid','localhost.example.invalid','127.0.0.1.example.invalid','localhost@remote.invalid','0.0.0.0','192.168.1.1','::ffff:192.168.1.1','https://localhost'])assert.equal(hostOnly(host),false,host);
  for(const args of [['http://localhost:3068'],[new URL('http://127.0.0.1:3068')],[{host:'localhost:3068'}],[{hostname:'::1',port:3068}]])assert.doesNotThrow(()=>checkHttp(args));
  for(const args of [['https://example.invalid'],['http://localhost@external.invalid'],[{hostname:'localhost',host:'external.invalid'}],[{socketPath:'local.sock'}]])assert.throws(()=>checkHttp(args));
  for(const args of [[3068,'127.0.0.1'],[{port:3068,host:'localhost'}],[[{port:3068,host:'::1'}]]])assert.doesNotThrow(()=>checkSocket(args));
  for(const args of [[443,'external.invalid'],[{port:443,host:'198.51.100.1'}],[[{port:443,host:'external.invalid'}]]])assert.throws(()=>checkSocket(args));
  if(process.platform==='win32'){
    assert.doesNotThrow(()=>checkSocket([{path:'\\\\.\\pipe\\synthetic-prisma'}]));
    assert.throws(()=>checkSocket([{path:'\\\\remote-host\\pipe\\anything'}]));
  }
});
test('refuses changed source, build ID or either static build manifest, never a notice-only baseline',()=>{
  const identity={protocol:'ui-rollback-build-identity-v1',buildId:'synthetic-build',buildIdSha256:'a'.repeat(64),sourceSha256:'b'.repeat(64),buildManifestSha256:'c'.repeat(64),appPathsManifestSha256:'d'.repeat(64)};
  assertBuildIdentity(structuredClone(identity),identity);
  for(const field of ['buildId','buildIdSha256','sourceSha256','buildManifestSha256','appPathsManifestSha256'])assert.throws(()=>assertBuildIdentity({...identity,[field]:'e'.repeat(64)},identity));
  assert.throws(()=>assertBuildIdentity(identity,undefined));
  assert.throws(()=>assertBuildIdentity(identity,{sourceSha256Notice:'some reviewed build'}));
  for(const field of ['buildIdSha256','sourceSha256','buildManifestSha256','appPathsManifestSha256'])assert.throws(()=>assertBuildIdentity(identity,{...identity,[field]:'unknown'}));
});
