import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { manifestFor, prepare } from "./prepare-prisma-deepmerge-compat-v07.mjs";

test("override is scoped to the exact Prisma config dependency without changing Prisma major", () => {
  assert.deepEqual(manifestFor(false).dependencies, manifestFor(true).dependencies);
  assert.equal(manifestFor(true).dependencies.prisma, "6.19.3");
  assert.deepEqual(manifestFor(true).overrides, { "@prisma/config@6.19.3": { "deepmerge-ts": "8.0.2" } });
  assert.equal(manifestFor(false).overrides, undefined);
});

test("preparation copies only schema/migrations and rejects reusing the experiment", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-prisma-compat-test-"));
  await mkdir(path.join(root, "prisma/migrations/0001"), { recursive: true });
  await mkdir(path.join(root, "node_modules"));
  for (const file of ["package.json", "package-lock.json", "node_modules/.package-lock.json"]) await writeFile(path.join(root, file), "{\"fixture\":true}\n");
  await writeFile(path.join(root, "prisma/schema.prisma"), "// synthetic fixture\n");
  await writeFile(path.join(root, "prisma/migrations/0001/migration.sql"), "SELECT 1;\n");
  await writeFile(path.join(root, ".env"), "DO_NOT_COPY=synthetic\n");
  const result = await prepare({ root, label: "test" });
  assert.equal(result.installed, false);
  assert.equal(result.compatibilityPassed, false);
  for (const arm of ["baseline", "patched"]) {
    assert.equal(await readFile(path.join(result.folder, arm, "prisma/schema.prisma"), "utf8"), "// synthetic fixture\n");
    await assert.rejects(readFile(path.join(result.folder, arm, ".env")), { code: "ENOENT" });
    await assert.rejects(readFile(path.join(result.folder, arm, "node_modules/package.json")), { code: "ENOENT" });
  }
  await assert.rejects(prepare({ root, label: "test" }), { code: "EEXIST" });
  await assert.rejects(prepare({ root, label: "../escape" }), /Invalid experiment label/);
});
