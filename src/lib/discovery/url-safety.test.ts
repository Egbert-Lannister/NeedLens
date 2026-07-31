import { describe, expect, it } from "vitest";
import { assertSafePublicHttpUrl } from "./url-safety";

describe("assertSafePublicHttpUrl", () => {
  it("allows public https URLs", () => {
    const u = assertSafePublicHttpUrl("https://example.com/path");
    expect(u.hostname).toBe("example.com");
  });

  it("blocks localhost and private IPs", () => {
    expect(() => assertSafePublicHttpUrl("http://localhost/admin")).toThrow(
      /private|local/i
    );
    expect(() => assertSafePublicHttpUrl("http://127.0.0.1/")).toThrow();
    expect(() => assertSafePublicHttpUrl("http://192.168.1.1/")).toThrow();
    expect(() => assertSafePublicHttpUrl("http://10.0.0.5/")).toThrow();
  });

  it("blocks non-http schemes", () => {
    expect(() => assertSafePublicHttpUrl("file:///etc/passwd")).toThrow(/http/i);
  });
});
