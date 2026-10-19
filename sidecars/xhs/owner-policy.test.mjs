import { test } from "node:test";
import assert from "node:assert/strict";
import { ownsConfiguredXhsCredentials } from "./owner-policy.mjs";

test("configured legacy extractor requires an exact locally bound owner", () => {
  const body = { url: "https://www.xiaohongshu.com/explore/0123456789abcdef01234567", userId: "synthetic-owner" };
  assert.equal(ownsConfiguredXhsCredentials(body, "synthetic-owner"), true);
  for (const owner of [undefined, "", " ", "other-owner"]) assert.equal(ownsConfiguredXhsCredentials(body, owner), false);
  for (const userId of [undefined, "", "other-owner", ["synthetic-owner"]]) assert.equal(ownsConfiguredXhsCredentials({ ...body, userId }, "synthetic-owner"), false);
});
test("caller credentials, identity overrides and malformed bodies are rejected", () => {
  for (const body of [null, [], "synthetic-owner", { userId: "synthetic-owner", cookie: "synthetic" }, { userId: "synthetic-owner", ownerId: "synthetic-owner" }, { userId: "synthetic-owner", proxy: "http://127.0.0.1" }]) assert.equal(ownsConfiguredXhsCredentials(body, "synthetic-owner"), false);
});
