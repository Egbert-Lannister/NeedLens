import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionVerdict, sessionProbeFailure, assertContentIdentity } from "./dom-policy.mjs";
test("navigation diagnostics never echo URLs or credentials and do not call a network failure expired login", () => {
  const result = sessionProbeFailure(Error("net::ERR_PROXY_CONNECTION_FAILED https://synthetic.invalid/?cookie=synthetic-secret"));
  assert.equal(result.session, "unverified");
  assert.match(result.message, /proxy_unavailable/);
  assert(!JSON.stringify(result).includes("synthetic"));
  assert.match(sessionProbeFailure(Error("net::ERR_CONNECTION_RESET")).message, /connection_reset/);
  assert.match(sessionProbeFailure(Error("Timeout 25000ms exceeded")).message, /timeout/);
});
test("profile existence or absent DOM marker cannot prove login", () => {
  assert.equal(sessionVerdict({ authenticated: false, anonymous: false, challenge: false }).session, "unverified");
});
test("challenge and login gate override an account avatar", () => {
  assert.equal(sessionVerdict({ authenticated: true, anonymous: false, challenge: true }).status, "blocked");
  assert.equal(sessionVerdict({ authenticated: true, anonymous: true, challenge: false }).session, "needs_login");
  assert.equal(sessionVerdict({ authenticated: true, anonymous: false, challenge: false }).session, "authenticated");
});
test("Zhihu exact answer identity cannot change to search or another answer", () => {
  assert.throws(() => assertContentIdentity("zhihu", "https://www.zhihu.com/question/1/answer/2", "https://www.zhihu.com/question/1/answer/3"));
  assert.throws(() => assertContentIdentity("zhihu", "https://www.zhihu.com/question/1/answer/2", "https://www.zhihu.com/search?q=test"));
});
test("XHS feed and missing note identity are rejected", () => {
  assert.throws(() => assertContentIdentity("xiaohongshu", "https://www.xiaohongshu.com/explore/1234567890abcdef12345678", "https://www.xiaohongshu.com/explore"));
  assert.throws(() => assertContentIdentity("xiaohongshu", "https://www.xiaohongshu.com/explore", "https://www.xiaohongshu.com/explore/1234567890abcdef12345678"));
  assert.doesNotThrow(() => assertContentIdentity("xiaohongshu", "https://xhslink.com/example", "https://www.xiaohongshu.com/explore/1234567890abcdef12345678"));
});
