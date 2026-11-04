/* Foreground advances with POST; worker mode only polls saved progress with GET. */
(() => {
  let active = false;
  let halted = false;
  let timer;
  const root = () => document.getElementById('research-progress');
  function schedule() {
    clearTimeout(timer);
    if (halted || active || document.hidden) return;
    const form = root()?.querySelector('[data-advance-form]');
    if (form) timer = setTimeout(() => advance(form), 500);
    else if (root()?.dataset.workerActive === 'true') timer = setTimeout(() => advance(), 2000);
  }
  async function advance(form) {
    if (halted || active || document.hidden || (form && !form.isConnected)) return;
    active = true;
    const notice = root()?.querySelector('[data-advance-notice]');
    if (notice) notice.hidden = false;
    try {
      const response = await fetch(window.location.pathname, {
        method: form ? 'POST' : 'GET', credentials: 'same-origin',
        headers: {'HX-Request': 'true'}, body: form ? new FormData(form) : undefined
      });
      const documentResult = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = documentResult.getElementById('research-progress');
      if (!next) throw new Error('Unexpected response');
      root()?.replaceWith(document.importNode(next, true));
      if (window.htmx && root()) window.htmx.process(root());
      if (!response.ok) halted = true;
    } catch (_) {
      halted = true;
      const message = document.createElement('p');
      message.className = 'error';
      message.setAttribute('role', 'alert');
      message.textContent = '连接中断；请刷新查看已保存进度，再选择恢复。 / Connection interrupted. Refresh saved progress before resuming.';
      root()?.prepend(message);
    } finally {
      active = false;
      schedule();
    }
  }
  document.addEventListener('visibilitychange', schedule);
  document.addEventListener('DOMContentLoaded', schedule);
  document.addEventListener('htmx:afterSwap', schedule);
  document.addEventListener('submit', event => {
    if (root()?.contains(event.target)) { halted = true; clearTimeout(timer); }
  });
  window.addEventListener('pagehide', () => { halted = true; clearTimeout(timer); });
})();
