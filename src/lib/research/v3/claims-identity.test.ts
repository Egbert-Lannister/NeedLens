/** Deterministic storage/credit regression, not AI semantic acceptance. */
import {describe,expect,it} from "vitest";
import type {EvidenceRecord} from "../types";
import type {ResearchClaim} from "./types";
import {CLAIM_INTERPRETATION_POLICY,claimStorageKey,hasCurrentClaimIdentity,mergeClaim,informationKeys} from "./claims";

const source=(id:string,text:string):EvidenceRecord=>({id,sourceId:"appstore",url:`https://example.invalid/${id}`,text,kind:"product_description",language:"en",method:"fixture",completeness:"full",retrievedAt:"2026-10-04",contentHash:id,independentKey:id,hypothesisIds:["h1"]});
const claim=(e:EvidenceRecord,statement:string,extra:Partial<ResearchClaim>={}):ResearchClaim=>({hypothesisId:"h1",language:"en",semanticKey:"saved_content_annotation_review",statement,stance:"context",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:["Advertised, not adoption"],relation:"new",...extra});

describe("atomic interpretation identity separate from semantic fact key",()=>{
  it("keeps different product statements and their own original passages when the model reused one topic key",()=>{
    const a=source("pocket","Pocket Fixture offers highlights and notes."),b=source("cube","Cube Fixture converts documents into review cards.");
    const first=mergeClaim(undefined,claim(a,"Pocket Fixture advertises highlights and notes."));
    const next=mergeClaim(first,claim(b,"Cube Fixture advertises document review cards.",{relation:"corroboration"}));
    expect(first.statement).toContain("Pocket Fixture");expect(next.statement).toContain("Cube Fixture");
    expect(first.citations).toEqual([{evidenceId:a.id,quote:a.text}]);expect(next.citations).toEqual([{evidenceId:b.id,quote:b.text}]);
    expect(next.semanticKey).toBe(first.semanticKey);expect(next.storageKey).not.toBe(first.storageKey);
    expect(hasCurrentClaimIdentity(first)).toBe(true);expect(hasCurrentClaimIdentity(next)).toBe(true);
  });

  it("merges repeated exact normalized statements while retaining all original sources and not duplicating quotes",()=>{
    const a=source("a","A public statement"),b=source("b","Another original statement");
    const first=mergeClaim(undefined,claim(a,"Same  atomic statement."));
    const next=mergeClaim(first,claim(b," Same\natomic statement. ",{relation:"corroboration"}));
    expect(next.storageKey).toBe(first.storageKey);expect(next.citations).toHaveLength(2);expect(next.statement).toBe(first.statement);
    expect(mergeClaim(next,claim(a,"Same atomic statement.")).citations).toHaveLength(2);
  });

  it.each([{hypothesisId:"h2"},{language:"zh" as const},{region:"US"},{stance:"oppose" as const},{semanticKey:"another_fact"},{statement:"same atomic statement."}])("does not infer equivalence across changed identity %j",extra=>{
    const e=source("a","Original"),a=mergeClaim(undefined,claim(e,"Same atomic statement.")),b=mergeClaim(a,claim(e,"Same atomic statement.",extra));
    expect(b.storageKey).not.toBe(a.storageKey);expect(b).toMatchObject(extra);
  });

  it("normalizes region typography without putting storage keys into information-credit scopes",()=>{
    const e=source("a","Actual user says they repeat this action."),a=claim(e,"A user reports this action.",{stance:"support",region:"US"}),b={...a,region:" ＵＳ "};
    expect(claimStorageKey(a)).toBe(claimStorageKey(b));
    const first=mergeClaim(undefined,{...a,region:undefined}),paraphrase=mergeClaim(first,{...a,region:undefined,statement:"This user describes doing the same action."});
    expect(paraphrase.storageKey).not.toBe(first.storageKey);expect(paraphrase.semanticKey).toBe(first.semanticKey);
    expect(informationKeys([first,paraphrase],[e])).toHaveLength(1);
  });

  it("does not re-certify historical semanticKey merges as current identities",()=>{
    const a=source("a","Pocket Fixture offers notes"),b=source("b","Cube Fixture offers review cards");
    const old={...claim(a,"Pocket Fixture offers notes"),citations:[{evidenceId:a.id,quote:a.text},{evidenceId:b.id,quote:b.text}],evidenceIds:[a.id,b.id]};
    expect(hasCurrentClaimIdentity(old)).toBe(false);
    const next=mergeClaim(old,claim(a,"Pocket Fixture offers notes"));
    expect(next.citations).toHaveLength(1);expect(next.interpretationPolicy).toBe(CLAIM_INTERPRETATION_POLICY);
    expect(old.citations).toHaveLength(2);
    expect(hasCurrentClaimIdentity({...next,statement:"Tampered actor"})).toBe(false);
  });
});
