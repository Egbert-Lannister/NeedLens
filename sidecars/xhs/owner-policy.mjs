/** Pure authorization check; never reads a Cookie or starts an extractor. */
export function ownsConfiguredXhsCredentials(body, owner) {
  return Boolean(typeof owner === "string" && owner.trim() && body && typeof body === "object" && !Array.isArray(body) && body.userId === owner.trim() && Object.keys(body).every(key => ["url", "userId"].includes(key)));
}
