import type {BoundSelection,BoundStatement} from './bound-evaluation-types';
import {boundMarketKey,boundHash} from './bound-evaluation-identity';
import {registeredTextSlices,type BoundLocatorUnit,type BoundLocatorCheck} from './bound-evaluation-locators';

export const COUNTEREVIDENCE_WITNESS_INSTRUCTION=`This run uses visible-omission-witness-v1. Return omissionWitnesses:[] for every check unless counterevidence=omitted. Omitted means an ACTUALLY VISIBLE decisive contradiction was left unresolved, not that no contrary evidence was collected. For omitted provide one or more {fragmentRef,quoteRef,explanation}: identify the affected same-unit statement fragment, the exact visible contradictory quote (same-unit quoteRef or registered ceN:qN), and explain specifically how it contradicts or qualifies that fragment. No other unit, unknown URL, absent source or generic missing-data disclaimer is a witness. A quote must be read in context; its existence alone is not contradiction. With no visible contrary material use not_available (scope limitation, not proof there is no counterevidence) or not_applicable when this bounded contextual statement makes no broader claim. Not finding opposition must never be reported as omitted opposition. Genuine cited opposition remains a blocker; do not suppress it to pass. Never promote a previously omitted record to pass: a new explicit review is needed.`;

export function registeredCounterevidence(statement:Pick<BoundStatement,'hypothesisId'|'market'>,selections:BoundSelection[]){
  return selections.filter(s=>s.role==='oppose'&&s.hypothesisId===statement.hypothesisId&&boundMarketKey(s.market)===boundMarketKey(statement.market)).sort((a,b)=>boundHash([a.quote,a.source,a.context]).localeCompare(boundHash([b.quote,b.source,b.context]))).map((s,i)=>({selectionRef:s.ref,evidenceId:s.evidenceId,role:s.role,sourceRef:s.sourceRef,source:s.source,context:s.context,quotes:registeredTextSlices(s.quote,600,64).map((q,j)=>({quoteRef:`ce${i}:q${j}`,...q}))}));
}

/** A locator + explanation is necessary, not sufficient semantic proof. */
export function assertCounterevidenceWitnesses(statement:BoundStatement,unit:BoundLocatorUnit,check:BoundLocatorCheck,selections:BoundSelection[]){
  const opposing=registeredCounterevidence(statement,selections),witnesses=check.omissionWitnesses;
  if(!Array.isArray(witnesses))throw Error('BOUND_OMISSION_WITNESS_REQUIRED');
  if(check.applicability.counterevidence==='omitted'?!witnesses.length:witnesses.length>0)throw Error('BOUND_OMISSION_WITNESS_DISPOSITION');
  if(check.applicability.counterevidence==='not_available'&&opposing.length)throw Error('BOUND_VISIBLE_COUNTEREVIDENCE_NOT_UNAVAILABLE');
  const quotes=new Map([...unit.originals.flatMap(o=>o.quotes),...opposing.flatMap(o=>o.quotes)].map(q=>[q.quoteRef,q]));
  const seen=new Set<string>();for(const w of witnesses){const identity=JSON.stringify([w.fragmentRef,w.quoteRef]);
    if(!unit.fragments.some(f=>f.fragmentRef===w.fragmentRef)||!quotes.has(w.quoteRef)||!w.explanation?.trim()||w.explanation.trim().length<24||seen.has(identity))throw Error('BOUND_OMISSION_WITNESS_NOT_VISIBLE');seen.add(identity);
  }
  return opposing;
}
