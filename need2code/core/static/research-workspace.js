/* Version-bound read panels. No source content is persisted in browser storage. */
(() => {
  const progress = () => document.getElementById('research-progress');
  const overview = document.getElementById('research-question-view');
  const drawer = document.getElementById('research-evidence-drawer');
  const panel = drawer?.querySelector('[data-workspace-panel]');
  let generation = 0, controller, opener;
  function clear() {
    generation++; controller?.abort();
    if (panel) panel.replaceChildren();
    if (drawer) drawer.hidden = true;
  }
  function update() {
    const template = document.getElementById('research-workspace-data');
    if (!template) { overview?.replaceChildren(); clear(); return; }
    const open = new Set([...overview.querySelectorAll('details[open]')].map(d => d.querySelector('summary')?.textContent));
    overview.replaceChildren(template.content.cloneNode(true));
    overview.querySelectorAll('details').forEach(d => { d.open = open.has(d.querySelector('summary')?.textContent); });
    // Any content generation can invalidate a source, review, or memory binding.
    clear();
  }
  document.addEventListener('research:updated', update);
  document.addEventListener('click', async event => {
    if (event.target.closest('[data-workspace-close]')) { clear(); opener?.focus(); return; }
    const button = event.target.closest('[data-workspace-url]');
    if (!button || !drawer || !panel) return;
    event.preventDefault();
    const url = new URL(button.dataset.workspaceUrl, location.href);
    if (url.origin !== location.origin) return;
    clear(); opener = button; drawer.hidden = false; drawer.focus();
    panel.textContent = '正在读取已保存记录… / Reading saved records…';
    const version = progress()?.dataset.contentVersion;
    const access = progress()?.dataset.accessVersion;
    const epoch = generation;
    controller = new AbortController();
    try {
      const response = await fetch(url, {credentials: 'same-origin', signal: controller.signal,
        headers: {'HX-Request': 'true', 'X-Research-Content-Version': version || ''}});
      if (epoch !== generation) return;
      if (response.redirected || [401,403,404,410].includes(response.status) ||
          response.headers.get('X-Research-Access-Version') !== access) {
        clear(); overview?.replaceChildren();
        progress()?.replaceChildren();
        document.dispatchEvent(new Event('research:updated'));
        const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent='材料访问已变化，请刷新研究记录后重新查看。 / Material access changed. Refresh the research record before reopening.';overview?.append(notice);
        return;
      }
      if (response.status === 409 || response.headers.get('X-Research-Content-Version') !== version ||
          progress()?.dataset.contentVersion !== version || progress()?.dataset.accessVersion !== access) {
        panel.textContent = '记录已变化，请刷新进度后重新查看。 / Records changed. Refresh progress and reopen.';
        return;
      }
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (epoch !== generation) return;
      const content = parsed.querySelector('[data-research-content]');
      if (!content) throw new Error('Invalid panel');
      panel.replaceChildren(...[...content.childNodes].map(n => document.importNode(n, true)));
      // Apply a locator only to the freshly authorized original. Browser
      // offsets and persisted citation offsets both count UTF-16 units.
      const quote = button.dataset.workspaceQuote?.replace(/\r\n?/g, '\n');
      const original = quote && panel.querySelector('pre');
      if (original && quote.trim()) {
        const text = original.textContent;
        let at = Number(button.dataset.workspaceQuoteStart);
        if (!Number.isSafeInteger(at) || at < 0 || !text.startsWith(quote, at)) {
          at = text.indexOf(quote);
          if (at < 0 || at !== text.lastIndexOf(quote)) return;
        }
        const highlight = document.createElement('mark');
        highlight.textContent = quote;
        original.replaceChildren(text.slice(0, at), highlight, text.slice(at + quote.length));
        highlight.scrollIntoView({block: 'center'});
      }
    } catch (error) {
      if (error.name !== 'AbortError' && epoch === generation) panel.textContent = '读取失败。已保存记录未改变，请稍后重试。 / Read failed. Saved records are unchanged; retry later.';
    }
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !drawer?.hidden) { clear(); opener?.focus(); } });
  window.addEventListener('pagehide', clear);
})();
