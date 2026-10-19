/** Offline recovery of one interrupted executor registration, never a research result. */
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, realpath, rename, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, fileHash, treeDigest, verifyPrepared, writeNew, ensure, objectiveFor } from "./current-agent-acceptance-v07.mjs";

const BATCH = "current-production-20261004-r5";
const EXECUTION = "2026-10-04T16-15-27-784Z-f588cea6";
const MANIFEST = "e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe";
const RUN = "cmutnftno0003hvp0ja6qgmdm";
const PROJECT = "cmutnfrz00001hvp0c5gcp14o";
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });

export function classifyProcess(pid, latestPossibleBirth, rows) {
  ensure(Number.isSafeInteger(pid) && pid > 0 && Number.isFinite(Date.parse(latestPossibleBirth)) && Array.isArray(rows), "PROCESS_IDENTITY_INVALID");
  const matches = rows.filter(row => row.pid === pid);
  ensure(matches.length <= 1, "PROCESS_QUERY_AMBIGUOUS");
  if (!matches.length) return { pid, state: "absent" };
  const current = matches[0];
  ensure(typeof current.name === "string" && Number.isFinite(Date.parse(current.createdAt)), "PROCESS_CREATION_UNVERIFIED");
  // The original process existed before its first durable execution event. A later birth
  // proves PID reuse; the small margin conservatively rejects clock/precision ambiguity.
  ensure(Date.parse(current.createdAt) > Date.parse(latestPossibleBirth) + 2000, "ORIGINAL_PROCESS_MAY_STILL_BE_ACTIVE");
  return { pid, state: "reused_by_later_process_do_not_touch", name: current.name, createdAt: current.createdAt, latestPossibleOriginalBirth: latestPossibleBirth };
}

function processRows() {
  ensure(process.platform === "win32", "WINDOWS_IDENTITY_CHECK_REQUIRED");
  const code = "$ErrorActionPreference='Stop'; $rows=@(Get-CimInstance Win32_Process -Filter 'ProcessId=26284 OR ProcessId=33140' | ForEach-Object { @{pid=[int]$_.ProcessId; name=$_.Name; createdAt=$_.CreationDate.ToUniversalTime().ToString('o')} }); ConvertTo-Json -InputObject $rows -Compress";
  const text = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", code], { encoding: "utf8", windowsHide: true, timeout: 30000, stdio: ["ignore", "pipe", "pipe"] });
  const rows = JSON.parse(text); ensure(Array.isArray(rows), "PROCESS_QUERY_INCOMPLETE"); return rows;
}

export async function inspect() {
  const arm = path.join(ROOT, "prisma/backups/verification/bench-v07", BATCH, "developer-engine3");
  ensure((await realpath(arm)).toLowerCase() === arm.toLowerCase(), "RECOVERY_PATH_ALIAS_FORBIDDEN");
  const folder = path.dirname(arm), active = path.join(arm, ".active-execution"), execution = path.join(arm, EXECUTION);
  ensure(await fileHash(path.join(folder, "manifest.json")) === MANIFEST, "MANIFEST_CHANGED");
  await verifyPrepared(await parse(path.join(folder, "manifest.json")));
  const owner = await parse(path.join(active, "owner.json")), child = await parse(path.join(active, "child.json"));
  ensure(owner.pid === 26284 && child.pid === 33140 && owner.execution === EXECUTION && owner.acquiredAt === "2026-10-04T16:15:27.790Z", "EXECUTOR_IDENTITY_CHANGED");
  ensure(!await exists(path.join(execution, "process-result.json")) && !await exists(path.join(execution, "metrics.json")), "NOT_REGISTERED_INTERRUPTION");
  const callDir = path.join(execution, "calls"), files = await readdir(callDir), starts = [];
  for (const file of files.filter(name => /^\d{6}\.started\.json$/.test(name)).sort()) {
    const row = await parse(path.join(callDir, file)), stem = file.slice(0, 6);
    ensure(await fileHash(path.join(callDir, `${stem}.request.json`)) === row.requestSha256, "REQUEST_RECEIPT_CHANGED");
    starts.push({ number: row.number, startedAt: row.startedAt, requestSha256: row.requestSha256, finished: files.includes(`${stem}.finished.json`), responsePresent: files.includes(`${stem}.response.raw.json`) });
  }
  ensure(starts.length === 150 && starts.filter(call => !call.finished).length === 1 && starts.at(-1).number === 150 && !starts.at(-1).responsePresent, "INTERRUPTION_CALL_INVENTORY_CHANGED");
  const rows = processRows(), processes = [classifyProcess(owner.pid, owner.acquiredAt, rows), classifyProcess(child.pid, starts[0].startedAt, rows)];
  const database = path.join(arm, "research.db");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "DATABASE_SIDECAR_PRESENT");
  const before = await fileHash(database), db = new DatabaseSync(database, { readOnly: true });
  let checkpoint;
  try {
    ensure(db.prepare("PRAGMA quick_check").all().every(row => row.quick_check === "ok"), "DATABASE_INTEGRITY_FAILED");
    const run = db.prepare("SELECT * FROM ValidationRun").all(), project = db.prepare("SELECT id,userId,ideaDescription FROM Project").all();
    ensure(run.length === 1 && project.length === 1 && run[0].id === RUN && run[0].projectId === PROJECT && project[0].id === PROJECT && project[0].userId === OWNER && project[0].ideaDescription === objectiveFor("developer"), "DATABASE_SCOPE_CHANGED");
    const r = run[0], state = JSON.parse(r.researchState);
    ensure(r.status === "running" && r.currentStage === "analyzing" && r.engineVersion === 3 && !r.serverAdvance && state.revision === 1 && r.leaseUntil && Number(r.leaseUntil) < Date.now(), "EXPIRED_RESEARCH_LEASE_REQUIRED");
    checkpoint = { runId: r.id, projectId: r.projectId, status: r.status, stage: r.currentStage, revision: state.revision, leaseExpiredAt: new Date(Number(r.leaseUntil)).toISOString(), databaseSha256: before };
  } finally { db.close(); }
  ensure(await fileHash(database) === before, "DATABASE_CHANGED_DURING_INSPECTION");
  return { protocol: "interrupted_executor_identity_recovery_v1", batch: BATCH, caseId: "developer", execution: EXECUTION, inspectedAt: new Date().toISOString(), arm, active, database, checkpoint, processes, lockSha256: await treeDigest(active, "."), executionSha256: await treeDigest(arm, EXECUTION), calls: { started: starts.length, finished: starts.filter(call => call.finished).length, unknownOutcome: starts.filter(call => !call.finished), unknownCallsAreNotZeroCost: true }, action: "archive_stale_lock_only_no_database_or_research_writes", terminalStatus: "interrupted_exit_code_and_provider_outcome_unknown" };
}

export async function main(args = process.argv.slice(2)) {
  ensure(args.length === 1 && args[0] === "--inspect" || args.length === 2 && args.includes("--recover-lock") && args.includes("--execute-authorized"), "EXPLICIT_RECOVERY_MODE_REQUIRED");
  const audit = await inspect();
  if (args.includes("--inspect")) { console.log(JSON.stringify(audit)); return; }
  const id = `recovered-lock-${randomUUID()}`, receipt = path.join(path.dirname(audit.arm), "operator-controls", `executor-recovery-${randomUUID()}`);
  await mkdir(receipt);
  await writeNew(path.join(receipt, "before.json"), audit);
  const second = await inspect();
  ensure(second.lockSha256 === audit.lockSha256 && second.executionSha256 === audit.executionSha256 && second.checkpoint.databaseSha256 === audit.checkpoint.databaseSha256, "RECOVERY_INPUT_CHANGED");
  const destination = path.join(audit.arm, id);
  ensure(path.dirname(destination) === audit.arm && !await exists(destination), "RECOVERY_DESTINATION_INVALID");
  await rename(audit.active, destination);
  ensure(await treeDigest(destination, ".") === audit.lockSha256 && await fileHash(audit.database) === audit.checkpoint.databaseSha256 && await treeDigest(audit.arm, EXECUTION) === audit.executionSha256, "RECOVERY_POSTCHECK_FAILED");
  await writeNew(path.join(receipt, "result.json"), { ...audit, completedAt: new Date().toISOString(), archivedLock: id, databaseUnchanged: true, originalExecutionUnchanged: true, processesNotStoppedOrModified: true, resumed: false });
  console.log(JSON.stringify({ status: "stale_registration_archived_not_resumed", receipt, archivedLock: id, databaseUnchanged: true, terminalOutcomeStillUnknown: true }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify({ code: /^[A-Z_]+$/.test(error.message) ? error.message : "EXECUTOR_RECOVERY_FAILED" })); process.exitCode = 1; });
