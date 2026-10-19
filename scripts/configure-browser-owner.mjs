/** Explicit local setup: resolve one existing account, generate a local bearer, never print secrets. */
import { randomBytes } from "node:crypto";
import { readFile, writeFile, lstat } from "node:fs/promises";
import { parseEnv } from "node:util";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ensure = (condition, code) => { if (!condition) throw Error(code); };
export function localBrowserConfiguration(ownerId, token) {
  ensure(typeof ownerId === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(ownerId), "INVALID_OWNER_ID");
  ensure(typeof token === "string" && /^[a-f0-9]{64}$/.test(token), "INVALID_GENERATED_BEARER");
  return "# Local browser configuration. Never commit or paste this file.\n"
    + "# Only the account below can explicitly import the configured Cookie.\n"
    + "BROWSER_SIDECAR_URL=http://127.0.0.1:8765\n"
    + `BROWSER_SIDECAR_TOKEN=${token}\nBROWSER_COOKIE_OWNER_ID=${ownerId}\n`;
}
export async function configureOwner(email, { workspace = root, entropy = () => randomBytes(32).toString("hex") } = {}) {
  ensure(typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "EXACT_ACCOUNT_EMAIL_REQUIRED");
  const database = path.join(workspace, "prisma/dev.db");
  const info = await lstat(database); ensure(info.isFile() && !info.isSymbolicLink(), "LOCAL_DATABASE_REQUIRED");
  const db = new DatabaseSync(database, { readOnly: true }); let owner;
  try {
    const rows = db.prepare("SELECT id FROM User WHERE lower(email)=lower(?)").all(email);
    ensure(rows.length === 1, "ONE_EXISTING_ACCOUNT_REQUIRED"); owner = rows[0].id;
  } finally { db.close(); }
  const destination = path.join(workspace, ".env.local"); let existing;
  try { const st = await lstat(destination); ensure(st.isFile() && !st.isSymbolicLink(), "LOCAL_ENV_ALIAS_FORBIDDEN"); existing = parseEnv(await readFile(destination, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (existing) {
    ensure(existing.BROWSER_COOKIE_OWNER_ID === owner && existing.BROWSER_SIDECAR_TOKEN?.length >= 24 && existing.BROWSER_SIDECAR_URL === "http://127.0.0.1:8765", "EXISTING_LOCAL_ENV_REQUIRES_REVIEW");
    return { configured: true, accountMatched: true, changed: false, cookieCopied: false };
  }
  await writeFile(destination, localBrowserConfiguration(owner, entropy()), { flag: "wx", mode: 0o600 });
  return { configured: true, accountMatched: true, changed: true, cookieCopied: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    ensure(process.argv.length === 3 && process.argv[2].startsWith("--email="), "USAGE_EMAIL_ARGUMENT_REQUIRED");
    console.log(JSON.stringify(await configureOwner(process.argv[2].slice(8))));
  } catch (error) {
    const code = /^[A-Z_]+$/.test(error.message || "") ? error.message : "LOCAL_BROWSER_SETUP_FAILED";
    console.error(JSON.stringify({ configured: false, code })); process.exitCode = 1;
  }
}
