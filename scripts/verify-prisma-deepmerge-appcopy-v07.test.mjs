import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { APP_FILES, networkGuard, patchedPackage, unrelatedPackages } from "./verify-prisma-deepmerge-appcopy-v07.mjs";
test("full app package patch keeps all original scripts/dependencies except the two targeted repairs", () => {
  const pkg = { scripts: { build: "original", postinstall: "original" }, dependencies: { prisma: "^6.9.0", undici: "^7.29.0", next: "15.5.26" }, overrides: { postcss: "8.5.28" } };
  const patched = patchedPackage(pkg);
  assert.equal(pkg.dependencies.undici, "^7.29.0"); assert.equal(patched.dependencies.undici, "7.29.1");
  assert.deepEqual(patched.scripts, pkg.scripts); assert.equal(patched.dependencies.prisma, pkg.dependencies.prisma);
  assert.equal(patched.overrides.postcss, "8.5.28"); assert.deepEqual(patched.overrides["@prisma/config@6.19.3"], { "deepmerge-ts": "8.0.2" });
  assert(APP_FILES.every(file => !file.startsWith(".env") && !file.includes(".db")));
});
test("full app lock comparison excludes only intended repaired package entries", () => {
  const lock = { packages: { "": {}, "node_modules/undici": { version: "7.29.1" }, "node_modules/deepmerge-ts": { version: "8.0.2" }, "node_modules/next": { version: "15.5.26" }, "node_modules/other/node_modules/undici": { version: "6.29.0" } } };
  assert.deepEqual(unrelatedPackages(lock).map(([name]) => name), ["node_modules/next", "node_modules/other/node_modules/undici"]);
});
test("test/build guard blocks remote requests while retaining local IPC and font hosts", () => {
  function Socket() {}
  Socket.prototype.connect = function (...args) { return args; };
  const context = { require: name => { assert.equal(name, "node:net"); return { Socket }; }, URL, fetch: (url => url) };
  runInNewContext(networkGuard, context);
  const socket = new Socket();
  assert.doesNotThrow(() => socket.connect({ host: "127.0.0.1", port: 1 }));
  assert.doesNotThrow(() => socket.connect({ host: "fonts.googleapis.com", port: 443 }));
  assert.doesNotThrow(() => socket.connect("\\\\.\\pipe\\qa-test"));
  assert.throws(() => socket.connect({ host: "sytokens.cn", port: 443 }), /QA_REMOTE_NETWORK_FORBIDDEN/);
  assert.throws(() => socket.connect([{ host: "sytokens.cn", port: 443 }]), /QA_REMOTE_NETWORK_FORBIDDEN/);
  assert.throws(() => context.fetch("https://api.openai.com/v1/responses"), /QA_REMOTE_NETWORK_FORBIDDEN/);
  assert.doesNotThrow(() => context.fetch("https://fonts.gstatic.com/test.woff"));
});
