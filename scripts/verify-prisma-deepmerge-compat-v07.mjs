/** Isolated Prisma 6 dependency experiment. No root install, private inputs or research execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { copyFile, cp, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { ROOT, PRISMA, DEEPMERGE } from "./prepare-prisma-deepmerge-compat-v07.mjs";

const sha = data => createHash("sha256").update(data).digest("hex");
const json = async file => JSON.parse(await readFile(file, "utf8"));
const writeNew = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
export function isolatedEnvironment(arm, source = process.env) {
  const env = {};
  for (const key of ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "PROCESSOR_ARCHITECTURE"])
    if (source[key]) env[key] = source[key];
  return {
    ...env, CI: "1", TEMP: path.join(arm, "tmp"), TMP: path.join(arm, "tmp"),
    HOME: path.join(arm, "home"), USERPROFILE: path.join(arm, "home"),
    NPM_CONFIG_USERCONFIG: path.join(arm, "empty.npmrc"), NPM_CONFIG_GLOBALCONFIG: path.join(arm, "empty-global.npmrc"),
    NPM_CONFIG_CACHE: path.join(arm, "npm-cache"), NPM_CONFIG_REGISTRY: "https://registry.npmjs.org",
    NPM_CONFIG_OFFLINE: "false", NPM_CONFIG_AUDIT: "false", NPM_CONFIG_FUND: "false", NPM_CONFIG_IGNORE_SCRIPTS: "true",
    CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1", PRISMA_SKIP_POSTINSTALL_GENERATE: "true",
    DATABASE_URL: `file:${path.join(arm, "fresh.db").replaceAll("\\", "/")}`,
  };
}
export function comparablePackages(lock) {
  return Object.entries(lock.packages).filter(([key]) => key && !key.endsWith("node_modules/deepmerge-ts"))
    .map(([key, value]) => [key, value.version, value.resolved || null, value.integrity || null]).sort((a, b) => a[0].localeCompare(b[0]));
}
function databaseState(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return {
      schema: db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all(),
      migrations: db.prepare("SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name").all(),
      tables: db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'ResearchMemoryFts%' AND name != '_prisma_migrations' ORDER BY name").all()
        .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]),
    };
  } finally { db.close(); }
}
const configProbe = `
import assert from 'node:assert/strict';
import path from 'node:path';
import {loadConfigFromFile} from '@prisma/config';
import {deepmerge} from 'deepmerge-ts';
const absent=await loadConfigFromFile({configRoot:process.cwd()});assert.equal(absent.error,undefined);assert.equal(absent.resolvedPath,null);
const loaded=[];
for(const file of ['config.explicit.ts','config.explicit.js','config.explicit.cjs']) {
 const r=await loadConfigFromFile({configRoot:process.cwd(),configFile:path.join(process.cwd(),file)});
 assert.equal(r.error,undefined);assert.equal(r.config.schema,path.join(process.cwd(),'prisma/schema.prisma'));
 assert.equal(r.config.migrations.path,path.join(process.cwd(),'prisma/migrations'));
 loaded.push({file,schema:path.relative(process.cwd(),r.config.schema),migrations:path.relative(process.cwd(),r.config.migrations.path)});
}
const left={schema:'old',nested:{first:1,list:['a']},ignored:undefined};
const right={schema:'new',nested:{second:2,list:['b']},ignored:'defined'};
const before=JSON.stringify([left,right]);const merged=deepmerge(left,right);assert.equal(JSON.stringify([left,right]),before);
console.log(JSON.stringify({absent:absent.resolvedPath,loaded,merged}));
`;
const cycleProbe = `
import {deepmerge} from 'deepmerge-ts';
const left={};left.self=left;const right={};right.self=right;
try{const result=deepmerge(left,right);console.log(JSON.stringify({outcome:'returned',selfReference:result.self===result}));}
catch(error){console.log(JSON.stringify({outcome:'threw',name:error.name,message:error.message}));}
`;
const clientProbe = `
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
const db=new PrismaClient();try {
 const user=await db.user.create({data:{id:'compat-user',email:'compat@example.invalid',passwordHash:'not-a-login'}});
 const project=await db.project.create({data:{id:'compat-project',userId:user.id,title:'Synthetic compatibility fixture',ideaDescription:'Synthetic dependency compatibility fixture; no research'}});
 await db.$transaction(async tx=>{await tx.validationRun.create({data:{id:'compat-v3',projectId:project.id,objective:'No research',engineVersion:3,serverAdvance:false}});await tx.researchSnapshot.create({data:{id:'compat-snapshot',runId:'compat-v3',revision:1,plan:'{}',evidence:'[]',evaluation:'{}',report:'Synthetic immutable snapshot'}});});
 await db.validationRun.create({data:{id:'compat-v2',projectId:project.id,objective:'Fallback fixture',engineVersion:2,serverAdvance:false}});
 const legacy=await db.validationRun.create({data:{id:'compat-legacy',projectId:project.id,objective:'Legacy fixture'}});assert.equal(legacy.engineVersion,1);
 assert.equal((await db.researchSnapshot.findUniqueOrThrow({where:{id:'compat-snapshot'}})).report,'Synthetic immutable snapshot');
 console.log(JSON.stringify({clientVersion:PrismaClient.prototype? 'generated-local':null,runs:await db.validationRun.count(),snapshots:await db.researchSnapshot.count()}));
}finally{await db.$disconnect();}
`;
export async function verify({ label, installAuthorized = false, reuseInstall }) {
  assert(installAuthorized, "Explicit isolated-install authorization required");
  assert(/^[a-z0-9][a-z0-9-]{0,63}$/.test(label || ""), "Invalid experiment label");
  const folder = path.join(ROOT, "prisma/backups/verification/prisma-deepmerge-compat-v07", label);
  assert.equal((await realpath(folder)).toLowerCase(), folder.toLowerCase(), "Aliased experiment path");
  const prepared = await json(path.join(folder, "preparation.json"));
  assert.equal(prepared.root, ROOT);
  const checkProtected = async () => { for (const [file, hash] of Object.entries(prepared.protectedHashes)) assert.equal(sha(await readFile(path.join(ROOT, file))), hash, `Protected dependency changed: ${file}`); };
  await checkProtected();
  const logs = path.join(folder, "execution");
  await mkdir(logs); // one execution only; preserve failed experiment
  let sequence = 0;
  const records = [];
  const run = async (arm, args, { allowFailure = false, timeoutMs = 120_000, env = {} } = {}) => {
    const number = ++sequence, startedAt = new Date().toISOString();
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, args, { cwd: arm, env: { ...isolatedEnvironment(arm), ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", spawnError = null, timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
      child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
      child.on("error", error => { spawnError = error.message; });
      child.on("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, timedOut, spawnError }); });
    });
    const record = { number, cwd: path.relative(folder, arm), executable: process.execPath, args, startedAt, finishedAt: new Date().toISOString(), ...result };
    await writeNew(path.join(logs, `${String(number).padStart(3, "0")}.json`), record); records.push(record);
    console.log(JSON.stringify({ step: number, arm: path.basename(arm), command: args.slice(0, 3), exitCode: result.code, timedOut: result.timedOut }));
    assert(!result.timedOut && !result.spawnError, `Step ${number} process failed`);
    if (!allowFailure) assert.equal(result.code, 0, `Step ${number} failed; raw result saved`);
    return result;
  };
  const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
  await readFile(npmCli);
  const arms = Object.fromEntries(["baseline", "patched"].map(name => [name, path.join(folder, name)]));
  const results = {};
  let failure;
  try {
    let reuse;
    if (reuseInstall) {
      assert(/^[a-z0-9][a-z0-9-]{0,63}$/.test(reuseInstall) && reuseInstall !== label, "Invalid setup reuse label");
      reuse = path.join(path.dirname(folder), reuseInstall);
      assert.equal((await realpath(reuse)).toLowerCase(), reuse.toLowerCase(), "Aliased setup reuse path");
      const oldPreparation = await json(path.join(reuse, "preparation.json"));
      assert.deepEqual(oldPreparation.protectedHashes, prepared.protectedHashes, "Setup dependencies changed");
      const firstInstall = await json(path.join(reuse, "execution/001.json"));
      assert(firstInstall.code === 0 && !firstInstall.timedOut && firstInstall.cwd === "baseline", "Only successful baseline install may seed local cache");
      await writeNew(path.join(logs, "setup-reuse.json"), { from: reuseInstall, scope: "baseline dependency package files, lock and official registry cache only; no database or result reuse" });
    }
    for (const [name, arm] of Object.entries(arms)) {
      assert.equal((await realpath(arm)).toLowerCase(), arm.toLowerCase());
      for (const dir of ["tmp", "home", "npm-cache"]) await mkdir(path.join(arm, dir));
      if (reuse) {
        await copyFile(path.join(reuse, "baseline/package-lock.json"), path.join(arm, "package-lock.json"));
        await cp(path.join(reuse, "baseline/node_modules"), path.join(arm, "node_modules"), { recursive: true });
        await cp(path.join(reuse, "baseline/npm-cache"), path.join(arm, "npm-cache"), { recursive: true });
      }
      await writeFile(path.join(arm, "empty.npmrc"), "", { flag: "wx" });
      await writeFile(path.join(arm, "empty-global.npmrc"), "", { flag: "wx" });
      await run(arm, [npmCli, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org", "--offline=false", "--prefer-offline", "--fetch-retries=1", "--fetch-timeout=30000", "--fetch-retry-mintimeout=1000", "--fetch-retry-maxtimeout=3000", "--maxsockets=4"], { timeoutMs: 600_000 });
      const lock = await json(path.join(arm, "package-lock.json"));
      for (const pkg of ["prisma", "@prisma/client", "@prisma/config"]) assert.equal(lock.packages[`node_modules/${pkg}`].version, PRISMA);
      assert.equal(lock.packages["node_modules/deepmerge-ts"].version, name === "patched" ? DEEPMERGE : "7.1.5");
      const engineRecords = [];
      assert.equal((await json(path.join(arm, "node_modules/@prisma/engines/package.json"))).version, PRISMA);
      for (const file of ["schema-engine-windows.exe", "query_engine-windows.dll.node"]) {
        const source = path.join(ROOT, "node_modules/@prisma/engines", file), target = path.join(arm, "node_modules/@prisma/engines", file);
        const bytes = await readFile(source); await copyFile(source, target); assert.equal(sha(await readFile(target)), sha(bytes));
        engineRecords.push({ file, sha256: sha(bytes), bytes: bytes.length, provenance: "Existing installed Prisma 6.19.3 engine copied read-only; hash equality verified, not a new upstream binary attestation" });
      }
      const engineEnv = { PRISMA_SCHEMA_ENGINE_BINARY: path.join(arm, "node_modules/@prisma/engines/schema-engine-windows.exe"), PRISMA_QUERY_ENGINE_LIBRARY: path.join(arm, "node_modules/@prisma/engines/query_engine-windows.dll.node") };
      const cli = path.join(arm, "node_modules/prisma/build/index.js"), schema = path.join(arm, "prisma/schema.prisma");
      await run(arm, [cli, "validate", "--schema", schema], { env: engineEnv });
      const config = "{schema:'./prisma/schema.prisma',migrations:{path:'./prisma/migrations'}}";
      for (const ext of ["ts", "js", "cjs"]) await writeFile(path.join(arm, `config.explicit.${ext}`), ext === "cjs" ? `module.exports=require('prisma/config').defineConfig(${config});\n` : `import{defineConfig}from'prisma/config';export default defineConfig(${config});\n`, { flag: "wx" });
      const configResult = await run(arm, ["--input-type=module", "-e", configProbe], { env: engineEnv });
      for (const ext of ["ts", "js", "cjs"]) await run(arm, [cli, "validate", "--config", path.join(arm, `config.explicit.${ext}`)], { env: engineEnv });
      const cycle = JSON.parse((await run(arm, ["--input-type=module", "-e", cycleProbe], { timeoutMs: 10_000 })).stdout.trim());
      if (name === "baseline") assert.equal(cycle.name, "RangeError");
      else assert.notEqual(cycle.name, "RangeError", "Patched merge still exhausts stack");
      await run(arm, [cli, "migrate", "deploy", "--schema", schema], { env: engineEnv });
      const first = databaseState(path.join(arm, "fresh.db")); assert.equal(first.migrations.length, 13);
      await run(arm, [cli, "migrate", "deploy", "--schema", schema], { env: engineEnv });
      assert.deepEqual(databaseState(path.join(arm, "fresh.db")), first);
      await run(arm, [cli, "generate", "--schema", schema], { env: engineEnv });
      await run(arm, ["--input-type=module", "-e", clientProbe], { env: engineEnv });
      const audit = await run(arm, [npmCli, "audit", "--omit=dev", "--json", "--offline=false", "--registry=https://registry.npmjs.org"], { allowFailure: true });
      let auditJson; try { auditJson = JSON.parse(audit.stdout); } catch { auditJson = null; }
      const auditValid = auditJson?.auditReportVersion === 2 && Boolean(auditJson.metadata?.vulnerabilities) && !auditJson.error;
      results[name] = { packageLockSha256: sha(await readFile(path.join(arm, "package-lock.json"))), engineRecords, config: JSON.parse(configResult.stdout.trim()), cycle, migrationSchema: first.schema, migrations: first.migrations, auditValid, audit: auditJson };
    }
    assert.deepEqual(comparablePackages(await json(path.join(arms.baseline, "package-lock.json"))), comparablePackages(await json(path.join(arms.patched, "package-lock.json"))), "Dependency confound beyond deepmerge-ts");
    assert.deepEqual(results.baseline.config, results.patched.config);
    assert.deepEqual(results.baseline.migrations, results.patched.migrations);
    assert.deepEqual(results.baseline.migrationSchema, results.patched.migrationSchema);
    // A synthetic pre-v0.7 database, never the business or research database.
    const oldSchemaDir = path.join(arms.baseline, "old-fixture/prisma"); await mkdir(path.join(oldSchemaDir, "migrations"), { recursive: true });
    await copyFile(path.join(arms.baseline, "prisma/schema.prisma"), path.join(oldSchemaDir, "schema.prisma"));
    const migrationEntries = (await readdir(path.join(arms.baseline, "prisma/migrations"), { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    for (const name of migrationEntries.slice(0, 10)) await cp(path.join(arms.baseline, "prisma/migrations", name), path.join(oldSchemaDir, "migrations", name), { recursive: true });
    await copyFile(path.join(arms.baseline, "prisma/migrations/migration_lock.toml"), path.join(oldSchemaDir, "migrations/migration_lock.toml"));
    const oldFile = path.join(arms.baseline, "old-fixture.db"), copy = path.join(arms.patched, "old-copy.db");
    await run(arms.baseline, [path.join(arms.baseline, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(oldSchemaDir, "schema.prisma")], { env: { DATABASE_URL: `file:${oldFile.replaceAll("\\", "/")}`, PRISMA_SCHEMA_ENGINE_BINARY: path.join(arms.baseline, "node_modules/@prisma/engines/schema-engine-windows.exe") } });
    const old = new DatabaseSync(oldFile);
    try {
      old.exec("INSERT INTO User (id,email,passwordHash,createdAt,updatedAt) VALUES ('old-user','old@example.invalid','synthetic',0,0); INSERT INTO Project (id,userId,title,ideaDescription,status,createdAt,updatedAt) VALUES ('old-project','old-user','Synthetic prior project','Synthetic old data','draft',0,0);");
    } finally { old.close(); }
    const before = databaseState(oldFile); assert.equal(before.migrations.length, 10); await copyFile(oldFile, copy);
    const env = { DATABASE_URL: `file:${copy.replaceAll("\\", "/")}`, PRISMA_SCHEMA_ENGINE_BINARY: path.join(arms.patched, "node_modules/@prisma/engines/schema-engine-windows.exe") };
    const args = [path.join(arms.patched, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(arms.patched, "prisma/schema.prisma")];
    await run(arms.patched, args, { env }); const upgraded = databaseState(copy); assert.equal(upgraded.migrations.length, 13);
    for (const [table, rows] of before.tables) assert.deepEqual(upgraded.tables.find(([name]) => name === table)?.[1], rows, `Existing rows changed: ${table}`);
    await run(arms.patched, args, { env }); assert.deepEqual(databaseState(copy), upgraded);
    assert.deepEqual(databaseState(oldFile), before);
    assert(results.patched.auditValid, "Candidate online audit unavailable; compatibility does not imply security closure");
    assert(!results.patched.audit.vulnerabilities?.["deepmerge-ts"] && !results.patched.audit.vulnerabilities?.["@prisma/config"] && !results.patched.audit.vulnerabilities?.prisma, "Candidate still has advisory chain");
  } catch (error) { failure = { name: error.name, message: error.message }; }
  finally {
    await checkProtected();
    const report = { checkedAt: new Date().toISOString(), kind: "isolated_prisma6_scoped_override_experiment", folder, passed: !failure, failure, fullApplicationCompatibility: "not_tested", rootDependenciesUnchanged: true, researchExecution: false, results, steps: records.length };
    await writeNew(path.join(logs, "summary.json"), report); console.log(JSON.stringify({ passed: report.passed, failure, steps: records.length, fullApplicationCompatibility: report.fullApplicationCompatibility }));
  }
  assert(!failure, "Isolated compatibility experiment not passed; inspect raw records");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert((args.length === 2 || (args.length === 3 && args[2].startsWith("--reuse-install="))) && args[0].startsWith("--label=") && args[1] === "--install-authorized", "Use --label=<prepared-label> --install-authorized [--reuse-install=<prior-label>]");
  await verify({ label: args[0].slice(8), installAuthorized: true, reuseInstall: args[2]?.slice(16) });
}
