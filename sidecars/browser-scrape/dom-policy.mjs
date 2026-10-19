/** Pure policy helpers: selectors target visible UI only, never embedded private API state. */
export const SESSION_PROBES = {
  zhihu: { url: "https://www.zhihu.com/", authenticated: [".AppHeader-profile", "button.AppHeader-profileEntry"], anonymous: [".SignFlow", ".SignContainer-content", ".Modal-wrapper .SignFlow"] },
  xiaohongshu: { url: "https://www.xiaohongshu.com/explore", authenticated: [".side-bar a[href*='/user/profile/']", ".user.side-bar-component", ".user .channel[href*='/user/profile/']"], anonymous: [".login-container", ".login-modal", ".login-modal-mask"] },
  twitter: { url: "https://x.com/home", authenticated: ["[data-testid='SideNav_AccountSwitcher_Button']"], anonymous: ["[data-testid='loginButton']", "input[autocomplete='username']"] },
  linkedin: { url: "https://www.linkedin.com/feed/", authenticated: [".global-nav__me-photo"], anonymous: ["#session_key", "input[name='session_key']"] },
};
export function sessionVerdict({ authenticated, anonymous, challenge }) {
  if (challenge) return { status: "blocked", session: "unverified", message: "A verification or access challenge is visible. Complete it manually; automation will not bypass it." };
  if (anonymous) return { status: "needs_login", session: "needs_login", message: "A visible sign-in gate was detected. Sign in manually, then check again." };
  if (authenticated) return { status: "available", session: "authenticated", message: "A platform account control is currently visible. This verifies the browser session only, not API qualification or target access." };
  return { status: "unverified", session: "unverified", message: "No reliable visible login marker was found. Profile existence is not proof of authentication." };
}
/** Categorize navigation failures without returning browser errors, URLs or credentials. */
export function sessionProbeFailure(error) {
  const text = String(error?.message || "");
  const code = /ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED/.test(text) ? "proxy_unavailable"
    : /ERR_CONNECTION_RESET|ECONNRESET/.test(text) ? "connection_reset"
    : /ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(text) ? "dns_failure"
    : /ERR_CERT_|CERT_/.test(text) ? "tls_certificate_failure"
    : /ERR_BLOCKED_BY_CLIENT/.test(text) ? "navigation_blocked"
    : /Timeout|timed out|ETIMEDOUT/i.test(text) ? "timeout"
    : /EPERM|EACCES/.test(text) ? "browser_launch_denied" : "browser_check_failed";
  return { status: "unverified", session: "unverified", message: `Live session check failed (${code}); Cookie validity remains unknown. This is not a confirmed expired login.` };
}
export function assertContentIdentity(source, requested, actual) {
  const before = new URL(requested); const after = new URL(actual);
  const within = (host, root) => host === root || host.endsWith(`.${root}`);
  if (source === "zhihu") {
    if (!within(after.hostname, "zhihu.com")) throw new Error("Navigation left the selected source");
    const patterns = [/\/answer\/(\d+)/, /\/question\/(\d+)/, /\/p\/(\d+)/];
    if (!patterns.some(pattern => before.pathname.match(pattern))) throw new Error("Requested content URL is not a supported Zhihu question, answer or article");
    for (const pattern of patterns) { const expected = before.pathname.match(pattern)?.[1]; if (expected && after.pathname.match(pattern)?.[1] !== expected) throw new Error("Requested content identity changed"); }
  } else if (source === "xiaohongshu") {
    const pattern = /\/(?:explore|discovery\/item)\/([a-f0-9]{24})/i;
    const expected = before.pathname.match(pattern)?.[1]; const found = after.pathname.match(pattern)?.[1];
    if (!within(after.hostname, "xiaohongshu.com") || !found || (expected && expected.toLowerCase() !== found.toLowerCase()) || (!expected && !within(before.hostname, "xhslink.com"))) throw new Error("Requested note was not retrieved; use its original valid share link");
  } else throw new Error("Known deep browser source required");
}
