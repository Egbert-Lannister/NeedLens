import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const picomatch = require("next/dist/compiled/picomatch");
const { requireFromString } = require("next/dist/build/next-config-ts/require-hook");
const root = path.resolve(import.meta.dirname, "..");
const source = await readFile(path.join(root, "next.config.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const loadConfig = () => requireFromString(compiled, path.join(root, "next.config.compiled.js")).default;
const config = loadConfig();

// Mirror both Next stages: raw globs during tracing, native joined paths after it.
function excludes(route, relative, stage = "post-trace") {
  const globs = Object.entries(config.outputFileTracingExcludes)
    .filter(([pattern]) => picomatch(pattern, { dot: true, contains: true })(route))
    .flatMap(([, patterns]) => patterns.map(pattern => stage === "trace" ? pattern : path.join(root, pattern)));
  return picomatch(globs, { dot: true, contains: true })(path.join(root, relative));
}

test("all server routes exclude credentials and local state from dependency traces", () => {
  for (const route of ["/", "/dashboard", "/api/auth/[...nextauth]", "/api/projects/[projectId]/agent/runs/[runId]/advance", "next-server"]) {
    for (const file of [".env", ".env.local", ".env.research-resume.local", "prisma/.env", "prisma/dev.db", "prisma/dev.db-wal", "prisma/dev.db-shm", "prisma/dev.db-journal", "prisma/backups/synthetic/report.json", "sidecars/browser-scrape/.profiles/synthetic/Cookies"]) {
      assert.equal(excludes(route, file, "trace"), true, `${route}: ${file}`);
    }
  }
});

test("native post-trace matcher excludes every existing root/schema dotenv or SQLite filename", async () => {
  const { readdir } = await import("node:fs/promises");
  let checked = 0;
  for (const folder of [".", "prisma"]) {
    for (const name of await readdir(path.join(root, folder))) {
      if (!/^\.env(?:\.|$)/i.test(name) && !/\.db(?:-(?:wal|shm|journal))?$/i.test(name)) continue;
      assert.equal(excludes("/api/projects/[projectId]/agent/runs", path.join(folder, name)), true);
      checked++;
    }
  }
  assert(checked > 0, "Native-path regression must exercise existing local state filenames; no bodies read");
});

test("config resolves local state beside itself when Next is launched from another working directory", () => {
  const originalCwd = process.cwd();
  try {
    process.chdir(path.join(root, "src"));
    assert.deepEqual(loadConfig().outputFileTracingExcludes, config.outputFileTracingExcludes);
  } finally {
    process.chdir(originalCwd);
  }
});

test("tracing retains runtime modules, schema and explicit spreadsheet workers", () => {
  for (const file of ["src/lib/imports/table-worker.cjs", "node_modules/xlsx/xlsx.js", "node_modules/papaparse/papaparse.js", "node_modules/.prisma/client/schema.prisma", "node_modules/.prisma/client/query_engine-windows.dll.node", "prisma/schema.prisma"]) {
    assert.equal(excludes("/api/imports/responses", file), false, file);
  }
  for (const route of ["/api/imports/responses", "/api/projects/*/public-signals/import*"]) {
    assert.deepEqual(config.outputFileTracingIncludes[route], ["./src/lib/imports/table-worker.cjs", "./node_modules/xlsx/**/*", "./node_modules/papaparse/**/*"]);
  }
});
