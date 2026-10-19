/* Frozen verification-only network guard. Never used as the research transport. */
const net = require("node:net");
const fs = require("node:fs");
const mode = process.env.N2C_VERIFICATION_NETWORK;
const logfile = process.env.N2C_VERIFICATION_NETWORK_LOG;
const allowed = {
  install: new Set(["registry.npmjs.org", "cdn.sheetjs.com"]),
  audit: new Set(["registry.npmjs.org"]),
  "prisma-engines": new Set(["binaries.prisma.sh"]),
  build: new Set(["fonts.googleapis.com", "fonts.gstatic.com"]),
  test: new Set(),
  offline: new Set(),
};
if (!allowed[mode] || !logfile) throw Error("V3_VERIFICATION_NETWORK_POLICY_REQUIRED");
const loopback = host => ["localhost", "127.0.0.1", "::1"].includes(host);
function check(host, port) {
  host = String(host || "localhost").replace(/^\[|\]$/g, "").toLowerCase();
  const localTest = ["test", "build"].includes(mode) && loopback(host);
  const permitted = localTest || allowed[mode].has(host) && Number(port || 443) === 443;
  fs.appendFileSync(logfile, JSON.stringify({ at: new Date().toISOString(), mode, host, port: port || null, permitted }) + "\n");
  if (!permitted) throw Error("V3_VERIFICATION_NETWORK_FORBIDDEN");
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (a && typeof a === "object") {
    if (!a.path) check(a.host || a.hostname, a.port);
    else if (!["test", "build"].includes(mode) || !String(a.path).startsWith("\\\\.\\pipe\\")) throw Error("V3_VERIFICATION_IPC_PATH_FORBIDDEN");
  } else if (typeof a === "number") check(typeof args[1] === "string" ? args[1] : "localhost", a);
  else if (typeof a === "string" && (!["test", "build"].includes(mode) || !a.startsWith("\\\\.\\pipe\\"))) throw Error("V3_VERIFICATION_IPC_PATH_FORBIDDEN");
  return connect.apply(this, args);
};
const fetch = globalThis.fetch;
if (fetch) globalThis.fetch = function (input, init) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  check(url.hostname, url.port || (url.protocol === "https:" ? 443 : 80));
  return fetch(input, init);
};
