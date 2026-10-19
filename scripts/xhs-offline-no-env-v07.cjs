/** Test-only preload: hide dotenv files and reject non-loopback networking. */
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const dns = require("node:dns");
const { fileURLToPath } = require("node:url");
const dotenv = file => {
  try { return /^\.env(?:\.|$)/i.test(path.basename(file instanceof URL ? fileURLToPath(file) : String(file))); }
  catch { return false; }
};
const exists = fs.existsSync;
fs.existsSync = function (file) { return dotenv(file) ? false : exists.call(this, file); };
for (const api of ["readFileSync", "readFile", "openSync", "open"]) {
  const original = fs[api];
  fs[api] = function (file, ...rest) { if (dotenv(file)) throw Error("Offline XHS tests forbid dotenv reads"); return original.call(this, file, ...rest); };
}
for (const api of ["readFile", "open"]) {
  const original = fs.promises[api];
  fs.promises[api] = function (file, ...rest) { if (dotenv(file)) return Promise.reject(Error("Offline XHS tests forbid dotenv reads")); return original.call(this, file, ...rest); };
}
const local = host => [undefined, "", "localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const input = Array.isArray(args[0]) ? args[0] : args;
  const first = input[0], host = first && typeof first === "object" ? first.host || first.hostname : typeof input[1] === "string" ? input[1] : undefined;
  if (!local(host)) throw Error("Offline XHS tests allow loopback networking only");
  return connect.apply(this, args);
};
const lookup = dns.lookup, promiseLookup = dns.promises.lookup;
dns.lookup = function (host, ...rest) { if (!local(host)) throw Error("Offline XHS tests reject external DNS"); return lookup.call(this, host, ...rest); };
dns.promises.lookup = function (host, ...rest) { if (!local(host)) return Promise.reject(Error("Offline XHS tests reject external DNS")); return promiseLookup.call(this, host, ...rest); };
require("node:module").syncBuiltinESMExports();
