/* Foreground advances with POST; worker mode only polls saved progress with GET. */
(() => {
  if (document.getElementById('research-progress')?.dataset.statusUrl) {
    versionedProgress();
    return;
  }
  let active = false;
  let halted = null;
  let timer;
  const root = () => document.getElementById('research-progress');
  // Let the submitted step save its response if the page closes. Polls can
  // disconnect, and pagehide still prevents scheduling another step.
  function progressRequest(form, signal) {
    return fetch(window.location.pathname, {
      method: form ? 'POST' : 'GET', credentials: 'same-origin', keepalive: Boolean(form),
      headers: {'HX-Request': 'true'}, body: form ? new FormData(form) : undefined, signal
    });
  }
  function schedule() {
    clearTimeout(timer);
    if (halted || active || document.hidden) return;
    const form = root()?.querySelector('[data-advance-form]');
    if (form) timer = setTimeout(() => advance(form), 500);
    else if (root()?.dataset.workerActive === 'true') timer = setTimeout(() => advance(), 2000);
    else if (root()?.dataset.researchWakeAt) {
      const delay = Date.parse(root().dataset.researchWakeAt) - Date.now();
      if (Number.isFinite(delay)) timer = setTimeout(() => advance(), Math.max(500, Math.min(delay, 60000)));
    }
  }
  async function advance(form) {
    if (halted || active || document.hidden || (form && !form.isConnected)) return;
    active = true;
    const notice = root()?.querySelector('[data-advance-notice]');
    if (notice) notice.hidden = false;
    try {
      const response = await progressRequest(form);
      const documentResult = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = documentResult.getElementById('research-progress');
      if (!next) throw new Error('Unexpected response');
      root()?.replaceWith(document.importNode(next, true));
      if (window.htmx && root()) window.htmx.process(root());
      document.dispatchEvent(new Event('research:updated'));
      if (!response.ok) halted ||= form ? 'advance-error' : 'poll-error';
    } catch (_) {
      halted ||= form ? 'advance-error' : 'poll-error';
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
  document.addEventListener('htmx:afterSwap', event => {
    const request = event.detail?.requestConfig;
    const response = event.detail?.xhr;
    if (halted === 'poll-error' && request?.verb === 'get' &&
        request.elt?.hasAttribute('data-research-refresh') &&
        response?.status >= 200 && response.status < 300 &&
        event.detail.target?.id === 'research-progress' && root()) halted = null;
    schedule();
  });
  document.addEventListener('submit', event => {
    if (root()?.contains(event.target)) { halted = 'submit'; clearTimeout(timer); }
  });
  window.addEventListener('pagehide', () => { halted = 'pagehide'; clearTimeout(timer); });

  function versionedProgress() {
    const current = () => document.getElementById('research-progress');
    const statusUrl = current().dataset.statusUrl;
    const dirty = new Set();
    let active = false, halted = null, verified = false, timer, pollMs = 10000, visibilityEpoch = 0;
    let refreshAt = current().dataset.researchWakeAt || null, handledWake = null;
    let forceNextBody = false, pendingManual = false, postBlocked = !!current().dataset.submittedAction;
    let advancing = null;
    // login_required redirects HTML endpoints; fetch follows the 302 and sees
    // a successful login page. Treat that as lost access, not a parse error.
    const denied = response => [401, 403, 404, 410].includes(response.status) ||
      response.redirected || new URL(response.url).pathname.replace(/\/$/, '') === '/login';
    const stopped = () => document.hidden || halted === 'submit' || halted === 'pagehide';
    const value = (form, name) => form.elements.namedItem(name)?.value || '';
    const formKey = form => JSON.stringify(['action', 'experiment_id', 'draft_id', 'snapshot_id', 'research_again', 'subagent_id'].map(name => value(form, name)));
    const announce = () => document.dispatchEvent(new Event('research:updated'));

    function markSubmitted() {
      const section = current();
      if (!section?.dataset.submittedAction) return;
      for (const form of section.querySelectorAll('form')) {
        if (value(form, 'action') === section.dataset.submittedAction &&
            value(form, 'experiment_id') === (section.dataset.submittedExperimentId || '') &&
            value(form, 'subagent_id') === (section.dataset.submittedSubagentId || '')) dirty.add(form);
      }
    }
    function clearProtected() {
      dirty.clear();
      current()?.replaceChildren();
      document.getElementById('research-question-view')?.replaceChildren();
      document.querySelector('[data-workspace-panel]')?.replaceChildren();
      // The graph lives outside the progress section but reads this payload.
      document.getElementById('research-canvas-data')?.remove();
      verified = false;
      announce();
    }
    function accessError() {
      clearProtected();
      halted = 'access-error';
      const message = document.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = '访问权限已变化，请重新打开研究记录。 / Access changed. Reopen this research record.';
      current()?.append(message);
    }
    function connectionError(kind) {
      halted ||= kind;
      if (current()?.querySelector('[data-research-connection-error]')) return;
      const message = document.createElement('p');
      message.className = 'error';
      message.dataset.researchConnectionError = '';
      message.setAttribute('role', 'alert');
      message.textContent = '连接中断；请刷新查看已保存进度，再选择恢复。 / Connection interrupted. Refresh saved progress before resuming.';
      current()?.prepend(message);
    }
    function detailsKey(detail) {
      return detail.dataset.researchDetailKey || detail.id || detail.dataset.researchContentUrl ||
        (detail.querySelector('form') ? formKey(detail.querySelector('form')) : detail.querySelector('summary')?.textContent.trim());
    }
    function readonlyDraft(form) {
      const panel = document.createElement('details');
      panel.dataset.researchClientDraft = '';
      panel.open = true;
      const summary = document.createElement('summary');
      summary.textContent = '未保存的表单草稿（当前状态无法提交） / Unsaved draft (no longer editable)';
      panel.append(summary);
      for (const field of form.elements) {
        if (!field.name || field.name === 'csrfmiddlewaretoken' || field.type === 'submit') continue;
        const label = document.createElement('p');
        label.textContent = field.name;
        const text = document.createElement('pre');
        text.textContent = field.type === 'checkbox' || field.type === 'radio' ? (field.checked ? field.value : '') : field.value;
        panel.append(label, text);
      }
      return panel;
    }
    function replaceBody(next, preserve = true) {
      const previous = current();
      if (!previous) return;
      const accessChanged = next.dataset.accessVersion !== previous.dataset.accessVersion;
      if (accessChanged) { clearProtected(); preserve = false; }
      const open = new Map();
      if (preserve) for (const detail of previous.querySelectorAll('details')) open.set(detailsKey(detail), detail.open);
      const focused = document.activeElement;
      const selection = focused && 'selectionStart' in focused ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
      let restoreFocus = false;
      if (preserve) {
        for (const draft of previous.querySelectorAll('[data-research-client-draft], [data-insight-unsaved-draft], [data-subagent-unsaved-draft]')) next.append(draft);
        for (const form of [...dirty]) {
          if (!previous.contains(form)) { dirty.delete(form); continue; }
          const replacement = [...next.querySelectorAll('form')].find(candidate => formKey(candidate) === formKey(form));
          if (replacement) {
            restoreFocus ||= form.contains(focused);
            replacement.replaceWith(form);
          } else {
            next.append(readonlyDraft(form));
            dirty.delete(form);
          }
        }
        for (const detail of next.querySelectorAll('details')) if (open.has(detailsKey(detail))) detail.open = open.get(detailsKey(detail));
      }
      previous.replaceWith(next);
      if (window.htmx) window.htmx.process(next);
      markSubmitted();
      if (restoreFocus && focused?.isConnected) {
        focused.focus({preventScroll: true});
        if (selection && selection[0] !== null) focused.setSelectionRange(...selection);
      }
      announce();
    }
    function updateStatus(payload) {
      const oldCode = current()?.dataset.statusCode;
      const oldTitle = current()?.querySelector('[data-run-status-title]')?.textContent;
      for (const [name, key] of [['title', 'title'], ['message', 'message'], ['action', 'action_label'], ['diagnostic', 'diagnostic']]) {
        for (const node of current()?.querySelectorAll(`[data-run-status-${name}]`) || []) {
          const text = payload.status?.[key] || '';
          if (node.textContent !== text) node.textContent = text;
          if (name === 'diagnostic') {
            node.hidden = !text;
            const detail = node.closest('details');
            if (detail) detail.hidden = !text;
          }
        }
      }
      const availability = payload.worker?.availability;
      if (['online', 'offline', 'degraded'].includes(availability)) {
        for (const node of current()?.querySelectorAll('[data-worker-health]') || []) {
          const label = node.getAttribute(`data-health-${availability}`);
          if (label && node.textContent !== label) node.textContent = label;
        }
      }
      if (current()) {
        current().dataset.statusCode = payload.status?.code || '';
        current().dataset.statusAttention = String(!!payload.status?.attention);
        if (oldCode !== current().dataset.statusCode || oldTitle !== payload.status?.title) {
          document.dispatchEvent(new Event('research:status'));
        }
      }
    }
    async function fetchBody(form, signal) {
      const epoch = visibilityEpoch;
      const response = await progressRequest(form, signal);
      if (signal?.aborted || (form && halted === 'access-error')) return false;
      if (denied(response)) { accessError(); return false; }
      const documentResult = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = documentResult.getElementById('research-progress');
      if (!next) throw new Error('Unexpected response');
      if (signal?.aborted || (form && (advancing?.accessChanged || halted === 'access-error'))) return false;
      if (next.dataset.accessVersion !== current()?.dataset.accessVersion) {
        if (signal && advancing) advancing.accessChanged = true;
        clearProtected();
      }
      if (stopped() || epoch !== visibilityEpoch) return false;
      replaceBody(document.importNode(next, true));
      if (signal) {
        const notice = current()?.querySelector('[data-advance-notice]');
        if (notice) notice.hidden = false;
      }
      if (!response.ok) { halted ||= form ? 'advance-error' : 'poll-error'; return false; }
      return true;
    }
    async function readStatus(signal) {
      const response = await fetch(statusUrl, {
        credentials: 'same-origin', headers: {'Accept': 'application/json'}, signal
      });
      if (signal?.aborted) return null;
      if (denied(response)) { accessError(); return null; }
      if (!response.ok) throw new Error('Status unavailable');
      const payload = await response.json();
      if (typeof payload.content_version !== 'string' || typeof payload.access_version !== 'string') throw new Error('Unexpected status');
      return signal?.aborted ? null : payload;
    }
    function matchesBody(payload) {
      return payload.content_version === current()?.dataset.contentVersion &&
        payload.access_version === current()?.dataset.accessVersion;
    }
    async function poll(manual = false) {
      if (active) { if (manual) pendingManual = true; return; }
      if (stopped() || (halted && !manual)) return;
      active = true;
      const epoch = visibilityEpoch;
      try {
        const payload = await readStatus();
        if (!payload) return;
        const accessChanged = payload.access_version !== current()?.dataset.accessVersion;
        if (accessChanged) clearProtected();
        if (stopped() || epoch !== visibilityEpoch) return;
        refreshAt = payload.refresh_at || current()?.dataset.researchWakeAt || null;
        const due = refreshAt && Date.parse(refreshAt) <= Date.now() && refreshAt !== handledWake;
        const changed = payload.content_version !== current()?.dataset.contentVersion;
        if (changed || accessChanged || due || manual || forceNextBody) {
          if (!await fetchBody()) return;
          if (due) handledWake = refreshAt;
          forceNextBody = false;
        }
        if (stopped()) return;
        if (matchesBody(payload)) updateStatus(payload);
        const interval = Number(payload.poll_ms);
        pollMs = Number.isFinite(interval) ? Math.max(500, Math.min(interval, 60000)) : 10000;
        verified = true;
        if (manual) {
          if (halted === 'poll-error' || halted === 'access-error') halted = null;
          postBlocked = false;
          current()?.querySelector('[data-research-connection-error]')?.remove();
        }
      } catch (_) { connectionError('poll-error'); }
      finally { active = false; scheduleNew(); }
    }
    // The foreground POST owns the write lock in this tab. While it waits for
    // a model, only read committed progress. Never submit an intermediate form.
    function watchAdvance(job, delay) {
      if (stopped() || halted || advancing !== job) return;
      job.timer = setTimeout(async () => {
        const signal = job.controller.signal;
        if (signal.aborted || stopped() || halted) return;
        try {
          const payload = await readStatus(signal);
          if (!payload || signal.aborted || stopped()) return;
          if (payload.access_version !== current()?.dataset.accessVersion) {
            job.accessChanged = true;
            clearProtected();
          }
          if (!matchesBody(payload)) await fetchBody(null, signal);
          if (!signal.aborted && !stopped() && matchesBody(payload)) updateStatus(payload);
        } catch (_) {
          // A failed observation never retries the write. The normal status
          // check will reconcile the final response after the POST finishes.
        }
        if (!signal.aborted) watchAdvance(job, 1500);
      }, delay);
    }
    function stopWatch() {
      if (!advancing) return;
      clearTimeout(advancing.timer);
      advancing.controller.abort();
    }
    async function advanceNew(form) {
      if (active || halted || stopped() || postBlocked || !form.isConnected) return;
      active = true;
      advancing = {controller: new AbortController(), accessChanged: false};
      watchAdvance(advancing, 1200);
      const notice = current()?.querySelector('[data-advance-notice]');
      if (notice) notice.hidden = false;
      try {
        await fetchBody(form);
      } catch (_) { connectionError('advance-error'); }
      finally {
        stopWatch();
        advancing = null;
        verified = false;
        active = false;
        scheduleNew();
      }
    }
    async function lazyContent(detail) {
      if (active || halted || stopped() || !detail.open || !detail.isConnected || detail.dataset.loaded === 'true') return;
      active = true;
      const version = current().dataset.contentVersion, access = current().dataset.accessVersion;
      const epoch = visibilityEpoch;
      try {
        const response = await fetch(detail.dataset.researchContentUrl, {
          credentials: 'same-origin', headers: {'HX-Request': 'true', 'X-Research-Content-Version': version}
        });
        if (denied(response)) { accessError(); return; }
        const receivedAccess = response.headers.get('X-Research-Access-Version');
        // A version conflict can also announce revocation. Clear immediately,
        // before the follow-up status request can fail or be interrupted.
        if (receivedAccess && receivedAccess !== access) { clearProtected(); verified = false; forceNextBody = true; return; }
        if (response.status === 409) { verified = false; forceNextBody = true; return; }
        if (!response.ok) throw new Error('Content unavailable');
        const receivedVersion = response.headers.get('X-Research-Content-Version');
        if (receivedAccess !== access) { clearProtected(); verified = false; forceNextBody = true; return; }
        if (receivedVersion !== version) { verified = false; forceNextBody = true; return; }
        const documentResult = new DOMParser().parseFromString(await response.text(), 'text/html');
        const content = documentResult.querySelector('[data-research-content]');
        if (!content) throw new Error('Unexpected content');
        if (stopped() || epoch !== visibilityEpoch || !detail.isConnected || version !== current()?.dataset.contentVersion || access !== current()?.dataset.accessVersion) return;
        detail.querySelector('[data-research-content]')?.replaceChildren(...[...content.childNodes].map(node => document.importNode(node, true)));
        detail.dataset.loaded = 'true';
        if (window.htmx) window.htmx.process(detail);
      } catch (_) { connectionError('poll-error'); }
      finally { active = false; scheduleNew(); }
    }
    function scheduleNew() {
      clearTimeout(timer);
      if (active || stopped() || !current()) return;
      if (pendingManual) { pendingManual = false; timer = setTimeout(() => poll(true), 0); return; }
      if (halted) return;
      if (!verified) { timer = setTimeout(() => poll(), 0); return; }
      const detail = [...current().querySelectorAll('details[data-research-content-url]')].find(item => item.open && item.dataset.loaded !== 'true');
      if (detail) { timer = setTimeout(() => lazyContent(detail), 0); return; }
      const form = current().querySelector('[data-advance-form]');
      if (form && !postBlocked) { timer = setTimeout(() => advanceNew(form), 500); return; }
      let delay = pollMs;
      if (refreshAt && refreshAt !== handledWake && Number.isFinite(Date.parse(refreshAt))) delay = Math.min(delay, Math.max(100, Date.parse(refreshAt) - Date.now()));
      timer = setTimeout(() => poll(), delay);
    }
    for (const event of ['input', 'change']) document.addEventListener(event, event => {
      const form = event.target.closest('form');
      if (form && current()?.contains(form) && !form.hasAttribute('data-advance-form')) dirty.add(form);
    });
    document.addEventListener('toggle', event => {
      if (event.target.matches('details[data-research-content-url]')) scheduleNew();
    }, true);
    document.addEventListener('click', event => {
      const refresh = event.target.closest('[data-research-refresh]');
      if (!refresh || !current()?.contains(refresh)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      clearTimeout(timer);
      poll(true);
    }, true);
    document.addEventListener('submit', event => {
      if (current()?.contains(event.target)) { halted = 'submit'; clearTimeout(timer); stopWatch(); }
    });
    document.addEventListener('visibilitychange', () => {
      visibilityEpoch += 1;
      verified = false;
      stopWatch();
      if (advancing && !document.hidden) {
        advancing.controller = new AbortController();
        watchAdvance(advancing, 0);
      }
      scheduleNew();
    });
    window.addEventListener('pagehide', () => { halted = 'pagehide'; clearTimeout(timer); stopWatch(); });
    markSubmitted();
    scheduleNew();
  }
})();
