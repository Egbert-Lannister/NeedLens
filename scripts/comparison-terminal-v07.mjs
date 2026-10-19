/** Best-effort terminal capture. Secondary diagnostics never erase the original research failure. */
export const terminalCode = value => value instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(value.message) ? value.message : "COMPARISON_TERMINAL_OPERATION_FAILED";
export async function settleComparisonTerminal({ status, failure, run, readRun, readMaterials, disconnect, restore, verify, hashDatabase }) {
  const diagnostics = []; let materials, sourceAndDependenciesUnchanged = false, databaseSha256 = null;
  async function attempt(phase, operation, accept) {
    if (!operation) return;
    try { accept(await operation()); } catch (error) { diagnostics.push({ phase, code: terminalCode(error) }); }
  }
  await attempt("read_run", readRun, value => { if (value !== undefined) run = value; });
  await attempt("read_materials", readMaterials, value => { materials = value; });
  await attempt("disconnect", disconnect, () => {});
  await attempt("restore_globals", restore, () => {});
  await attempt("verify_frozen_runtime", verify, () => { sourceAndDependenciesUnchanged = true; });
  await attempt("hash_database", hashDatabase, value => { databaseSha256 = value; });
  if (diagnostics.length) {
    failure ||= "COMPARISON_TERMINAL_CAPTURE_FAILED";
    if (status === "completed_pending_independent_review") status = "failed_terminal_capture_not_accepted";
  }
  return { status, failure, run, materials, terminalDiagnostics: diagnostics, sourceAndDependenciesUnchanged, databaseSha256 };
}
export async function persistComparisonTerminal(write, files) {
  const failures = [];
  for (const [file, value] of files) {
    try { await write(file, value); } catch (error) { failures.push({ file, code: terminalCode(error) }); }
  }
  return failures;
}
