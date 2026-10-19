/** Value-free, server-registered quote diagnostics. Model text and arbitrary Zod
 * params cannot enter persisted errors through this channel. */
export type FidelityDiagnosticRule = "field_set" | "nonliteral_fragment" | "missing_support_anchor" | "nonliteral_quote_snippet" | "field_coverage" | "invalid_applicability_anchor";
export type ResearchFidelityDiagnostic = { rule:FidelityDiagnosticRule; unitRef:string; fieldRef?:string };
const rules=new Set<FidelityDiagnosticRule>(["field_set","nonliteral_fragment","missing_support_anchor","nonliteral_quote_snippet","field_coverage","invalid_applicability_anchor"]);
const trusted=new WeakMap<object,ResearchFidelityDiagnostic>();
export function researchFidelityIssueParams(value:ResearchFidelityDiagnostic,registry:ReadonlyMap<string,ReadonlySet<string>>):Record<string,unknown>{
  const params={},fields=registry.get(value.unitRef);
  if(!rules.has(value.rule)||!/^u[0-3]$/.test(value.unitRef)||!fields)return params;
  if(value.fieldRef!==undefined&&(!/^(statement|reason|limitation[0-3])$/.test(value.fieldRef)||!fields.has(value.fieldRef)))return params;
  trusted.set(params,{rule:value.rule,unitRef:value.unitRef,...(value.fieldRef!==undefined?{fieldRef:value.fieldRef}:{})});
  return params;
}
export function trustedFidelityDiagnostic(params:object|undefined):ResearchFidelityDiagnostic|undefined{
  const value=params&&trusted.get(params);return value?{...value}:undefined;
}
