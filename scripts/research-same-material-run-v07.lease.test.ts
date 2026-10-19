/** Optional local-process smoke. No credentials, database, model or network. */
import { describe, expect, it } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { claimSameMaterialWorker, verifySameMaterialWorker } from "./research-same-material-run-v07.mjs";

const folder=process.env.N2C_SAME_LEASE_TEST_DIR;
describe.skipIf(!folder)("same-material actual Vitest fork identity",()=>{
 it("is the registered launcher child and refuses a second worker claim",async()=>{
  const absolute=path.resolve(folder!);
  expect(path.dirname(absolute)).toBe(path.resolve(tmpdir()));
  expect(path.basename(absolute)).toMatch(/^need2code-same-material-run-/);
  expect(process.env.NEED2CODE_SAME_MATERIAL).toBeUndefined();
  expect(process.env.OPENAI_API_KEY).toBeUndefined();
  const identity=await claimSameMaterialWorker({folder:absolute,execution:"attempt-1"});
  await verifySameMaterialWorker(absolute,identity);
  const child=JSON.parse(await readFile(path.join(absolute,".active-execution/child.json"),"utf8"));
  expect(identity.ppid).toBe(child.pid);expect(identity.pid).toBe(process.pid);
  await expect(claimSameMaterialWorker({folder:absolute,execution:"attempt-1"})).rejects.toMatchObject({code:"EEXIST"});
  await writeFile(path.join(absolute,"lease-smoke.json"),JSON.stringify({pid:process.pid,ppid:process.ppid,noCredentials:true,noNetwork:true}),{flag:"wx"});
 });
});
