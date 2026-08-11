/**
 * Signup controls for public trials:
 * - SIGNUP_INVITE_CODE: required when set
 * - SIGNUP_RATE_LIMIT_PER_HOUR: default 5 per IP (0 disables)
 */

const hits = new Map<string, number[]>();

export function requiredInviteCode() {
  return process.env.SIGNUP_INVITE_CODE?.trim() || "";
}

export function assertSignupAllowed(opts: {
  inviteCode?: string | null;
  clientIp?: string | null;
}): { ok: true } | { ok: false; status: number; error: string } {
  const required = requiredInviteCode();
  if (required) {
    const provided = String(opts.inviteCode ?? "").trim();
    if (!provided || provided !== required) {
      return {
        ok: false,
        status: 403,
        error: "Valid invite code required to sign up",
      };
    }
  }

  const limit = Number(process.env.SIGNUP_RATE_LIMIT_PER_HOUR ?? "5");
  if (limit > 0) {
    const ip = (opts.clientIp || "unknown").slice(0, 64);
    const now = Date.now();
    const windowMs = 60 * 60 * 1000;
    const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (arr.length >= limit) {
      return {
        ok: false,
        status: 429,
        error: "Too many signup attempts. Try again later.",
      };
    }
    arr.push(now);
    hits.set(ip, arr);
  }

  return { ok: true };
}

/** Test helper */
export function _resetSignupRateLimitForTests() {
  hits.clear();
}
