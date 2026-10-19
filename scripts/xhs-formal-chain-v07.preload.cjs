/** Test process only: fixed local service, no dotenv/profile/other SQLite access. */
const fs = require("node:fs"), path = require("node:path"), net = require("node:net"), http = require("node:http"), https = require("node:https"), dns = require("node:dns");
const { fileURLToPath } = require("node:url");
const { createHash } = require("node:crypto");
function allowedHttp(url, method, mode) {
  try { const value = new URL(url); return mode === "live" && value.href === "http://127.0.0.1:8765/collect" && method.toUpperCase() === "POST"; } catch { return false; }
}
function allowedFile(file, folder) {
  if (typeof file === "number") return true;
  let resolved; try { resolved = path.resolve(file instanceof URL ? fileURLToPath(file) : String(file)); } catch { return false; }
  const base = path.basename(resolved), normalized = resolved.replaceAll("\\", "/").toLowerCase();
  if (/^\.env(?:\.|$)/i.test(base) || normalized.split("/").includes(".profiles")) return false;
  if (/\.(?:db|sqlite|sqlite3)(?:-(?:journal|wal|shm))?$/i.test(base)) {
    const expected = path.resolve(folder, "engineering.db").toLowerCase();
    return [expected, `${expected}-journal`, `${expected}-wal`, `${expected}-shm`].includes(resolved.toLowerCase());
  }
  return true;
}
function allowedSocket(args, mode) {
  if (Array.isArray(args[0])) return allowedSocket(args[0], mode);
  const first = args[0];
  if (first && typeof first === "object") {
    if (first.path) return process.platform === "win32" && String(first.path).startsWith("\\\\.\\pipe\\");
    return mode === "live" && first.host === "127.0.0.1" && Number(first.port) === 8765;
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return process.platform === "win32" && first.startsWith("\\\\.\\pipe\\");
  return mode === "live" && Number(first) === 8765 && args[1] === "127.0.0.1";
}
function install() {
  const folder = process.env.N2C_XHS_FORMAL_FOLDER, mode = process.env.N2C_XHS_FORMAL_MODE;
  if (!folder || !["prepare", "live", "synthetic"].includes(mode)) throw Error("XHS_GUARD_CONTEXT_REQUIRED");
  const deny = () => { throw Error("XHS_ENGINEERING_BOUNDARY_DENIED"); };
  const exists = fs.existsSync;
  fs.existsSync = function (file) { return allowedFile(file, folder) ? exists.call(this, file) : false; };
  for (const key of ["readFileSync", "readFile", "openSync", "open"]) { const original = fs[key]; fs[key] = function (file, ...rest) { if (!allowedFile(file, folder)) deny(); return original.call(this, file, ...rest); }; }
  for (const key of ["readFile", "open"]) { const original = fs.promises[key]; fs.promises[key] = async function (file, ...rest) { if (!allowedFile(file, folder)) deny(); return original.call(this, file, ...rest); }; }
  const actualFetch = globalThis.fetch;
  globalThis.fetch = function (input, init = {}) {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (!allowedHttp(url, init.method || input.method || "GET", mode)) deny();
    const body = JSON.parse(String(init.body || "null"));
    const digest = value => createHash("sha256").update(value).digest("hex");
    if (!body || body.userId !== process.env.BROWSER_COOKIE_OWNER_ID || body.sourceId !== "xiaohongshu" || typeof body.url !== "string" || digest(body.url) !== process.env.N2C_XHS_FORMAL_TARGET_SHA256 || !["extract", "replies"].includes(body.kind)) deny();
    if (new Headers(init.headers).get("Authorization") !== `Bearer ${process.env.BROWSER_SIDECAR_TOKEN}`) deny();
    return actualFetch(input, { ...init, redirect: "error" });
  };
  for (const module of [http, https]) for (const key of ["request", "get"]) { const original = module[key]; module[key] = function (...args) {
    const first = args[0], options = first && typeof first === "object" && !(first instanceof URL) ? first : args[1] || {};
    const url = typeof first === "string" || first instanceof URL ? String(first) : `http://${options.hostname || options.host}:${options.port}${options.path || "/"}`;
    if (module !== http || options.socketPath || !allowedHttp(url, options.method || "GET", mode)) deny();
    return original.apply(this, args);
  }; }
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) { if (!allowedSocket(args, mode)) deny(); return connect.apply(this, args); };
  for (const key of ["lookup", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCname", "resolveMx", "resolveTxt", "resolveSrv", "resolveNs", "reverse"]) {
    if (dns[key]) dns[key] = deny;
    if (dns.promises[key]) dns.promises[key] = async () => deny();
  }
  require("node:module").syncBuiltinESMExports();
}
module.exports = { allowedHttp, allowedFile, allowedSocket, install };
if (process.env.N2C_XHS_FORMAL_MODE) install();
