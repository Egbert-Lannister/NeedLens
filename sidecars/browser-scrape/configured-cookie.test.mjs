import { test } from "node:test";
import assert from "node:assert/strict";
import { configuredCookieStatus, parseConfiguredXhsCookie, reuseConfiguredCookie } from "./configured-cookie.mjs";
import { sessionVerdict } from "./dom-policy.mjs";

const env = { XHS_COOKIE: "a1=synthetic-device; web_session=synthetic-session==", BROWSER_COOKIE_OWNER_ID: "synthetic-owner-a" };
const id = { sourceId: "xiaohongshu", userId: "synthetic-owner-a", key: "synthetic-owner-a-xhs", path: "not-used-by-test" };
const body = { sourceId: "xiaohongshu", userId: "synthetic-owner-a", confirmed: true };
function harness(markers = {}) {
  const calls = []; const locks = new Set();
  const context = { async addCookies(cookies) { assert(locks.has(id.key)); calls.push({ op: "add", cookies }); } };
  return { calls, context, locks,
    async launch(actual, visible) { assert.equal(actual, id); assert.equal(visible, false); assert(locks.has(id.key)); calls.push({ op: "launch", key: actual.key }); return { context }; },
    async probe(actual, options) { assert.equal(actual, id); assert.equal(options.context, context); assert.equal(options.lockHeld, true); assert(locks.has(id.key)); calls.push({ op: "probe" }); return { ok: true, ...sessionVerdict(markers), qualification: "unverified", target: "unverified" }; },
  };
}

test("configuration presence is a source-scoped Boolean, not login or expiry", () => {
  assert.deepEqual(configuredCookieStatus("xiaohongshu", body.userId, env), { configuredCookieAvailable: true, configuredCookieOwnerBound: true, configuredCookieReuseAllowed: true });
  assert.deepEqual(configuredCookieStatus("xiaohongshu", body.userId, {}), { configuredCookieAvailable: false, configuredCookieOwnerBound: false, configuredCookieReuseAllowed: false });
  assert.deepEqual(configuredCookieStatus("zhihu", body.userId, env), {});
  assert.deepEqual(configuredCookieStatus("xiaohongshu", body.userId, { XIAOHONGSHU_COOKIE: "a1=synthetic" }), { configuredCookieAvailable: true, configuredCookieOwnerBound: false, configuredCookieReuseAllowed: false });
});
test("strict parser retains equals and restricts every cookie to secure XHS domain without invented expiry", () => {
  const cookies = parseConfiguredXhsCookie(env.XHS_COOKIE);
  assert.equal(cookies[1].value, "synthetic-session==");
  for (const cookie of cookies) {
    assert.equal(cookie.domain, ".xiaohongshu.com"); assert.equal(cookie.path, "/"); assert.equal(cookie.secure, true);
    assert.equal(cookie.expires, undefined); assert.equal(cookie.url, undefined);
  }
});
test("malformed, duplicate, oversized and Set-Cookie inputs fail without echoing credentials", () => {
  for (const raw of ["", "web_session", "a=b\r\nInjected: synthetic", "a=one; a=two", "a=b; Domain=evil.example", "a=b; Path=/", "a=b; Secure", "__Host-test=b", "a=hello world", "a=back\\slash", "a=" + "x".repeat(4097), Array.from({ length: 65 }, (_, i) => `a${i}=x`).join(";")]) {
    assert.throws(() => parseConfiguredXhsCookie(raw), { message: "Configured Cookie format is invalid; update it locally before reuse" });
  }
});
test("confirmation, source, configuration and credential-payload rejection precede launch", async () => {
  const state = harness();
  for (const candidate of [{ ...body, confirmed: false }, { ...body, cookie: "synthetic" }, { ...body, proxy: "http://127.0.0.1" }]) await assert.rejects(reuseConfiguredCookie(id, candidate, state, env));
  await assert.rejects(reuseConfiguredCookie({ ...id, sourceId: "zhihu" }, body, state, env));
  await assert.rejects(reuseConfiguredCookie(id, body, state, { BROWSER_COOKIE_OWNER_ID: body.userId }));
  await assert.rejects(reuseConfiguredCookie(id, body, state, { ...env, XHS_COOKIE: "malformed" }));
  assert.equal(state.calls.length, 0); assert.equal(state.locks.size, 0);
});
test("global configured Cookie is not claimable by an arbitrary authenticated owner", async () => {
  const state = harness();
  await assert.rejects(reuseConfiguredCookie(id, body, state, { ...env, BROWSER_COOKIE_OWNER_ID: "" }), /owner binding is required/);
  await assert.rejects(reuseConfiguredCookie({ ...id, userId: "other-owner" }, { ...body, userId: "other-owner" }, state, env), /not authorized/);
  await assert.rejects(reuseConfiguredCookie({ ...id, userId: "other-owner" }, body, state, env), /does not match/);
  const status = configuredCookieStatus("xiaohongshu", "other-owner", env);
  assert.equal(status.configuredCookieOwnerBound, true); assert.equal(status.configuredCookieReuseAllowed, false);
  assert.equal(JSON.stringify(status).includes(body.userId), false); assert.equal(state.calls.length, 0); assert.equal(state.locks.size, 0);
});
test("same-profile busy lock forbids overwrite, another profile stays untouched", async () => {
  const state = harness(); state.locks.add(id.key); state.locks.add("other-owner-xhs");
  await assert.rejects(reuseConfiguredCookie(id, body, state, env), /Session busy/);
  assert.equal(state.calls.length, 0); assert.equal(state.locks.size, 2);
});
test("import and actual probe share the owner lock; output contains no cookie value", async () => {
  const state = harness({ authenticated: true }); state.locks.add("other-owner-xhs");
  const result = await reuseConfiguredCookie(id, body, state, env);
  assert.deepEqual(state.calls.map(call => call.op), ["launch", "add", "probe"]);
  assert.equal(result.configuredCookieImported, true); assert.equal(result.session, "authenticated");
  assert.equal(result.qualification, "unverified"); assert.equal(result.target, "unverified");
  assert.deepEqual([...state.locks], ["other-owner-xhs"]);
  assert.equal(JSON.stringify(result).includes("synthetic-session"), false);
});
test("successful cookie addition never upgrades expired, challenged or unknown sessions", async () => {
  for (const [markers, expected] of [[{ anonymous: true }, "needs_login"], [{ authenticated: true, challenge: true }, "unverified"], [{}, "unverified"]]) {
    const state = harness(markers); const result = await reuseConfiguredCookie(id, body, state, env);
    assert.equal(result.configuredCookieImported, true); assert.equal(result.session, expected); assert.equal(state.locks.size, 0);
  }
});
test("browser exceptions are redacted and always release only this lock", async () => {
  const state = harness(); state.locks.add("other-owner-xhs");
  state.context.addCookies = async () => { throw new Error("internal browser error synthetic-session=="); };
  await assert.rejects(reuseConfiguredCookie(id, body, state, env), { message: "Configured Cookie operation failed; check the isolated session or use manual login" });
  assert.deepEqual(state.calls.map(call => call.op), ["launch"]); assert.deepEqual([...state.locks], ["other-owner-xhs"]);
});
test("failed live probe leaves import and validity distinct and redacts exception", async () => {
  const state = harness(); state.probe = async () => { throw new Error("internal synthetic-session=="); };
  const result = await reuseConfiguredCookie(id, body, state, env);
  assert.equal(result.configuredCookieImported, true); assert.equal(result.session, "unverified");
  assert.equal(JSON.stringify(result).includes("synthetic-session"), false); assert.equal(state.locks.size, 0);
});
