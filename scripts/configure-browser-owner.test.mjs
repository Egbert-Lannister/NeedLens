import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseEnv } from "node:util";
import { configureOwner, localBrowserConfiguration } from "./configure-browser-owner.mjs";

test("local config validates identifiers, contains no Cookie and no cross-account defaults", () => {
  const config = parseEnv(localBrowserConfiguration("synthetic-owner", "a".repeat(64)));
  assert.equal(config.BROWSER_COOKIE_OWNER_ID, "synthetic-owner");
  assert.equal(config.BROWSER_SIDECAR_URL, "http://127.0.0.1:8765");
  assert.equal(Object.keys(config).length, 3);
  assert.throws(() => localBrowserConfiguration("x\nXHS_COOKIE=bad", "a".repeat(64)));
  assert.throws(() => localBrowserConfiguration("x", "short"));
});
test("setup is read-only on DB, exclusive, idempotent for same owner and rejects other owners", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "n2c-browser-owner-synthetic-"));
  try {
    await mkdir(path.join(workspace, "prisma"));
    const file = path.join(workspace, "prisma/dev.db"), db = new DatabaseSync(file);
    db.exec("CREATE TABLE User(id TEXT PRIMARY KEY,email TEXT); INSERT INTO User VALUES('owner-a','a@example.invalid'),('owner-b','b@example.invalid')"); db.close();
    const before = await readFile(file), opts = { workspace, entropy: () => "b".repeat(64) };
    await assert.rejects(configureOwner("missing@example.invalid", opts), /ONE_EXISTING_ACCOUNT/);
    const created = await configureOwner("A@example.invalid", opts);
    assert.deepEqual(created, { configured: true, accountMatched: true, changed: true, cookieCopied: false });
    assert.equal((await configureOwner("a@example.invalid", opts)).changed, false);
    await assert.rejects(configureOwner("b@example.invalid", opts), /EXISTING_LOCAL_ENV_REQUIRES_REVIEW/);
    assert.deepEqual(await readFile(file), before);
    assert(!JSON.stringify(created).includes("owner-a"));
    await writeFile(path.join(workspace, ".env.local"), "OTHER_CONFIG=preserve\n");
    await assert.rejects(configureOwner("a@example.invalid", opts), /EXISTING_LOCAL_ENV_REQUIRES_REVIEW/);
    assert.equal(await readFile(path.join(workspace, ".env.local"), "utf8"), "OTHER_CONFIG=preserve\n");
  } finally {
    assert(workspace.startsWith(path.join(tmpdir(), "n2c-browser-owner-synthetic-")));
    await rm(workspace, { recursive: true, force: true });
  }
});
