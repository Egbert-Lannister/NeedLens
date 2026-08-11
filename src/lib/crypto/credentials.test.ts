import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  maybeUpgradeSecret,
} from "./credentials";

describe("credentials crypto", () => {
  afterEach(() => {
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
  });

  it("round-trips with hex key", () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = "a".repeat(64);
    const enc = encryptSecret("sk-test-secret");
    expect(enc).toMatch(/^enc:v1:/);
    expect(isEncryptedSecret(enc)).toBe(true);
    expect(decryptSecret(enc)).toBe("sk-test-secret");
  });

  it("passes through plaintext when key unset", () => {
    const enc = encryptSecret("plain-key");
    expect(enc).toBe("plain-key");
    expect(decryptSecret("plain-key")).toBe("plain-key");
  });

  it("upgrades legacy plaintext when key present", () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = "b".repeat(64);
    const upgraded = maybeUpgradeSecret("legacy-token");
    expect(isEncryptedSecret(upgraded)).toBe(true);
    expect(decryptSecret(upgraded)).toBe("legacy-token");
  });
});
