/** Explicit, local-only migration of the configured XHS Cookie. Never called by collection. */
const LIMIT_BYTES = 16_384;
const RESERVED_NAMES = /^(?:domain|path|expires|max-age|samesite|secure|httponly|priority|partitioned)$/i;
const configuredValue = env => env.XHS_COOKIE?.trim() || env.XIAOHONGSHU_COOKIE?.trim() || "";

export function configuredCookieStatus(sourceId, userId, env = process.env) {
  const owner = env.BROWSER_COOKIE_OWNER_ID?.trim() || "";
  return sourceId === "xiaohongshu" ? { configuredCookieAvailable: Boolean(configuredValue(env)), configuredCookieOwnerBound: Boolean(owner), configuredCookieReuseAllowed: Boolean(owner && userId && owner === userId) } : {};
}

// A Cookie request header has no trustworthy expiry/domain metadata. Do not invent it.
export function parseConfiguredXhsCookie(raw) {
  const invalid = () => { throw new Error("Configured Cookie format is invalid; update it locally before reuse"); };
  if (typeof raw !== "string" || !raw.trim() || Buffer.byteLength(raw, "utf8") > LIMIT_BYTES || /[\r\n\0]/.test(raw)) invalid();
  const fields = raw.trim().split(";");
  if (fields.length > 64) invalid();
  const seen = new Set();
  return fields.map(field => {
    const pair = field.trim(); const eq = pair.indexOf("=");
    if (eq < 1) invalid();
    const name = pair.slice(0, eq).trim(); let value = pair.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(name) || RESERVED_NAMES.test(name) || name.startsWith("__Host-") || seen.has(name)) invalid();
    // RFC cookie-octet, including '='; no control characters, header injection or attributes.
    if (value.length > 4096 || !/^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/.test(value)) invalid();
    seen.add(name);
    return { name, value, domain: ".xiaohongshu.com", path: "/", secure: true, sameSite: "Lax" };
  });
}

export async function reuseConfiguredCookie(id, body, { locks, launch, probe }, env = process.env) {
  if (id.sourceId !== "xiaohongshu" || body.confirmed !== true) throw new Error("Explicit configured Cookie reuse confirmation for Xiaohongshu is required");
  // No browser-supplied credentials, domains, expiry, proxy or alternate identity inputs.
  if (Object.keys(body).some(key => !["sourceId", "userId", "confirmed"].includes(key))) throw new Error("Configured Cookie reuse accepts only the authenticated identity and confirmation");
  if (body.sourceId !== id.sourceId || body.userId !== id.userId) throw new Error("Configured Cookie reuse identity does not match the isolated profile");
  const owner = env.BROWSER_COOKIE_OWNER_ID?.trim() || "";
  if (!owner) throw new Error("Configured Cookie owner binding is required in the local sidecar environment");
  if (owner !== body.userId) throw new Error("Configured Cookie reuse is not authorized for this account");
  const raw = configuredValue(env);
  if (!raw) throw new Error("Configured Cookie is unavailable; configure it in the sidecar environment or log in manually");
  const cookies = parseConfiguredXhsCookie(raw);
  if (locks.has(id.key)) throw new Error("Session busy; retry later");
  locks.add(id.key);
  try {
    const { context } = await launch(id, false);
    try { await context.addCookies(cookies); }
    catch { throw new Error("Configured Cookie import failed; check the isolated session manually"); }
    let result;
    try { result = await probe(id, { lockHeld: true, context }); }
    catch { result = { ok: true, sourceId: id.sourceId, status: "unverified", session: "unverified", service: "reachable", qualification: "unverified", target: "unverified", checkedAt: new Date().toISOString(), message: "Cookie import completed, but live login verification failed. Check or log in manually." }; }
    return { ...result, ...configuredCookieStatus(id.sourceId, body.userId, env), configuredCookieImported: true };
  } catch {
    // Playwright errors may contain cookie values. Never propagate/log that exception.
    throw new Error("Configured Cookie operation failed; check the isolated session or use manual login");
  } finally { locks.delete(id.key); }
}
