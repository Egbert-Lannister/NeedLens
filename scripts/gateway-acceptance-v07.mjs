/** Single resumable entry point for this explicitly authorized, frozen public corpus. */
import path from "node:path";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ROOT } from "./gateway-report-review-v07.mjs";
import { prepareBatch, runBatch } from "./gateway-chunked-review-v07.mjs";
import { prepareReferenceBatch, runReferenceBatch } from "./gateway-reference-repair-v07.mjs";
import { prepareSynthesisRepair, runSynthesisRepair } from "./gateway-aggregate-reference-repair-v07.mjs";
import { prepareJsonCompat, runJsonCompat } from "./gateway-opposition-json-compat-v07.mjs";
import { BATCH as DISPLAY_BATCH, buildDisplay } from "./gateway-review-display-v07.mjs";

const sourceErrors = new Set(["UNKNOWN_OR_WRONG_SCOPE_SOURCE_REF", "SEARCH_SNIPPET_CANNOT_ESTABLISH_FACT"]);
const synthesisErrors = new Set(["UNKNOWN_AGGREGATE_SOURCE_REF", "SEARCH_SNIPPET_CANNOT_ESTABLISH_FACT"]);
const stages = [
  { prepare: prepareBatch, run: runBatch, canContinue: result => result.shards?.length === 6 && result.shards.some(s => s.status === "failed") && result.shards.every(s => s.status === "validated" || (s.httpStatus === 200 && sourceErrors.has(s.code))) },
  { prepare: prepareReferenceBatch, run: runReferenceBatch, canContinue: result => result.shards?.length === 6 && result.shards.every(s => s.status === "validated") && result.aggregate?.httpStatus === 200 && synthesisErrors.has(result.aggregate.code) },
  // This frozen batch has a known citation-role regression despite structural validity.
  { prepare: prepareSynthesisRepair, run: runSynthesisRepair, requireNext: true, canContinue: result => result.schemaAndReferencesValid === true },
  { prepare: prepareJsonCompat, run: runJsonCompat, canContinue: result => result.aggregate?.httpStatus === 200 && result.aggregate.code === "OPPOSITION_AUDIT_INVALID_OR_WRONG_ROLE_CANDIDATE_REF" },
  // Explicitly disclosed offline editorial projection, NOT an accepted raw model response.
  { prepare: async () => {}, run: buildDisplay, canContinue: () => false },
];

export async function runAcceptance({ executeApproved = false, pipeline = stages } = {}) {
  if (!executeApproved) throw Object.assign(new Error("EXPLICIT_EXECUTION_APPROVAL_REQUIRED"), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
  if (pipeline === stages) {
    let cached = false;
    try { await access(path.join(ROOT, "prisma/backups/verification/bench-v07", DISPLAY_BATCH, "display.json")); cached = true; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    // Revalidate the entire immutable lineage, without regenerating parent summary timestamps.
    if (cached) return buildDisplay();
  }
  let result;
  for (const stage of pipeline) {
    try { await stage.prepare(); }
    catch (error) { if (error.code !== "EEXIST") throw error; /* run revalidates existing immutable artifacts */ }
    result = await stage.run({ executeApproved: true });
    if ((result.schemaAndReferencesValid && !stage.requireNext) || !stage.canContinue(result)) return result;
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || !args.includes("--run") || !args.includes("--execute-approved")) throw Object.assign(new Error("USE_EXPLICIT_APPROVED_RUN"), { code: "USE_EXPLICIT_APPROVED_RUN" });
    const result = await runAcceptance({ executeApproved: true }); if (!result.schemaAndReferencesValid) process.exitCode = 1;
  } catch (error) { console.error(/^[A-Z][A-Z0-9_]+$/.test(error?.code || "") ? error.code : "ACCEPTANCE_PIPELINE_FAILED"); process.exitCode = 1; }
}
