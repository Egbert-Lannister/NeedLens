import { test } from "node:test";
import assert from "node:assert/strict";
import { batchPath, publicRequestAllowed, summarizePages } from "./source-depth-acceptance-v07.mjs";
test("path scope and GET-only public destinations", () => {
  assert.throws(() => batchPath("../escape"));
  assert(publicRequestAllowed("https://itunes.apple.com/lookup?id=1232780281&country=us"));
  assert(publicRequestAllowed("https://hacker-news.firebaseio.com/v0/item/41648918.json"));
  for (const u of ["http://itunes.apple.com/lookup", "https://sytokens.cn/v1/chat/completions", "https://api.github.com/user", "https://evil.example/", "https://www.v2ex.com/api/v2/topics/1"]) assert(!publicRequestAllowed(u));
  assert(!publicRequestAllowed("https://api.github.com/repos/microsoft/TypeScript", "POST"));
});
const item = (id, contentHash = "one") => ({ externalId: id, parentId: "root", kind: "review", contentHash });
test("empty successful protocol is not content or pagination acceptance", () => {
  const report = summarizePages([{ status: "empty", items: [], coverage: { replies: "unknown" } }]);
  assert.equal(report.bodyObserved, false); assert.equal(report.replyObserved, false); assert.equal(report.multiPageRepliesObserved, false);
});
test("new unique replies in second registered continuation pass pagination; repeated IDs do not", () => {
  const first = { status: "partial", items: [item("a")], executionId: "first", createdCheckpointId: "server-id" };
  const second = { status: "partial", items: [item("b")], consumedCheckpointId: "server-id", checkpointCreatedByExecution: "first", executionId: "second" };
  const result = summarizePages([first, second]); assert(result.multiPageRepliesObserved); assert(result.processRestartCheckpointObserved);
  assert(!summarizePages([first, { ...second, items: [item("a")] }]).multiPageRepliesObserved);
});
test("unrelated rereads and missing checkpoint provenance do not pass continuation", () => {
  const first = { status: "partial", items: [item("a")], executionId: "first", createdCheckpointId: "first-chain" };
  const reread = { status: "partial", items: [item("b")], consumedCheckpointId: "new-chain", executionId: "second" };
  const result = summarizePages([first, reread]);
  assert(!result.multiPageRepliesObserved); assert(!result.processRestartCheckpointObserved);
});
test("metadata timestamps and different source IDs are not same-ID content edits", () => {
  assert(!summarizePages([{ status: "available", items: [{ ...item("a"), updatedAt: "2026-10-04" }, item("b", "different")] }]).naturalSameIdContentChangeObserved);
  assert(summarizePages([{ status: "available", items: [item("a")] }, { status: "available", items: [item("a", "changed")] }]).naturalSameIdContentChangeObserved);
});
