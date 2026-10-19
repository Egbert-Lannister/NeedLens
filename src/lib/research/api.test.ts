import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/auth-options",()=>({authOptions:{}}));
vi.mock("@/lib/db",()=>({prisma:{}}));
vi.mock("./dispatch",()=>({getResearchRun:vi.fn()}));
vi.mock("./v3/request",()=>({researchMutation:vi.fn()}));
import { researchApiError } from "./api";
import { MemoryError } from "./memory/policy";

describe("research API authorization errors",()=>{
  it.each([[403,"MEMORY_ACCESS_REVOKED"],[409,"MEMORY_PREFERENCE_CHANGED"]])("preserves memory status %s and code %s",async(status,code)=>{
    const response=researchApiError(new MemoryError("Refresh research permissions",status as number,code as string));
    expect(response.status).toBe(status);expect(await response.json()).toEqual({error:"Refresh research permissions",code});
  });
});
