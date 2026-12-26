(() => {
  "use strict";
  const root = document.getElementById("artifact-reader");
  if (!root) return;
  const entries = Array.from(root.querySelectorAll(".vr-outline a"), link => ({
    link, panel: document.getElementById(link.hash.slice(1))
  })).filter(entry => entry.panel);
  if (entries.length) {
    let nextFrame = null;
    function syncOutline() {
      nextFrame = null;
      let current = entries[0], lastTop = -Infinity;
      for (const entry of entries) {
        const top = entry.panel.getBoundingClientRect().top;
        if (top > 105) break;
        // Adjacent charts can share a row. Honor the clicked section.
        if (top > lastTop || entry.link.hash === location.hash) current = entry;
        lastTop = top;
      }
      for (const entry of entries) {
        if (entry === current) entry.link.setAttribute("aria-current", "location");
        else entry.link.removeAttribute("aria-current");
      }
    }
    function schedule() {
      if (nextFrame === null) nextFrame = requestAnimationFrame(syncOutline);
    }
    window.addEventListener("scroll", schedule, {passive: true});
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    syncOutline();
  }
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
