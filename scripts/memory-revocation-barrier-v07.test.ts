/** Actual SQLite + formal memory functions, synthetic delayed model only.
 * Tests withdrawal while a request is in flight; no network, private material,
 * real user project, browser acceptance, or model-quality claim. */
import {afterAll,beforeEach,expect,it,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {PrismaClient} from '@prisma/client';
import type {EvidenceInput} from '../src/lib/research/types';
const holder=vi.hoisted(()=>({db:null as unknown as PrismaClient,model:vi.fn()}));
vi.mock('@/lib/db',()=>({get prisma(){return holder.db;}}));
vi.mock('../src/lib/research/model',()=>({withResearchModelMaterials:(_ids:string[],fn:()=>unknown)=>fn(),researchJson:holder.model}));
import {createGroup,moveProjectGroup,revokeMaterial} from '../src/lib/research/memory/groups';
import {queryMemory} from '../src/lib/research/memory/query';
import {saveDocumentVersion} from '../src/lib/research/memory/store';
const root=path.resolve(import.meta.dirname,'..');
const home=mkdtempSync(path.join(root,'prisma/backups/verification/memory-revocation-barrier-'));
const sourceFiles=['src/lib/research/memory/query.ts','src/lib/research/memory/groups.ts','src/lib/research/memory/store.ts','prisma/schema.prisma'];
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const sourcePins=()=>Object.fromEntries(sourceFiles.map(f=>[f,sha(readFileSync(path.join(root,f)))]));
const before=sourcePins(),receipts:unknown[]=[];
const guard=(expectedRevision:number)=>({expectedRevision,idempotencyKey:randomUUID()});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}
beforeEach(async()=>{await holder.db?.$disconnect();holder.model.mockReset();vi.stubGlobal('fetch',()=>{throw Error('MEMORY_BARRIER_NETWORK_FORBIDDEN');});});
afterAll(async()=>{await holder.db?.$disconnect();vi.unstubAllGlobals();const after=sourcePins();expect(after).toEqual(before);writeFileSync(path.join(home,'receipt.json'),JSON.stringify({kind:'formal_sqlite_synthetic_model_barrier',finishedAt:new Date().toISOString(),sourceBefore:before,sourceAfter:after,networkCalls:0,realModelCalls:0,productionDatabaseWrites:0,humanAcceptance:false,qualityAcceptance:false,receipts},null,2)+'\n',{flag:'wx'});console.log('MEMORY_BARRIER_RECEIPT',path.join(home,'receipt.json'));});
async function setup(label:string){
  const database=path.join(home,label+'.db'),native=new DatabaseSync(database);
  for(const name of readdirSync(path.join(root,'prisma/migrations')).filter(n=>/^\d/.test(n)).sort())native.exec(readFileSync(path.join(root,'prisma/migrations',name,'migration.sql'),'utf8'));
  native.close();holder.db=new PrismaClient({datasourceUrl:'file:'+database.replaceAll('\\','/')});
  const user=await holder.db.user.create({data:{email:label+'@example.invalid',passwordHash:'synthetic-no-login'}});
  const origin=await holder.db.project.create({data:{userId:user.id,title:'Synthetic origin',ideaDescription:'Fixture only'}});
  const target=await holder.db.project.create({data:{userId:user.id,title:'Synthetic target',ideaDescription:'Fixture only'}});
  const group=await createGroup(user.id,{name:'Synthetic group',...guard(0)});
  await moveProjectGroup(user.id,{projectId:origin.id,groupId:group.id,...guard(0)});
  await moveProjectGroup(user.id,{projectId:target.id,groupId:group.id,...guard(0)});
  const evidence:EvidenceInput={sourceId:'v2ex',externalId:'synthetic-barrier',url:'https://www.v2ex.com/t/synthetic-barrier',text:'Synthetic engineering fixture: notebook workflow. No real participant or demand.',kind:'discussion',language:'en',method:'synthetic_offline',completeness:'full',retrievedAt:new Date(0).toISOString()};
  const stored=await holder.db.$transaction(tx=>saveDocumentVersion(tx,{userId:user.id,projectId:origin.id,evidence}));
  const version=await holder.db.researchDocumentVersion.findUniqueOrThrow({where:{id:stored.versionId}});
  return {user,origin,target,group,stored,version,database};
}
for(const action of ['revoke','move_target','move_origin','unchanged'] as const)it(`fences ${action} after model dispatch and before reuse`,async()=>{
  const f=await setup(action),entered=deferred<any>(),release=deferred<void>(),timeline:Array<{event:string;at:string}>=[];
  const mark=(event:string)=>timeline.push({event,at:new Date().toISOString()});
  holder.model.mockImplementation(async(_user,purpose,_prompt,input,schema)=>{expect(purpose).toBe('memory_applicability');mark('synthetic_model_entered');entered.resolve(input);await release.promise;mark('synthetic_model_response_released');return {data:schema.parse({results:input.candidates.map((c:{versionId:string})=>({versionId:c.versionId,relevant:true,targetMatches:true,marketMatches:true,staleRisk:false,rationale:'Synthetic test response, not real applicability.',limitations:[]}))})};});
  // Attach both handlers before the delayed request so no rejected promise can
  // escape the test. The barrier controls order, not wall-clock sleeps.
  const pending=queryMemory(f.user.id,f.target.id,'notebook',[{language:'en',priority:1}]).then(value=>({value,error:null}),error=>({value:null,error}));
  const input=await entered.promise;expect(input.candidates.map((c:{versionId:string})=>c.versionId)).toEqual([f.stored.versionId]);
  expect(await holder.db.researchMemoryUsage.count()).toBe(0);
  if(action==='revoke'){
    const doc=await holder.db.researchDocument.findUniqueOrThrow({where:{id:f.stored.documentId}});
    await revokeMaterial(f.user.id,{documentId:doc.id,groupId:f.group.id,...guard(doc.revision)});
  }else if(action==='move_target'||action==='move_origin'){
    const projectId=action==='move_target'?f.target.id:f.origin.id;
    const membership=await holder.db.researchGroupMembership.findUniqueOrThrow({where:{projectId}});
    await moveProjectGroup(f.user.id,{projectId,groupId:null,...guard(membership.revision)});
  }
  mark(action==='unchanged'?'authorization_preserved':'revocation_committed');release.resolve();const result=await pending;
  if(action==='unchanged'){
    expect(result.error).toBeNull();expect(result.value).toHaveLength(1);expect(await holder.db.researchMemoryUsage.count()).toBe(1);
  }else{
    expect(result.error).toMatchObject({code:'MEMORY_ACCESS_REVOKED'});expect(result.value).toBeNull();expect(await holder.db.researchMemoryUsage.count()).toBe(0);
    expect(await queryMemory(f.user.id,f.target.id,'notebook',[{language:'en',priority:1}])).toEqual([]);
  }
  expect(holder.model).toHaveBeenCalledTimes(1);
  const preserved=await holder.db.researchDocumentVersion.findUniqueOrThrow({where:{id:f.stored.versionId}});expect(preserved).toEqual(f.version);
  expect(await holder.db.researchEvidence.count()).toBe(0);mark('assertions_completed');
  receipts.push({action,database:path.relative(root,f.database),timeline,model:'synthetic_only',originalVersionUnchanged:true,reused:action==='unchanged',usageRows:await holder.db.researchMemoryUsage.count(),expectedError:action==='unchanged'?null:'MEMORY_ACCESS_REVOKED'});
});
