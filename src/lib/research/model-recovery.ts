/** Versioned, owner-scoped physical-call journal. No request bodies or secrets.
 * A reserved attempt survives process loss as unknown and consumes its slot.
 * Completed response replay is revalidated by model.ts; it is not a new fact. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { UsageRecord } from "./types";
import {assertInflightOwner,inflightWorkSchema} from "./v3/inflight-work";

export const MODEL_RECOVERY_PROTOCOL = "persistent-model-attempts-v1";
type TransactionPhase =
  | "model.begin" | "model.begin.fence" | "model.begin.authorize" | "model.begin.read" | "model.begin.reserve" | "model.begin.final_fence"
  | "model.finish" | "model.finish.fence" | "model.finish.read" | "model.finish.authorize_first" | "model.finish.usage"
  | "model.finish.authorize_final" | "model.finish.discard_usage" | "model.finish.save" | "model.finish.final_fence"
  | "model.replay" | "model.replay.authorize"
  | "controller.commit" | "controller.commit.fence" | "controller.commit.work" | "controller.commit.final_fence"
  | "controller.authorize" | "review.context" | "review.context.owner" | "review.context.plan" | "review.context.evidence"
  | "review.context.claims" | "review.context.gaps" | "review.context.processed" | "review.context.previous"
  | "review.context.materials" | "review.context.parent" | "review.context.fingerprint";
/** Explicit, body-free diagnostics. Never log inputs, IDs, errors or credentials;
 * logging failures must not change transaction success, rollback or authority. */
export async function timeResearchTransactionPhase<T>(phase: TransactionPhase, operation: () => T | Promise<T>): Promise<T> {
  if (process.env.RESEARCH_TRANSACTION_TIMING !== "1") return operation();
  const started = performance.now();
  let outcome: "success" | "error" = "error";
  try { const result = await operation(); outcome = "success"; return result; }
  finally {
    try { console.info(JSON.stringify({ protocol: "research-transaction-timing-v1", phase, durationMs: Math.round((performance.now() - started) * 1000) / 1000, outcome })); }
    catch { /* Observation cannot revoke or authorize a commit. */ }
  }
}
export type ModelRecoveryContext = {
  ownerId: string; runId: string; revision: number; leaseToken: string;
  /** Server-owned work identity: collection task ID, analysis work-key batch,
   * semantic/fidelity unit fingerprint batch, or bound task ID + input hash.
   * Do not use a request idempotency key, lease token, timestamp or retry count. */
  logicalTaskKey: string;
  /** Exact started-row IDs approved by the explicit resume transaction. An
   * approval never grants authority over a later unknown physical attempt. */
  allowedUnknownAttemptIds: readonly string[];
};
type Context = ModelRecoveryContext & { ordinal: number };
const contexts = new AsyncLocalStorage<Context>();
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export class ModelRecoveryError extends Error {
  constructor(public code: string) { super(code); this.name = "ModelRecoveryError"; }
}
function ensure(value: unknown, code: string): asserts value { if (!value) throw new ModelRecoveryError(code); }
/** Hash explicit server selected identity fields; callers own their stability. */
export function researchLogicalTaskKey(kind: string, identity: unknown): string {
  ensure(/^[a-z][a-z0-9_-]{0,63}$/.test(kind), "MODEL_RECOVERY_TASK_KIND");
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,canonical(v)])) : value;
  return hash(JSON.stringify({ kind, identity: canonical(identity) }));
}
export function withResearchModelRecovery<T>(scope: ModelRecoveryContext, operation: () => Promise<T>): Promise<T> {
  ensure(scope.ownerId && scope.runId && Number.isSafeInteger(scope.revision) && scope.revision > 0 && scope.leaseToken && hex(scope.logicalTaskKey) && Array.isArray(scope.allowedUnknownAttemptIds) && scope.allowedUnknownAttemptIds.every(id=>typeof id === "string" && id.length>0) && new Set(scope.allowedUnknownAttemptIds).size===scope.allowedUnknownAttemptIds.length, "MODEL_RECOVERY_SCOPE");
  ensure(!contexts.getStore(), "MODEL_RECOVERY_NESTED_SCOPE");
  return contexts.run({ ...scope, ordinal: 0 }, operation);
}
export type PersistentModelCall = ModelRecoveryContext & { ordinal: number; purpose: string; scope: string };
export function nextPersistentModelCall(userId: string, purpose: string): PersistentModelCall | undefined {
  const context = contexts.getStore(); if (!context) return;
  ensure(userId === context.ownerId && /^[a-zA-Z0-9_:-]{1,128}$/.test(purpose), "MODEL_RECOVERY_CALL_OWNER");
  const ordinal = context.ordinal++;
  return { ...context, ordinal, purpose, scope: `research-model:v1:${context.runId}:${context.revision}:${context.logicalTaskKey}:${ordinal}` };
}
export type PersistedModelResponse = {
  content: string; finishReason: string | null;
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
};
type Attempt = {
  protocol: typeof MODEL_RECOVERY_PROTOCOL; runId: string; revision: number; logicalTaskKey: string;
  ordinal: number; purpose: string; physicalAttempt: number; leaseTokenSha256: string;
  requestSha256: string; targetSha256: string; status: "started" | "inherited_unknown" | "inherited_retry" | "response" | "response_discarded" | "transport_failed";
  startedAt: string; finishedAt?: string; unknownOutcomePossible: boolean;
  response?: PersistedModelResponse; responseSha256?: string; usageId?: string;
  retryable?: boolean; retryNotBefore?: string; errorCode?: string; httpStatus?: number;
  predecessor?: SourceTransitionPredecessor;
};
export type SourceTransitionPredecessor = {
  protocol: "reviewed-source-transition-v1" | "reviewed-source-transition-v2"; sourceManifestSha256: string; sourceExecution: string;
  sourceRequestSha256: string; sourceCodeSha256: string; targetCodeSha256: string;
  sourceCallNumber: number; priorPhysicalAttempts: number; lastObservedAt: string;
  sourceTaskKeys: string[]; successorTaskKeys: string[]; mappingSha256: string;
};
export type ModelAttemptTicket = { call: PersistentModelCall; id: string; requestHash: string; attempt: Attempt; replay?: PersistedModelResponse };
function attemptOf(result: string): Attempt {
  let value: Attempt;
  try { value = JSON.parse(result); } catch { throw new ModelRecoveryError("MODEL_RECOVERY_CORRUPT_ATTEMPT"); }
  ensure(value.protocol === MODEL_RECOVERY_PROTOCOL && ["started", "inherited_unknown", "inherited_retry", "response", "response_discarded", "transport_failed"].includes(value.status) && hex(value.requestSha256) && hex(value.targetSha256) && Number.isSafeInteger(value.physicalAttempt) && value.physicalAttempt >= 1 && value.physicalAttempt <= 3, "MODEL_RECOVERY_CORRUPT_ATTEMPT");
  if (value.status === "response") ensure(value.response && value.responseSha256 === hash(JSON.stringify(value.response)) && value.finishedAt && value.usageId, "MODEL_RECOVERY_CORRUPT_RESPONSE");
  if(value.status==="response_discarded")ensure(!value.response&&hex(value.responseSha256)&&value.finishedAt&&value.usageId&&value.unknownOutcomePossible===false&&value.retryable===false,"MODEL_RECOVERY_CORRUPT_DISCARDED_RESPONSE");
  if(value.retryNotBefore!==undefined)ensure(value.status==="transport_failed"&&value.retryable===true&&Number.isFinite(Date.parse(value.retryNotBefore)),"MODEL_RECOVERY_CORRUPT_RETRY_DEADLINE");
  if(["inherited_unknown","inherited_retry"].includes(value.status))assertTransitionPredecessor(value.predecessor);
  return value;
}
async function fence(tx: Prisma.TransactionClient, call: ModelRecoveryContext) {
  const current = () => ({ id: call.runId, engineVersion: 3, project: { userId: call.ownerId }, leaseToken: call.leaseToken, leaseUntil: { gt: new Date() }, status: { notIn: ["paused", "cancelled", "completed"] } });
  // First acquire SQLite's write lock, then inspect revision/owner under it.
  const changed = await tx.validationRun.updateMany({ where: current(), data: { leaseToken: call.leaseToken } });
  ensure(changed.count === 1, "MODEL_RECOVERY_STALE_LEASE");
  const run = await tx.validationRun.findFirst({ where: current() });
  ensure(run && JSON.parse(run.researchState).revision === call.revision, "MODEL_RECOVERY_STALE_LEASE");
}
/** Reserve before network. All prior statuses count, including 429/5xx and unknown. */
export async function beginPersistentModelAttempt(call: PersistentModelCall | undefined, requestSha256: string, target: { endpoint: string; model: string }, authorize?: (tx: Prisma.TransactionClient) => Promise<void>): Promise<ModelAttemptTicket | undefined> {
  if (!call) return;
  ensure(hex(requestSha256) && target.endpoint && target.model, "MODEL_RECOVERY_REQUEST_IDENTITY");
  const targetSha256 = hash(JSON.stringify(target)), requestHash = hash(JSON.stringify({ requestSha256, targetSha256, purpose: call.purpose }));
  return timeResearchTransactionPhase("model.begin", () => prisma.$transaction(async tx => {
    await timeResearchTransactionPhase("model.begin.fence", () => fence(tx, call));
    const state=JSON.parse((await tx.validationRun.findUniqueOrThrow({where:{id:call.runId}})).researchState);
    if(state.inflightWork){const work=inflightWorkSchema.parse(state.inflightWork);assertInflightOwner(work,call.ownerId,call.runId,call.revision);ensure(work.status==="ready"&&work.logicalTaskKey===call.logicalTaskKey&&(call.ordinal!==0||work.requestSha256===requestSha256),"MODEL_RECOVERY_INFLIGHT_WORK_CHANGED");}
    await timeResearchTransactionPhase("model.begin.authorize", () => authorize?.(tx));
    const rows = await timeResearchTransactionPhase("model.begin.read", () => tx.researchMemoryOperation.findMany({ where: { userId: call.ownerId, scope: call.scope }, orderBy: { key: "asc" } }));
    const attempts = rows.map((row,index) => { const attempt=attemptOf(row.result); ensure(row.key === String(index + 1) && row.requestHash === requestHash && attempt.requestSha256 === requestSha256 && attempt.targetSha256 === targetSha256 && attempt.purpose === call.purpose && attempt.runId === call.runId && attempt.revision === call.revision && attempt.logicalTaskKey === call.logicalTaskKey && attempt.ordinal === call.ordinal && attempt.physicalAttempt === index + 1, "MODEL_RECOVERY_REQUEST_CHANGED"); return { row, attempt }; });
    const cached = attempts.find(x => x.attempt.status === "response");
    if (cached) { await fence(tx, call); return { call, id: cached.row.id, requestHash, attempt: cached.attempt, replay: cached.attempt.response }; }
    const unknown = attempts.filter(x => ["started","inherited_unknown"].includes(x.attempt.status));
    if (unknown.length) {
      ensure(unknown.every(x=>x.attempt.leaseTokenSha256 !== hash(call.leaseToken)), "MODEL_RECOVERY_CALL_ALREADY_INFLIGHT");
      ensure(unknown.every(x=>call.allowedUnknownAttemptIds.includes(x.row.id)), "MODEL_RECOVERY_UNKNOWN_REQUIRES_RESUME");
    }
    ensure(attempts.length < 3, "MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED");
    ensure(!attempts.some(x=>x.attempt.status === "response_discarded"||x.attempt.status === "transport_failed" && x.attempt.retryable !== true), "MODEL_RECOVERY_TERMINAL_FAILURE");
    // Wall-clock deadline survives the process that was sleeping. A backwards
    // clock jump remains blocked; no new request is reserved during embargo.
    ensure(attempts.every(x=>!x.attempt.retryNotBefore||Date.parse(x.attempt.retryNotBefore)<=Date.now()),"MODEL_RECOVERY_RETRY_NOT_BEFORE");
    const attempt: Attempt = { protocol: MODEL_RECOVERY_PROTOCOL, runId: call.runId, revision: call.revision, logicalTaskKey: call.logicalTaskKey, ordinal: call.ordinal, purpose: call.purpose, physicalAttempt: attempts.length + 1, leaseTokenSha256: hash(call.leaseToken), requestSha256, targetSha256, status: "started", startedAt: new Date().toISOString(), unknownOutcomePossible: true };
    const row = await timeResearchTransactionPhase("model.begin.reserve", () => tx.researchMemoryOperation.create({ data: { userId: call.ownerId, scope: call.scope, key: String(attempt.physicalAttempt), requestHash, result: JSON.stringify(attempt) } }));
    if (unknown.length) await tx.researchMemoryAudit.create({ data: { userId: call.ownerId, action: "model_unknown_attempt_inherited", targetId: call.runId, data: JSON.stringify({ protocol: MODEL_RECOVERY_PROTOCOL, revision: call.revision, logicalTaskKey: call.logicalTaskKey, ordinal: call.ordinal, unknownAttemptIds: unknown.map(x=>x.row.id), successorAttemptId: row.id, priorOutcomesPreserved: true, costsRemainUnknown: true }) } });
    await timeResearchTransactionPhase("model.begin.final_fence", () => fence(tx, call)); return { call, id: row.id, requestHash, attempt };
  }, { timeout: 15000 }));
}
/** Completion and usage are one fenced commit. Stale executors cannot overwrite
 * started/unknown, and replay never inserts another usage row. */
export async function finishPersistentModelAttempt(ticket: ModelAttemptTicket | undefined, result: { response?: PersistedModelResponse; retryable: boolean; retryNotBefore?: string; errorCode?: string; httpStatus?: number }, usage: UsageRecord, authorize?: (tx: Prisma.TransactionClient) => Promise<void>): Promise<boolean> {
  if (!ticket) return false;
  ensure(result.retryNotBefore===undefined||result.retryable&&!result.response&&Number.isFinite(Date.parse(result.retryNotBefore)),"MODEL_RECOVERY_RETRY_DEADLINE_INVALID");
  if (ticket.replay) { await timeResearchTransactionPhase("model.replay", () => prisma.$transaction(async tx=>{await fence(tx,ticket.call);await timeResearchTransactionPhase("model.replay.authorize",()=>authorize?.(tx));await fence(tx,ticket.call);},{timeout:15000})); return true; }
  const authorizationError = await timeResearchTransactionPhase("model.finish", () => prisma.$transaction(async tx => {
    await timeResearchTransactionPhase("model.finish.fence", () => fence(tx, ticket.call));
    const row = await timeResearchTransactionPhase("model.finish.read", () => tx.researchMemoryOperation.findUnique({ where: { id: ticket.id } }));
    ensure(row && row.userId === ticket.call.ownerId && row.scope === ticket.call.scope && row.requestHash === ticket.requestHash && row.result === JSON.stringify(ticket.attempt), "MODEL_RECOVERY_ATTEMPT_CHANGED");
    let denied:unknown;try{await timeResearchTransactionPhase("model.finish.authorize_first",()=>authorize?.(tx));}catch(error){denied=error;}
    const recorded = await timeResearchTransactionPhase("model.finish.usage", () => tx.researchUsage.create({ data: { runId: ticket.call.runId, revision: ticket.call.revision, purpose: usage.purpose, model: usage.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens, durationMs: usage.durationMs, estimatedCostUsd: usage.estimatedCostUsd, status: usage.status } }));
    const next: Attempt = { ...ticket.attempt, finishedAt: new Date().toISOString(), status: result.response ? "response" : "transport_failed", unknownOutcomePossible: !result.response, usageId: recorded.id, ...(result.response ? { response: result.response, responseSha256: hash(JSON.stringify(result.response)) } : { retryable: result.retryable, ...(result.retryNotBefore?{retryNotBefore:result.retryNotBefore}:{}), ...(result.errorCode && /^[A-Z][A-Z0-9_]{0,79}$/.test(result.errorCode) ? { errorCode: result.errorCode } : {}), ...(Number.isInteger(result.httpStatus) ? { httpStatus: result.httpStatus } : {}) }) };
    // Revocation rejects content, not accounting for a physical call that has
    // already occurred. Keep safe usage + response hash under the current lease.
    if(!denied)try{await timeResearchTransactionPhase("model.finish.authorize_final",()=>authorize?.(tx));}catch(error){denied=error;}
    if(denied){delete next.response;delete next.retryNotBefore;next.retryable=false;next.errorCode="MODEL_RESPONSE_AUTHORIZATION_REVOKED";next.status=result.response?"response_discarded":"transport_failed";await timeResearchTransactionPhase("model.finish.discard_usage",()=>tx.researchUsage.update({where:{id:recorded.id},data:{status:"failed"}}));}
    const saved = await timeResearchTransactionPhase("model.finish.save", () => tx.researchMemoryOperation.updateMany({ where: { id: row.id, requestHash: row.requestHash, result: row.result }, data: { result: JSON.stringify(next) } }));
    ensure(saved.count === 1, "MODEL_RECOVERY_ATTEMPT_CHANGED"); await timeResearchTransactionPhase("model.finish.final_fence", () => fence(tx, ticket.call));return denied;
  }, { timeout: 15000 }));
  if(authorizationError)throw authorizationError;
  return true;
}
/** All body-bearing model journal rows must be purged when any source in the
 * run is purged; hashes/IDs-only audit records may remain. */
export async function purgeResearchModelResponses(tx: Prisma.TransactionClient, ownerId: string, runIds: readonly string[]): Promise<number> {
  let deleted=0; for (const runId of new Set(runIds)) deleted += (await tx.researchMemoryOperation.deleteMany({ where: { userId: ownerId, scope: { startsWith: `research-model:v1:${runId}:` } } })).count;
  return deleted;
}
/** Called inside the explicit owner/revision resume transaction. It grants no
 * authority by itself, returns IDs only, and never includes response bodies. */
export async function pendingUnknownModelAttemptIds(tx: Prisma.TransactionClient, ownerId: string, runId: string, revision: number): Promise<string[]> {
  ensure(ownerId && runId && Number.isSafeInteger(revision) && revision>0,"MODEL_RECOVERY_SCOPE");
  const run=await tx.validationRun.findFirst({where:{id:runId,engineVersion:3,project:{userId:ownerId}}});
  ensure(run && JSON.parse(run.researchState).revision===revision,"MODEL_RECOVERY_RESUME_OWNER");
  const rows=await tx.researchMemoryOperation.findMany({where:{userId:ownerId,scope:{startsWith:`research-model:v1:${runId}:${revision}:`}},orderBy:{id:"asc"}}),ids:string[]=[];
  for(const row of rows){const a=attemptOf(row.result);ensure(a.runId===runId&&a.revision===revision&&hex(a.logicalTaskKey)&&Number.isSafeInteger(a.ordinal)&&a.ordinal>=0&&row.scope===`research-model:v1:${runId}:${revision}:${a.logicalTaskKey}:${a.ordinal}`&&row.key===String(a.physicalAttempt)&&row.requestHash===hash(JSON.stringify({requestSha256:a.requestSha256,targetSha256:a.targetSha256,purpose:a.purpose})),"MODEL_RECOVERY_CORRUPT_ATTEMPT");if(["started","inherited_unknown"].includes(a.status)){ensure(a.unknownOutcomePossible===true&&hex(a.leaseTokenSha256)&&!a.finishedAt&&!a.response&&!a.usageId,"MODEL_RECOVERY_CORRUPT_UNKNOWN");ids.push(row.id);}}
  return ids;
}
function assertTransitionPredecessor(p:SourceTransitionPredecessor|undefined):asserts p is SourceTransitionPredecessor{
  ensure(p&&["reviewed-source-transition-v1","reviewed-source-transition-v2"].includes(p.protocol)&&[p.sourceManifestSha256,p.sourceRequestSha256,p.sourceCodeSha256,p.targetCodeSha256,p.mappingSha256].every(hex)&&p.sourceCodeSha256!==p.targetCodeSha256&&/^[\w-]+$/.test(p.sourceExecution)&&Number.isSafeInteger(p.sourceCallNumber)&&p.sourceCallNumber>=p.priorPhysicalAttempts&&Number.isSafeInteger(p.priorPhysicalAttempts)&&p.priorPhysicalAttempts>=1&&p.priorPhysicalAttempts<=3&&Number.isFinite(Date.parse(p.lastObservedAt)),"MODEL_RECOVERY_SOURCE_TRANSITION_PROOF");
  ensure(Array.isArray(p.sourceTaskKeys)&&p.sourceTaskKeys.length>0&&new Set(p.sourceTaskKeys).size===p.sourceTaskKeys.length&&Array.isArray(p.successorTaskKeys)&&new Set(p.successorTaskKeys).size===p.successorTaskKeys.length&&p.sourceTaskKeys.every(k=>typeof k==="string"&&k.length>0&&p.successorTaskKeys.includes(k))&&(p.protocol==="reviewed-source-transition-v1"||JSON.stringify(p.sourceTaskKeys)===JSON.stringify(p.successorTaskKeys)),"MODEL_RECOVERY_SOURCE_TRANSITION_COVERAGE");
}
/** INTERNAL offline-reviewed adapter only. Not an HTTP/input tool. The adapter
 * proves frozen old request bytes and selector key coverage before this import.
 * This records quota inheritance, never fabricates a response or old completion. */
export async function registerSourceTransitionUnknown(tx:Prisma.TransactionClient,call:PersistentModelCall,input:{requestSha256:string;target:{endpoint:string;model:string};predecessor:SourceTransitionPredecessor}):Promise<string[]>{
  assertTransitionPredecessor(input.predecessor);ensure(input.predecessor.protocol==="reviewed-source-transition-v2","MODEL_RECOVERY_SOURCE_TRANSITION_EXACT_PROTOCOL_REQUIRED");ensure(call.ordinal===0&&hex(input.requestSha256)&&input.target.endpoint&&input.target.model,"MODEL_RECOVERY_SOURCE_TRANSITION_SCOPE");await fence(tx,call);
  const p=input.predecessor,targetSha256=hash(JSON.stringify(input.target)),requestHash=hash(JSON.stringify({requestSha256:input.requestSha256,targetSha256,purpose:call.purpose}));
  const run=await tx.validationRun.findUniqueOrThrow({where:{id:call.runId}}),state=JSON.parse(run.researchState),work=inflightWorkSchema.parse(state.inflightWork);
  assertInflightOwner(work,call.ownerId,call.runId,call.revision);
  ensure(JSON.stringify(work.taskKeys)===JSON.stringify(p.sourceTaskKeys)&&Object.entries(work.source).every(([key,value])=>p[key as keyof SourceTransitionPredecessor]===value),"MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED");
  if(work.status==="ready"){
    ensure(work.logicalTaskKey===call.logicalTaskKey&&work.requestSha256===input.requestSha256&&work.mappingSha256===p.mappingSha256,"MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED");
    const existing=await tx.researchMemoryOperation.findMany({where:{userId:call.ownerId,scope:call.scope},orderBy:{key:"asc"}});
    ensure(existing.length>=p.priorPhysicalAttempts,"MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED");
    const inherited=existing.slice(0,p.priorPhysicalAttempts);
    for(let n=0;n<inherited.length;n++){const attempt=attemptOf(inherited[n].result);ensure(inherited[n].key===String(n+1)&&inherited[n].requestHash===requestHash&&attempt.physicalAttempt===n+1&&JSON.stringify(attempt.predecessor)===JSON.stringify(p)&&["inherited_unknown","inherited_retry"].includes(attempt.status),"MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED");}
    return inherited.map(row=>row.id);
  }
  ensure(await tx.researchMemoryOperation.count({where:{userId:call.ownerId,scope:call.scope}})===0,"MODEL_RECOVERY_SOURCE_TRANSITION_ALREADY_STARTED");
  // Unique import claim prevents one old unknown from funding different tasks
  // within this database. Runtime also holds a cross-batch parent claim.
  await tx.researchMemoryOperation.create({data:{userId:call.ownerId,scope:`research-model-transition:v1:${call.runId}:${call.revision}`,key:hash(JSON.stringify([p.sourceManifestSha256,p.sourceExecution,p.sourceCallNumber])),requestHash:p.mappingSha256,result:JSON.stringify({protocol:p.protocol,logicalTaskKey:call.logicalTaskKey,sourceRequestSha256:p.sourceRequestSha256,targetRequestSha256:input.requestSha256,originalOutcome:"unknown",responseReused:false})}});
  const ids:string[]=[];for(let n=1;n<=p.priorPhysicalAttempts;n++){
    const attempt:Attempt={protocol:MODEL_RECOVERY_PROTOCOL,runId:call.runId,revision:call.revision,logicalTaskKey:call.logicalTaskKey,ordinal:0,purpose:call.purpose,physicalAttempt:n,leaseTokenSha256:hash(`external-source:${p.sourceManifestSha256}:${p.sourceExecution}`),requestSha256:input.requestSha256,targetSha256,status:n===p.priorPhysicalAttempts?"inherited_unknown":"inherited_retry",startedAt:p.lastObservedAt,unknownOutcomePossible:true,predecessor:p};
    const row=await tx.researchMemoryOperation.create({data:{userId:call.ownerId,scope:call.scope,key:String(n),requestHash,result:JSON.stringify(attempt)}});ids.push(row.id);
  }
  state.inflightWork=inflightWorkSchema.parse({...work,status:"ready",logicalTaskKey:call.logicalTaskKey,requestSha256:input.requestSha256,mappingSha256:p.mappingSha256});
  await tx.validationRun.update({where:{id:call.runId},data:{researchState:JSON.stringify(state)}});
  await tx.researchMemoryAudit.create({data:{userId:call.ownerId,action:"model_source_transition_unknown_inherited",targetId:call.runId,data:JSON.stringify({protocol:p.protocol,revision:call.revision,logicalTaskKey:call.logicalTaskKey,mappingSha256:p.mappingSha256,oldRequestSha256:p.sourceRequestSha256,newRequestSha256:input.requestSha256,attemptIds:ids,remainingPhysicalAttempts:3-p.priorPhysicalAttempts,responseReused:false,originalOutcome:"unknown"})}});await fence(tx,call);return ids;
}
