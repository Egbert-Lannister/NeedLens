import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";

const PREFIX = "enc:v1:";
const ALGO = "aes-256-gcm";
const IV_LEN = 12;

/** True when CREDENTIALS_ENCRYPTION_KEY is set (recommended for any public host). */
export function isCredentialsEncryptionEnabled() {
  return Boolean(resolveKeyMaterial());
}

function resolveKeyMaterial(): Buffer | null {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (!raw) return null;

  // 64 hex chars → 32 bytes
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }

  // standard base64 of 32 bytes
  try {
    const buf = Buffer.from(raw, "base64");
    if (buf.length === 32) return buf;
  } catch {
    // fall through
  }

  // Dev convenience: derive 32 bytes from any passphrase (document as ok for local only)
  return createHash("sha256").update(raw, "utf8").digest();
}

export function isEncryptedSecret(value: string | null | undefined) {
  return Boolean(value?.startsWith(PREFIX));
}

/**
 * Encrypt a secret for DB storage. If encryption key is unset, returns plaintext
 * (local/dev). Public hosts must set CREDENTIALS_ENCRYPTION_KEY.
 */
export function encryptSecret(plaintext: string | null | undefined): string | null {
  const text = plaintext?.trim() ?? "";
  if (!text) return null;
  if (isEncryptedSecret(text)) return text;

  const key = resolveKeyMaterial();
  if (!key) return text;

  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, enc]);
  return PREFIX + packed.toString("base64");
}

/**
 * Decrypt a DB value. Plaintext (legacy) values pass through unchanged.
 */
export function decryptSecret(stored: string | null | undefined): string | null {
  const text = stored?.trim() ?? "";
  if (!text) return null;
  if (!isEncryptedSecret(text)) return text;

  const key = resolveKeyMaterial();
  if (!key) {
    throw new Error(
      "Encrypted credentials found but CREDENTIALS_ENCRYPTION_KEY is not set"
    );
  }

  const packed = Buffer.from(text.slice(PREFIX.length), "base64");
  if (packed.length < IV_LEN + 16 + 1) {
    throw new Error("Corrupt encrypted credential");
  }
  const iv = packed.subarray(0, IV_LEN);
  const tag = packed.subarray(IV_LEN, IV_LEN + 16);
  const data = packed.subarray(IV_LEN + 16);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const out = Buffer.concat([decipher.update(data), decipher.final()]);
  return out.toString("utf8");
}

/** Encrypt if we have a key and value is still plaintext (idempotent migration). */
export function maybeUpgradeSecret(
  stored: string | null | undefined
): string | null | undefined {
  if (stored === null || stored === undefined) return stored;
  const text = stored.trim();
  if (!text || isEncryptedSecret(text)) return text;
  if (!resolveKeyMaterial()) return text;
  return encryptSecret(text);
}
