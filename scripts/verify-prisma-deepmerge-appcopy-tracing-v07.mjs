/** Rebuild an existing isolated application copy with an explicit tracing boundary. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./prepare-prisma-deepmerge-compat-v07.mjs";
import { isolatedEnvironment } from "./verify-prisma-deepmerge-compat-v07.mjs";

const args = process.argv.slice(2);
assert(args.length === 1 && /^--label=[a-z0-9][a-z0-9-]{0,63}$/.test(args[0]), "Use --label=<existing-passed-app-copy>");
const folder = path.join(ROOT, "prisma/backups/verification/prisma-deepmerge-compat-v07", args[0].slice(8));
const app = path.join(folder, "app");
const json = async file => JSON.parse(await readFile(file, "utf8"));
const hash = data => createHash("sha256").update(data).digest("hex");
const prior = await json(path.join(folder, "summary.json"));
const freeze = await json(path.join(folder, "freeze.json"));
assert(prior.passed, "Full application test must already have passed");
const config = await readFile(path.join(app, "next.config.ts"), "utf8");
assert(config.includes("outputFileTracingRoot: process.cwd()"), "QA-copy tracing root must be explicit");
const startedAt = new Date().toISOString();
const env = {
  ...isolatedEnvironment(app), NEXT_TELEMETRY_DISABLED: "1", DEBUG: "false",
  NEXTAUTH_SECRET: "isolated-synthetic-build-only-not-a-real-secret", NEXTAUTH_URL: "http://localhost:32199",
  PRISMA_SCHEMA_ENGINE_BINARY: path.join(app, "node_modules/@prisma/engines/schema-engine-windows.exe"),
  PRISMA_QUERY_ENGINE_LIBRARY: path.join(app, "node_modules/@prisma/engines/query_engine-windows.dll.node"),
  NODE_OPTIONS: `--require=${JSON.stringify(path.join(app, "qa-network-guard.cjs"))}`,
};
const result = await new Promise(resolve => {
  const child = spawn(process.execPath, [path.join(app, "node_modules/next/dist/bin/next"), "build"], {
    cwd: app, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "", stderr = "", timedOut = false, spawnError;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, 600_000);
  child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
  child.on("error", error => { spawnError = error.message; });
  child.on("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, timedOut, spawnError }); });
});
await writeFile(path.join(folder, "tracing-build.json"), JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), configSha256: hash(config), ...result }, null, 2) + "\n", { flag: "wx" });
assert(!result.timedOut && !result.spawnError && result.code === 0, "Tracing rebuild failed; raw output preserved");
const outside = []; let traceFiles = 0, entries = 0;
const walk = async directory => {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) await walk(file);
    else if (item.name.endsWith(".nft.json")) {
      traceFiles++;
      for (const ref of (await json(file)).files ?? []) {
        entries++;
        const target = path.resolve(path.dirname(file), ref);
        if (!target.toLowerCase().startsWith(`${app.toLowerCase()}${path.sep}`)) outside.push({ file: path.relative(app, file), target });
      }
    }
  }
};
await walk(path.join(app, ".next"));
let rootDependenciesUnchanged = true;
for (const [file, expected] of Object.entries(freeze.protectedHashes)) {
  rootDependenciesUnchanged &&= hash(await readFile(path.join(ROOT, file))) === expected;
}
const summary = { checkedAt: new Date().toISOString(), passed: outside.length === 0 && rootDependenciesUnchanged, traceFiles, entries, outside, rootDependenciesUnchanged, testOnlyConfigChange: "outputFileTracingRoot: process.cwd()", originalBuildLogPreserved: "logs/005.json", originalSummaryPreserved: "summary.json" };
await writeFile(path.join(folder, "tracing-summary.json"), JSON.stringify(summary, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(summary));
assert(summary.passed, "Tracing isolation did not pass");
