(() => {
  "use strict";

  const forms = new WeakMap();

  function sourceSelection(form) {
    const only = form.querySelector('[name="project_materials_only"]');
    const group = form.querySelector("[data-source-group]");
    const sources = [...group.querySelectorAll('[name="source_ids"]')];
    const count = form.querySelector("[data-source-count] strong");
    const warning = form.querySelector("[data-source-required]");
    const grid = group.querySelector(".setup-source-grid");
    const buttons = group.querySelectorAll("[data-source-select]");
    const reuse = form.querySelector("[data-reuse-research]");

    function refresh() {
      group.disabled = only.checked;
      grid.hidden = only.checked;
      if (only.checked) sources.forEach((source) => { source.checked = false; });
      const selected = sources.filter((source) => source.checked).length;
      count.textContent = String(selected);
      warning.hidden = only.checked || selected > 0;
    }

    buttons.forEach((button) => {
      button.hidden = false;
      button.addEventListener("click", () => {
        const selection = button.dataset.sourceSelect;
        sources.forEach((source) => {
          if (selection === "recommended") {
            if (source.hasAttribute("data-recommended")) source.checked = true;
          } else source.checked = selection === "all";
        });
        refresh();
      });
    });
    if (reuse) {
      reuse.hidden = false;
      reuse.addEventListener("click", () => {
        form.querySelector('[name="objective"]').value = reuse.dataset.previousObjective;
        only.checked = reuse.dataset.previousOnly === "true";
        sources.forEach((source) => { source.checked = source.hasAttribute("data-previous-source"); });
        refresh();
        form.querySelector("[data-reuse-confirmation]").hidden = false;
      });
    }
    group.addEventListener("change", refresh);
    only.addEventListener("change", refresh);
    return refresh;
  }

  function initialize(form) {
    if (forms.has(form)) {
      forms.get(form)();
      return;
    }
    const strategy = form.elements.namedItem("orchestration_mode");
    const limits = form.querySelector("[data-agent-limits]");
    if (!strategy || !limits) return;

    const refreshSources = sourceSelection(form);
    // namedItem("agent_runtime") also matches the hidden workflow draft.
    const runtime = limits.querySelector('select[name="agent_runtime"]');
    const research = limits.querySelector('input[name="agent_research"]');
    const delivery = limits.querySelector('select[name="agent_delivery_policy"]');
    const readingHelp = limits.querySelector("#reading-help");
    const inputs = [...limits.querySelectorAll('input[type="number"]')];
    const fields = [...inputs, ...limits.querySelectorAll('select[name="agent_parallelism"], select[name="agent_runtime"]')];
    // Keep workflow drafts in the POST for server-rendered error responses.
    // Hidden inputs never participate in constraint validation.
    const drafts = fields.map((input) => {
      let draft = form.querySelector(`[data-agent-limit-draft="${input.name}"]`);
      if (!draft) {
        draft = document.createElement("input");
        draft.type = "hidden";
        draft.dataset.agentLimitDraft = input.name;
        draft.disabled = true;
        form.append(draft);
      }
      return draft;
    });

    function synchronizeStrategy() {
      const agent = strategy.value === "agent";
      limits.hidden = !agent;
      limits.disabled = !agent;
      research.disabled = !agent || runtime.value !== "tools";
      delivery.disabled = research.disabled || !research.checked;
      if (readingHelp) readingHelp.hidden = delivery.disabled || !delivery.value;
      inputs.forEach((input) => {
        input.required = agent;
        input.setCustomValidity("");
        // HTML number inputs also accept decimals/exponents that int() rejects.
        if (agent && (!/^[0-9]+$/.test(input.value) ||
            input.valueAsNumber < 1 || input.valueAsNumber > 10000)) {
          input.setCustomValidity(limits.dataset.limitError);
        }
      });
      fields.forEach((input, index) => {
        drafts[index].value = input.value;
        drafts[index].disabled = agent;
        if (agent) drafts[index].removeAttribute("name");
        else drafts[index].name = input.name;
      });
    }

    function synchronize() {
      synchronizeStrategy();
      refreshSources();
    }

    forms.set(form, synchronize);
    strategy.addEventListener("change", synchronizeStrategy);
    research.addEventListener("change", synchronizeStrategy);
    delivery.addEventListener("change", synchronizeStrategy);
    fields.forEach((input) => {
      input.addEventListener("input", synchronizeStrategy);
      input.addEventListener("change", synchronizeStrategy);
    });
    form.addEventListener("reset", () => setTimeout(synchronize, 0));
    synchronize();
    // Enable native validation only once inactive limits have been disabled.
    form.noValidate = false;
  }

  function initializeForms() {
    document.querySelectorAll("form[data-research-create]").forEach(initialize);
  }

  initializeForms();
  document.addEventListener("htmx:load", initializeForms);
  window.addEventListener("pageshow", initializeForms);
})();
