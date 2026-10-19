/** Prepare an isolated dependency experiment; never installs or changes the working dependency tree. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PRISMA = "6.19.3";
export const DEEPMERGE = "8.0.2";
const digest = value => createHash("sha256").update(value).digest("hex");
async function assertPlainTree(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), "Migration links forbidden");
    if (entry.isDirectory()) await assertPlainTree(path.join(folder, entry.name));
    else assert(entry.isFile(), "Special migration files forbidden");
  }
}
export function manifestFor(patched) {
  return {
    name: `need2code-prisma6-compat-${patched ? "patched" : "baseline"}`,
    version: "0.0.0",
    private: true,
    type: "module",
    dependencies: { prisma: PRISMA, "@prisma/client": PRISMA, typescript: "5.9.3" },
    ...(patched ? { overrides: { [`@prisma/config@${PRISMA}`]: { "deepmerge-ts": DEEPMERGE } } } : {}),
  };
}
export async function prepare({ root = ROOT, label }) {
  assert(/^[a-z0-9][a-z0-9-]{0,63}$/.test(label || ""), "Invalid experiment label");
  const home = path.join(root, "prisma/backups/verification/prisma-deepmerge-compat-v07");
  await mkdir(home, { recursive: true });
  assert.equal((await realpath(home)).toLowerCase(), path.resolve(home).toLowerCase(), "Aliased experiment path");
  const folder = path.join(home, label);
  await mkdir(folder); // refuse to overwrite prior observations
  const protectedPaths = ["package.json", "package-lock.json", "node_modules/.package-lock.json"];
  const protectedHashes = {};
  for (const relative of protectedPaths) protectedHashes[relative] = digest(await readFile(path.join(root, relative)));
  const schema = await readFile(path.join(root, "prisma/schema.prisma"));
  await assertPlainTree(path.join(root, "prisma/migrations"));
  for (const arm of ["baseline", "patched"]) {
    const target = path.join(folder, arm);
    await mkdir(path.join(target, "prisma"), { recursive: true });
    await writeFile(path.join(target, "package.json"), JSON.stringify(manifestFor(arm === "patched"), null, 2) + "\n", { flag: "wx" });
    await writeFile(path.join(target, "prisma/schema.prisma"), schema, { flag: "wx" });
    await cp(path.join(root, "prisma/migrations"), path.join(target, "prisma/migrations"), { recursive: true, errorOnExist: true, force: false });
  }
  const record = {
    schemaVersion: 1, preparedAt: new Date().toISOString(), kind: "isolated_prisma6_scoped_override_experiment",
    root, folder, prisma: PRISMA, patchedDeepmerge: DEEPMERGE, protectedHashes,
    schemaSha256: digest(schema), installed: false, compatibilityPassed: false,
    boundaries: ["No root dependency/config/lock changes", "No .env, credentials, business databases or research material copied", "No install or subprocess executed", "No product or research acceptance inferred"],
  };
  await writeFile(path.join(folder, "preparation.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  for (const relative of protectedPaths) assert.equal(digest(await readFile(path.join(root, relative))), protectedHashes[relative], `Protected file changed: ${relative}`);
  return record;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert(args.length === 1 && args[0].startsWith("--label="), "Only --label=<new-label> is supported; this command never installs");
  const result = await prepare({ label: args[0].slice(8) });
  console.log(JSON.stringify({ folder: result.folder, preparedOnly: true, installed: false, compatibilityPassed: false }));
}
