// Pass runtime paths and extraction configuration only. Never forward the app's
// database, model, browser-session, or credential-encryption secrets to Python.
const allowed = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC",
  "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
  "LANG", "LC_ALL", "LC_CTYPE", "VIRTUAL_ENV",
  "DOCUMENT_EXTRACT_TOKEN", "DOCUMENT_EXTRACT_PORT",
]);

export function documentExtractionEnvironment(source) {
  return Object.fromEntries(Object.entries(source).filter(([key, value]) =>
    allowed.has(key.toUpperCase()) && typeof value === "string"));
}
