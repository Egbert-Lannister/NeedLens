import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { collectionScrollGeometry, collectionScrollContinuation, waitForCollectionScroll } from "./scroll-policy.mjs";

// Synthetic DOM only. Do not launch Playwright, load .env, or access a profile.
class Element {
  constructor(options = {}) {
    Object.assign(this, {
      clientHeight: 500, scrollHeight: 2000, scrollTop: 0, scrollLeft: 0,
      style: { display: "block", visibility: "visible", overflowY: "auto" },
      rendered: true, ignoresScroll: false, throwsScroll: false,
    }, options);
    this.scrollCalls = [];
  }
  getClientRects() { return this.rendered ? [{}] : []; }
  scrollTo(options) {
    this.scrollCalls.push(options);
    if (this.throwsScroll) throw new Error("Synthetic movement failure");
    if (!this.ignoresScroll) this.scrollTop = Math.min(Math.max(0, options.top), Math.max(0, this.scrollHeight - this.clientHeight));
  }
}
function browser(candidates, { root = new Element(), body = new Element(), gates = [], content = [] } = {}) {
  const document = { querySelectorAll: selector => {
    if ([".note-scroller, .comments-container", ".Comments-container"].includes(selector)) return candidates;
    if (selector === ".login-modal") return gates;
    if ([".SignFlow", ".login-container"].includes(selector)) return [];
    return content;
  }, scrollingElement: root, body };
  const context = vm.createContext({ document, HTMLElement: Element, getComputedStyle: element => element.style });
  const evaluate = vm.runInContext(`(${collectionScrollGeometry.toString()})`, context);
  return { sample: input => JSON.parse(JSON.stringify(evaluate({ source: "xiaohongshu", requestedOffset: 0, ...input }))), root, body };
}
function attempt(browser, requestedOffset = 0) {
  const attempted = browser.sample({ requestedOffset });
  const settled = browser.sample({ requestedOffset, observeOnly: true });
  return { attempted, settled, decision: collectionScrollContinuation(attempted, settled) };
}

test("later actual scroll container wins over the first rendered, non-scrollable match", () => {
  const first = new Element({ clientHeight: 500, scrollHeight: 500 });
  const actual = new Element();
  const result = attempt(browser([first, actual]), 400);
  assert.equal(result.attempted.targetKind, "platform_container");
  assert.equal(result.attempted.candidateIndex, 1);
  assert.equal(first.scrollCalls.length, 0);
  assert.equal(actual.scrollCalls.length, 1);
  assert.equal(actual.scrollCalls[0].behavior, "instant");
  assert.deepEqual(result.decision.continuation, { offset: 800 });
});

test("hidden, unrendered, zero-height and non-scroll CSS candidates are skipped", () => {
  const candidates = [
    new Element({ rendered: false }),
    new Element({ style: { display: "none", visibility: "visible", overflowY: "auto" } }),
    new Element({ style: { display: "block", visibility: "hidden", overflowY: "auto" } }),
    new Element({ clientHeight: 0 }),
    new Element({ style: { display: "block", visibility: "visible", overflowY: "hidden" } }),
    new Element({ style: { display: "block", visibility: "visible", overflowY: "visible" } }),
    new Element(),
  ];
  assert.equal(attempt(browser(candidates), 400).settled.candidateIndex, 6);
  assert.equal(candidates.slice(0, -1).reduce((sum, item) => sum + item.scrollCalls.length, 0), 0);
});

test("document fallback uses the same geometry and never scrolls a locked background", () => {
  const fallback = browser([]);
  const result = attempt(fallback, 400);
  assert.equal(result.settled.targetKind, "document");
  assert.equal(result.settled.appliedOffset, 400);
  assert.deepEqual(result.decision.continuation, { offset: 800 });
  const locked = browser([], { body: new Element({ style: { overflowY: "hidden" } }) });
  const stopped = attempt(locked);
  assert.equal(stopped.decision.reason, "no_scrollable_container");
  assert.equal(stopped.decision.continuation, undefined);
  assert.equal(locked.root.scrollCalls.length, 0);
});

test("initial zero-offset batch may continue, with only redacted numeric geometry", () => {
  const result = attempt(browser([new Element()]));
  assert.deepEqual(result.decision.continuation, { offset: 400 });
  assert.deepEqual(result.settled, {
    targetKind: "platform_container", candidateIndex: 0,
    requestedOffset: 0, initialOffset: 0, appliedOffset: 0,
    clientHeight: 500, scrollHeight: 2000, maxOffset: 1500, remaining: 1500, movementError: false,
  });
  assert.equal(/cookie|token|url|author|text|html|userId/i.test(JSON.stringify(result)), false);
});

test("reopened page clamp stops instead of inventing a later cursor", () => {
  const result = attempt(browser([new Element({ scrollHeight: 1100 })]), 1000);
  assert.equal(result.settled.appliedOffset, 600);
  assert.equal(result.decision.reason, "requested_offset_clamped");
  assert.equal(result.decision.continuation, undefined);
  assert.match(result.decision.limitation, /Reopened pages/);
});

test("ignored movement that never reaches the requested cursor still stops", () => {
  const result = attempt(browser([new Element({ ignoresScroll: true })]), 400);
  assert.equal(result.decision.reason, "no_forward_progress");
  assert.equal(result.decision.continuation, undefined);
  const restoredButIgnored = attempt(browser([new Element({ scrollTop: 558, ignoresScroll: true })]), 400);
  assert.equal(restoredButIgnored.decision.reason, "requested_offset_not_reached");
  assert.equal(restoredButIgnored.decision.continuation, undefined);
});

test("restored equal or higher positions can continue once the requested cursor is reached", () => {
  for (const scrollTop of [400, 558]) {
    const result = attempt(browser([new Element({ scrollTop })]), 400);
    assert.equal(result.settled.appliedOffset, 400);
    assert.equal(result.decision.reason, "continuation_available");
    assert.deepEqual(result.decision.continuation, { offset: 800 });
  }
});

test("redacted live-owner r2 batch2 geometry no longer mistakes restore558 to requested400 for no progress", () => {
  // Geometry only from the live engineering observation; no material, URL or session data.
  const attempted = { targetKind: "platform_container", candidateIndex: 0, requestedOffset: 400, initialOffset: 558, appliedOffset: 400, clientHeight: 518, scrollHeight: 3557, maxOffset: 3039, remaining: 2639, movementError: false };
  const settled = { targetKind: "platform_container", candidateIndex: 0, requestedOffset: 400, initialOffset: 400, appliedOffset: 400, clientHeight: 518, scrollHeight: 4210, maxOffset: 3692, remaining: 3292, movementError: false };
  const decision = collectionScrollContinuation(attempted, settled, { status: "ready" });
  assert.deepEqual(decision.continuation, { offset: 800 });
  assert.equal(decision.reason, "continuation_available");
  assert(decision.continuation.offset > attempted.requestedOffset);
  assert(decision.continuation.offset <= settled.maxOffset);
});

test("a tolerance-sized range beyond the requested cursor cannot create a nonadvancing continuation", () => {
  const attempted = { targetKind: "platform_container", candidateIndex: 0, requestedOffset: 400, initialOffset: 558, appliedOffset: 399, clientHeight: 500, scrollHeight: 900.5, maxOffset: 400.5, remaining: 1.5, movementError: false };
  const settled = { ...attempted, initialOffset: 399 };
  const decision = collectionScrollContinuation(attempted, settled, { status: "ready" });
  assert.equal(decision.reason, "no_forward_progress");
  assert.equal(decision.continuation, undefined);
});

test("scroll exceptions stop and observation-only mode never scrolls", () => {
  const element = new Element({ throwsScroll: true });
  const dom = browser([element]);
  const result = attempt(dom, 400);
  assert.equal(element.scrollCalls.length, 1);
  assert.equal(result.decision.reason, "scroll_failed");
  assert.equal(result.decision.continuation, undefined);
});

test("changed target or unexpected settled offset stops without a cursor", () => {
  const candidates = [new Element(), new Element()];
  const dom = browser(candidates);
  const attempted = dom.sample({ requestedOffset: 400 });
  candidates[0].rendered = false;
  const changed = collectionScrollContinuation(attempted, dom.sample({ requestedOffset: 400, observeOnly: true }));
  assert.equal(changed.reason, "scroll_target_changed");
  assert.equal(changed.continuation, undefined);
  const mismatched = collectionScrollContinuation(attempted, { ...attempted, appliedOffset: 450 });
  assert.equal(mismatched.reason, "requested_offset_not_reached");
  assert.equal(mismatched.continuation, undefined);
});

test("bounded settling observes lazy-rendered height without chasing it", () => {
  const element = new Element({ scrollHeight: 1000 });
  const dom = browser([element]);
  const attempted = dom.sample({ requestedOffset: 400 });
  element.scrollHeight = 2200;
  const settled = dom.sample({ requestedOffset: 400, observeOnly: true });
  assert.equal(element.scrollCalls.length, 1);
  assert.equal(settled.remaining, 1300);
  assert.deepEqual(collectionScrollContinuation(attempted, settled).continuation, { offset: 800 });
});

test("last reachable offset is bounded and bottom never means complete coverage", () => {
  const nearEnd = attempt(browser([new Element({ scrollHeight: 1100 })]), 400);
  assert.deepEqual(nearEnd.decision.continuation, { offset: 600 });
  const end = attempt(browser([new Element({ scrollHeight: 1100 })]), 600);
  assert.equal(end.decision.reason, "rendered_scroll_end");
  assert.equal(end.decision.continuation, undefined);
  assert.match(end.decision.limitation, /not proof of complete/);
  assert.equal(Object.hasOwn(end.decision, "complete"), false);
});

test("both supported platforms share the policy and invalid input is rejected", () => {
  const dom = browser([new Element()]);
  assert.equal(dom.sample({ source: "zhihu" }).targetKind, "platform_container");
  assert.throws(() => dom.sample({ source: "other" }), /Invalid/);
  assert.throws(() => dom.sample({ requestedOffset: -1 }), /Invalid/);
  assert.equal(collectionScrollContinuation(null, {}).reason, "invalid_geometry");
});

test("readiness polls the shared geometry without moving and waits for delayed container/range", () => {
  const candidates = [];
  const dom = browser(candidates);
  const request = { requestedOffset: 800, waitForReady: true, observeOnly: true };
  assert.equal(dom.sample(request), false); // A blank, scrollable document is not platform readiness.
  const element = new Element({ scrollHeight: 1000 });
  candidates.push(element);
  assert.equal(dom.sample(request), false); // Container exists, but current range cannot reach 800.
  element.scrollHeight = 3521;
  const ready = dom.sample(request);
  assert.equal(ready.status, "ready");
  assert.equal(ready.geometry.targetKind, "platform_container");
  assert.equal(ready.geometry.maxOffset, 3021);
  assert.equal(ready.geometry.appliedOffset, 0);
  assert.equal(element.scrollCalls.length, 0);
  assert.equal(dom.root.scrollCalls.length, 0);
});

test("readiness stops at login/challenge before geometry and cannot trigger scrolling", () => {
  const element = new Element();
  const gate = new Element();
  const request = { requestedOffset: 800, waitForReady: true }; // Even omitted observeOnly cannot scroll.
  const login = browser([element], { gates: [gate] });
  assert.deepEqual(login.sample(request), { status: "needs_login" });
  const challenge = browser([element], { gates: [gate], body: new Element({ innerText: "请完成验证 synthetic-private-text" }) });
  assert.deepEqual(challenge.sample(request), { status: "blocked" });
  assert.equal(JSON.stringify(challenge.sample(request)).includes("synthetic-private-text"), false);
  assert.equal(element.scrollCalls.length, 0);
  gate.rendered = false;
  assert.equal(login.sample(request).status, "ready");
});

test("document readiness needs rendered platform content, not only generic page height", () => {
  const content = [];
  const dom = browser([], { content });
  const request = { requestedOffset: 400, waitForReady: true };
  assert.equal(dom.sample(request), false);
  content.push(new Element({ rendered: false }));
  assert.equal(dom.sample(request), false);
  content[0].rendered = true;
  assert.equal(dom.sample(request).status, "ready");
  assert.equal(dom.root.scrollCalls.length, 0);
});

test("bounded wait calls Playwright once with read-only polling and disposes its result", async () => {
  let calls = 0;
  let disposed = 0;
  const result = await waitForCollectionScroll({ async waitForFunction(fn, input, options) {
    calls++;
    assert.equal(fn, collectionScrollGeometry);
    assert.deepEqual(input, { source: "xiaohongshu", requestedOffset: 800, observeOnly: true, waitForReady: true });
    assert.deepEqual(options, { polling: 100, timeout: 6000 });
    return { async jsonValue() { return { status: "ready" }; }, async dispose() { disposed++; } };
  } }, { source: "xiaohongshu", requestedOffset: 800 });
  assert.deepEqual(result, { status: "ready" });
  assert.equal(calls, 1);
  assert.equal(disposed, 1);
});

test("readiness timeout is bounded, does not retry or advance even if a later sample is ready", async () => {
  let calls = 0;
  const readiness = await waitForCollectionScroll({ async waitForFunction() {
    calls++;
    throw Object.assign(new Error("Synthetic timeout"), { name: "TimeoutError" });
  } }, { source: "xiaohongshu", requestedOffset: 800 });
  assert.deepEqual(readiness, { status: "timed_out" });
  assert.equal(calls, 1);
  const ready = attempt(browser([new Element()]), 400);
  const stopped = collectionScrollContinuation(ready.attempted, ready.settled, readiness);
  assert.equal(stopped.reason, "scroll_readiness_timeout");
  assert.equal(stopped.continuation, undefined);
  assert.match(stopped.limitation, /six-second/);
});

test("readiness browser failures propagate without silently becoming successful or being retried", async () => {
  let calls = 0;
  await assert.rejects(waitForCollectionScroll({ async waitForFunction() {
    calls++;
    throw new Error("Synthetic closed page");
  } }, { source: "xiaohongshu", requestedOffset: 800 }), /Synthetic closed page/);
  assert.equal(calls, 1);
});

test("server uses the shared policy without changing partial evidence or parent semantics", () => {
  // Static contract: read code, not credentials, a live browser or stored material.
  const source = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
  assert.equal((source.match(/page\.evaluate\(collectionScrollGeometry/g) || []).length, 2);
  assert.match(source, /continuation: scrollDecision\.continuation/);
  assert.match(source, /scrollGeometry: \{ readiness: scrollReadiness, attempted: scrollAttempt, settled: scrollSettled/);
  assert.match(source, /observeOnly: scrollReadiness\.status !== "ready"/);
  assert.match(source, /collectionScrollContinuation\(scrollAttempt, scrollSettled, scrollReadiness\)/);
  const waitAt = source.indexOf("const scrollReadiness = await waitForCollectionScroll");
  const moveAt = source.indexOf("const scrollAttempt = await page.evaluate");
  const checks = source.slice(waitAt, moveAt);
  assert.match(checks, /assertContentIdentity/);
  assert.match(checks, /\["blocked", "needs_login"\]\.includes\(scrollReadiness.status\)/);
  assert.match(checks, /evidence: \[\]/);
  assert.match(source, /Rendered DOM, including offscreen rendered nodes/);
  assert.match(source, /completeness: "partial"/);
  assert.match(source, /parentRelationship: explicitParent \? "explicit_platform_parent" : "content_root_only"/);
  assert.doesNotMatch(source, /continuation: data\.remaining|offset: offset \+ Math\.max/);
});
