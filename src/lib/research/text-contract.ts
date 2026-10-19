import { AsyncLocalStorage } from "node:async_hooks";
import { ZodError, type ZodIssue, type ZodType, type ZodTypeAny } from "zod";
import { assertResearchTextPolicy, RESEARCH_AUTHORED_TEXT_BYTES, RESEARCH_RESPONSE_BYTES, RESEARCH_TEXT_SCHEMA_TAG, type ResearchTextPolicy } from "./text-contract-schema";
export * from "./text-contract-schema";

const activePolicy=new AsyncLocalStorage<ResearchTextPolicy|undefined>();
export function currentResearchTextPolicy(){return activePolicy.getStore();}
export function withResearchTextPolicy<T>(policy:ResearchTextPolicy|undefined,fn:()=>T):T{
  assertResearchTextPolicy(policy);return activePolicy.run(policy,fn);
}
/** A server-created explicit factory is sufficient to activate resource
 * protection for direct helpers too. This never changes an old field schema. */
export function researchSchemaTextPolicy(schema?:ZodTypeAny):ResearchTextPolicy|undefined{
  if(!schema)return undefined;
  if(schema.description?.startsWith(RESEARCH_TEXT_SCHEMA_TAG)){
    const policy=(JSON.parse(schema.description.slice(RESEARCH_TEXT_SCHEMA_TAG.length)) as {policy:unknown}).policy;
    assertResearchTextPolicy(policy);return policy;
  }
  const d=schema._def;
  const children:ZodTypeAny[]=d.typeName==="ZodEffects"?[d.schema]:
    ["ZodOptional","ZodNullable","ZodDefault","ZodCatch","ZodBranded","ZodReadonly"].includes(d.typeName)?[d.innerType??d.type]:
    d.typeName==="ZodObject"?Object.values(d.shape()):d.typeName==="ZodArray"?[d.type]:d.typeName==="ZodRecord"?[d.valueType]:
    d.typeName==="ZodUnion"?d.options:d.typeName==="ZodDiscriminatedUnion"?[...d.options.values()]:[];
  return children.map(researchSchemaTextPolicy).find(Boolean);
}
/** Enumerate registered authored leaves from the explicit schema. Pure factories
 * carry the receipt; no browser module or persisted record reads ambient state. */
function authoredBytes(schema:ZodTypeAny,value:unknown):number{
  if(schema.description?.startsWith(RESEARCH_TEXT_SCHEMA_TAG)&&typeof value==="string"){
    const contract=JSON.parse(schema.description.slice(RESEARCH_TEXT_SCHEMA_TAG.length)) as {normalization:string};
    return Buffer.byteLength(contract.normalization==="trim"?value.trim():value,"utf8");
  }
  const def=schema._def;
  if(def.typeName==="ZodEffects")return authoredBytes(def.schema,value);
  if(["ZodOptional","ZodNullable","ZodDefault","ZodCatch","ZodBranded","ZodReadonly"].includes(def.typeName))
    return value===null||value===undefined?0:authoredBytes(def.innerType??def.type,value);
  if(def.typeName==="ZodObject"&&value&&typeof value==="object"&&!Array.isArray(value))
    return Object.entries(def.shape() as Record<string,ZodTypeAny>).reduce((n,[key,child])=>n+authoredBytes(child,(value as Record<string,unknown>)[key]),0);
  if(def.typeName==="ZodArray"&&Array.isArray(value))return value.reduce((n,item)=>n+authoredBytes(def.type,item),0);
  if(def.typeName==="ZodRecord"&&value&&typeof value==="object")return Object.values(value).reduce<number>((n,item)=>n+authoredBytes(def.valueType,item),0);
  if(def.typeName==="ZodUnion")return Math.max(0,...(def.options as ZodTypeAny[]).map(child=>authoredBytes(child,value)));
  if(def.typeName==="ZodDiscriminatedUnion")return Math.max(0,...([...def.options.values()] as ZodTypeAny[]).map(child=>authoredBytes(child,value)));
  return 0;
}
/** Total authored UTF-8 protection is additional to every explicit field cap.
 * Validation never rewrites text or makes a semantic approval. */
export function parseResearchTextSchema<T>(schema:ZodType<T>,value:unknown){
  const parsed=schema.safeParse(value);
  if(!(currentResearchTextPolicy()||researchSchemaTextPolicy(schema))||authoredBytes(schema,value)<=RESEARCH_AUTHORED_TEXT_BYTES)return parsed;
  const issue:ZodIssue={code:"too_big",type:"string",maximum:RESEARCH_AUTHORED_TEXT_BYTES,inclusive:true,exact:false,path:[],message:"Registered authored-text UTF-8 budget exceeded"};
  return {success:false as const,error:new ZodError([...(parsed.success?[]:parsed.error.issues),issue])};
}
export function researchTextPolicyInstruction(policy?: ResearchTextPolicy): string {
  assertResearchTextPolicy(policy);
  return policy ? `\nText policy ${policy}: generation/display targets are preferences, never permission to truncate or remove limitations. Preserve complete original meaning, qualifications, uncertainty and contrary evidence. Server-declared resource caps count UTF-16 code units (not words/tokens), with each field's declared trim rule; all registered authored text together must fit ${RESEARCH_AUTHORED_TEXT_BYTES} UTF-8 bytes, and the complete JSON response ${RESEARCH_RESPONSE_BYTES} UTF-8 bytes. Keep a generous margin below hard resource caps. Citation IDs, exact original fragments, roles, markets and closed enums retain their separate strict rules. No claim becomes true because it meets a text budget.` : "";
}
