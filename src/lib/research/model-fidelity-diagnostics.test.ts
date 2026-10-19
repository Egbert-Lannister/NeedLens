import { describe,expect,it } from "vitest";
import { researchFidelityIssueParams,trustedFidelityDiagnostic,type ResearchFidelityDiagnostic } from "./model-fidelity-diagnostics";
const registry=new Map([["u0",new Set(["statement","reason","limitation1"])]]);
describe("value-free quotation diagnostic registration",()=>{
  it("retains only fixed rules and registered aliases, independently of input mutations",()=>{
    const value:ResearchFidelityDiagnostic={rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation1"};
    const params=researchFidelityIssueParams({...value,privateText:"PRIVATE"} as ResearchFidelityDiagnostic,registry);
    value.fieldRef="reason";
    expect(trustedFidelityDiagnostic(params)).toEqual({rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation1"});
    trustedFidelityDiagnostic(params)!.fieldRef="statement";
    expect(trustedFidelityDiagnostic(params)?.fieldRef).toBe("limitation1");
    expect(JSON.stringify(params)).toBe("{}");
  });
  it.each([
    {rule:"PRIVATE_RULE",unitRef:"u0",fieldRef:"reason"},
    {rule:"nonliteral_fragment",unitRef:"u1",fieldRef:"reason"},
    {rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation0"},
    {rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"PRIVATE_FIELD"},
  ])("rejects unregistered diagnostic %#",value=>expect(trustedFidelityDiagnostic(researchFidelityIssueParams(value as ResearchFidelityDiagnostic,registry))).toBeUndefined());
  it("rejects a copied or model-created params object",()=>{
    const params=researchFidelityIssueParams({rule:"field_set",unitRef:"u0"},registry);
    expect(trustedFidelityDiagnostic({...params})).toBeUndefined();
    expect(trustedFidelityDiagnostic({fidelity:{rule:"field_set",unitRef:"u0"}})).toBeUndefined();
  });
});
