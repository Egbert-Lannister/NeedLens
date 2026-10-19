import { describe, expect, it } from "vitest";
import { assertCronAuthorized } from "./queue";

describe("assertCronAuthorized", () => {
  it("rejects when CRON_SECRET is unset", () => {
    const prev = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    const req = new Request("http://localhost/api/cron/agent-advance");
    expect(assertCronAuthorized(req)).toMatchObject({ ok: false, status: 503 });
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });

  it("accepts Bearer and x-cron-secret headers", () => {
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    expect(
      assertCronAuthorized(
        new Request("http://localhost/api/cron/agent-advance", {
          headers: { authorization: "Bearer test-cron-secret" },
        })
      ).ok
    ).toBe(true);
    expect(
      assertCronAuthorized(
        new Request("http://localhost/api/cron/agent-advance", {
          headers: { "x-cron-secret": "test-cron-secret" },
        })
      ).ok
    ).toBe(true);
    expect(
      assertCronAuthorized(
        new Request("http://localhost/api/cron/agent-advance")
      )
    ).toMatchObject({ ok: false, status: 401 });
    expect(assertCronAuthorized(new Request("http://localhost/api/cron/agent-advance?secret=test-cron-secret"))).toMatchObject({ ok: false, status: 401 });
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });
});
