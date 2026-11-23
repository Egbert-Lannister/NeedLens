(() => {
  "use strict";
  const root = document.getElementById("artifact-reader");
  if (!root) return;
  const original = root.querySelector("#artifact-original");
  const button = root.querySelector("[data-copy-artifact]");
  const status = root.querySelector(".artifact-copy-status");
  if (!original || !button || !status) return;
  button.hidden = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      // JSON preserves CRLF and leading/trailing whitespace that HTML normalizes.
      await navigator.clipboard.writeText(JSON.parse(original.textContent));
      status.textContent = status.dataset.copied;
    } catch {
      status.textContent = status.dataset.copyFailed;
      const raw = root.querySelector(".artifact-raw");
      const details = raw.closest("details");
      if (details) details.open = true;
      raw.focus();
    } finally {
      button.disabled = false;
    }
  });
  // A browser back/forward cache restore must recheck current source access.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });
})();
