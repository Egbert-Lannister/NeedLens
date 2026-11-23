(() => {
  "use strict";

  const forms = new WeakMap();

  function initialize(form) {
    if (forms.has(form)) {
      forms.get(form)();
      return;
    }
    const strategy = form.elements.namedItem("orchestration_mode");
    const limits = form.querySelector("[data-agent-limits]");
    if (!strategy || !limits) return;

    const inputs = [...limits.querySelectorAll('input[type="number"]')];
    const fields = [...inputs, ...limits.querySelectorAll('select[name="agent_parallelism"], select[name="agent_runtime"]')];
    // Keep workflow drafts in the POST for server-rendered error responses.
    // Hidden inputs never participate in constraint validation.
    const drafts = fields.map((input) => {
      let draft = form.querySelector(`[data-agent-limit-draft="${input.name}"]`);
      if (!draft) {
        draft = document.createElement("input");
        draft.type = "hidden";
        draft.name = input.name;
        draft.dataset.agentLimitDraft = input.name;
        draft.disabled = true;
        form.append(draft);
      }
      return draft;
    });

    function synchronize() {
      const agent = strategy.value === "agent";
      limits.hidden = !agent;
      limits.disabled = !agent;
      const research = form.elements.namedItem('agent_research');
      if (research) research.disabled = !agent || form.elements.namedItem('agent_runtime')?.value !== 'tools';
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
      });
    }

    forms.set(form, synchronize);
    strategy.addEventListener("change", synchronize);
    fields.forEach((input) => {
      input.addEventListener("input", synchronize);
      input.addEventListener("change", synchronize);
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
