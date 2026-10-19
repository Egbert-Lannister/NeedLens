import { MODEL_RECOVERY_PROTOCOL } from "../model-recovery";
import type { SourceStatus } from "../types";

type RecoveryState={modelRecoveryPolicy?:string};
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
/** Only database set projections are canonicalized. Never sort source text,
 * citations, plan priority, model output or historical unmarked work. */
export function stableRecoveryRows<T extends {id:string;createdAt:Date}>(state:RecoveryState,rows:T[]):T[]{
  return state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?[...rows].sort((a,b)=>a.createdAt.getTime()-b.createdAt.getTime()||compare(a.id,b.id)):rows;
}
export function stableRecoverySet<T>(state:RecoveryState,rows:T[],key:(row:T)=>string):T[]{
  return state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?[...rows].sort((a,b)=>compare(key(a),key(b))):rows;
}
/** Observation clocks stay in run state and source audit, not semantic payloads. */
export function stableRecoveryCapabilities(state:RecoveryState,statuses:SourceStatus[]):SourceStatus[]{
  if(state.modelRecoveryPolicy!==MODEL_RECOVERY_PROTOCOL)return statuses;
  return statuses.map(status=>{const {checkedAt,...capability}=status;void checkedAt;return capability;}).sort((a,b)=>compare(a.sourceId,b.sourceId));
}
