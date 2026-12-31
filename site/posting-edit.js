/* "Edit brief" in the draft (owner, Dec 31): a pencil next to each part changes that part right there.
 * It writes to the same form and prepares the draft again, so nothing else has to be typed twice. */
(() => {
  "use strict";
  const dialog = document.querySelector("[data-draft-dialog]"), revise = document.querySelector("[data-revise-card]");
  if (!dialog || !revise) return;
  const find = selector => dialog.querySelector(selector);
  const tr = (en, es) => document.documentElement.lang === "es" ? es : en;
  const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const area = (value, rows, max, label) => { const node = make("textarea", { value, rows, maxLength: max }); node.setAttribute("aria-label", label); return node; };
  const pencil = () => { const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); const path = document.createElementNS(svg.namespaceURI, "path"); path.setAttribute("d", "M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20zM14.5 6l3 3"); svg.append(path); return svg; };
  const now = () => window.AgentizableForm.values();
  // name: where its pencil goes, what it is called, and its editor. An editor returns its nodes and what to save.
  const parts = {
    goal: { at: () => find("[data-card-title]"), name: () => tr("What’s your goal?", "¿Cuál es tu objetivo?"), editor(name) { const box = area(now().objective, 3, 1000, name); return { nodes: [box], values: () => ({ objective: box.value }) }; } },
    context: { at: () => find("[data-card-goal]"), name: () => tr("Additional context and files", "Contexto adicional y archivos"), editor(name) { const box = area(now().description, 5, 4000, name); return { nodes: [box], values: () => ({ description: box.value }) }; } },
    budget: { at: () => find("[data-card-reward]"), after: () => find(".bounty-card-stats"), name: () => tr("Total budget", "Presupuesto total"), editor(name) {
      const amount = make("input", { type: "number", min: "0", step: "any", value: now().budget, inputMode: "decimal" }), unit = document.querySelector("[data-budget-unit]").cloneNode(true);
      amount.setAttribute("aria-label", name); unit.removeAttribute("id"); unit.removeAttribute("data-budget-unit"); unit.value = now().currency;
      return { nodes: [make("div", { className: "draft-editor-row" }, unit, amount)], values: () => ({ budget: amount.value, currency: unit.value }),
        // USDC needs a linked wallet here too.
        before: async () => unit.value !== "usdc" || !window.AgentizableWallet || await window.AgentizableWallet.require() ? "" : "Link a wallet to continue with USDC." };
    } },
    days: { at: () => find("[data-card-deadline]"), after: () => find(".bounty-card-stats"), name: () => tr("Days to deliver", "Días para entregar"), editor(name) { const box = make("input", { type: "number", min: "1", max: "30", step: "1", value: now().days, inputMode: "numeric" }); box.setAttribute("aria-label", name); return { nodes: [box], values: () => ({ days: box.value }) }; } },
    criteria: { at: () => find(".done-when h3"), name: () => tr("Success criteria, one per line", "Criterios de éxito, uno por línea"), editor(name) { const box = area(now().criteria, 6, 20000, name); return { nodes: [box], values: () => ({ criteria: box.value }) }; } },
    review: { at: () => find("#verifier-terms-title"), name: () => tr("Who will check the work?", "¿Quién revisará el trabajo?"), editor(name) {
      const state = now(), tests = window.AgentizableTestFile, select = make("select"), criteria = area(state.criteria, 5, 20000, tr("Success criteria, one per line", "Criterios de éxito, uno por línea"));
      select.setAttribute("aria-label", name);
      for (const [value, label] of [["human_review", tr("Human review", "Revisión humana")], ["code_tests", tr("Code tests", "Pruebas de código")]]) select.append(new Option(label, value));
      select.value = state.evaluation;
      const file = make("input", { type: "file", accept: ".js,.mjs,.cjs,.py,.json", hidden: true }), browse = make("button", { type: "button", className: "button secondary", textContent: tr("Browse", "Examinar") }), chosen = make("span", { textContent: tests?.name() || tr("Upload your test", "Sube tu prueba") });
      browse.addEventListener("click", () => file.click());
      file.addEventListener("change", async () => { await tests.take(file.files[0]); chosen.textContent = tests.name(); });
      const upload = make("div", { className: "draft-editor-row" }, chosen, browse, file), show = () => { upload.hidden = select.value !== "code_tests"; criteria.hidden = !upload.hidden; };
      select.addEventListener("change", show); show();
      // A new test goes through the same check as in the form before it joins the draft.
      return { nodes: [select, criteria, upload], values: () => select.value === "code_tests" ? { evaluation: "code_tests" } : { evaluation: "human_review", criteria: criteria.value }, before: () => select.value !== "code_tests" ? Promise.resolve("") : new Promise(done => { const check = document.querySelector("[data-test-check]"); let passed = false; tests.review(() => { passed = true; }); if (!check.open) { done("Add your test file."); return; } check.addEventListener("close", () => setTimeout(() => done(passed ? "" : "Add your test file.")), { once: true }); }) };
    } },
  };
  let editor = null, busy = false;
  function close() { editor?.remove(); editor = null; }
  function open(key, button) {
    if (busy) return;
    const again = editor?.dataset.part === key; close(); if (again) return;
    const part = parts[key], name = part.name(), { nodes, values, before } = part.editor(name);
    const save = make("button", { type: "button", className: "button primary", textContent: tr("Save", "Guardar") }), cancel = make("button", { type: "button", className: "button secondary", textContent: tr("Cancel", "Cancelar") }), error = make("p", { className: "draft-editor-error" });
    error.setAttribute("role", "alert");
    editor = make("div", { className: "draft-editor" }, make("strong", { textContent: name }), ...nodes, error, make("div", { className: "draft-editor-actions" }, cancel, save));
    editor.dataset.part = key; editor.toggleAttribute("data-i18n-skip", true);
    cancel.addEventListener("click", () => { close(); button.focus(); });
    save.addEventListener("click", async () => {
      if (busy) return; busy = true; save.disabled = cancel.disabled = true; error.textContent = "";
      const undo = now(), place = dialog.scrollTop;
      try {
        const missing = await before?.();
        if (missing) throw new Error(missing);
        const change = values();
        await window.AgentizableForm.fill(change);
        try { await window.AgentizableForm.review(); }
        catch (problem) {
          // What was there before stays valid, so the draft can still be paid as it was.
          await window.AgentizableForm.fill({ objective: undo.objective, description: undo.description, criteria: undo.criteria, evaluation: undo.evaluation, benchmark: undo.benchmark, days: undo.days, budget: undo.budget, currency: undo.currency });
          await window.AgentizableForm.review().catch(() => { /* The first problem is the one to show. */ });
          throw problem;
        }
        close(); dialog.scrollTop = place; button.focus({ preventScroll: true });
      } catch (problem) { error.textContent = (tr("", "es") && window.AgentBountiesI18n?.translate(problem.message)) || problem.message; }
      finally { busy = false; save.disabled = cancel.disabled = false; }
    });
    const place = part.after?.() || part.at().closest(".draft-title-row") || part.at();
    place.after(editor); editor.querySelector("textarea:not([hidden]), input:not([type=file]):not([hidden]), select")?.focus({ preventScroll: true });
    // The buttons stay at the top of the dialog, so the editor starts right below them.
    dialog.scrollTop += editor.getBoundingClientRect().top - (find(".bounty-card-actions")?.getBoundingClientRect().bottom || 0) - 16;
  }
  for (const [key, part] of Object.entries(parts)) {
    const button = make("button", { type: "button", className: "draft-pencil" }, pencil());
    button.dataset.editPart = key; button.toggleAttribute("data-i18n-skip", true);
    button.addEventListener("click", () => open(key, button));
    const row = make("div", { className: "draft-title-row" }), at = part.at();
    at.before(row); row.append(at, button);
  }
  function editing(on) {
    dialog.toggleAttribute("data-editing", on);
    revise.textContent = on ? "Done editing" : "Edit brief"; revise.setAttribute("aria-pressed", String(on));
    for (const button of dialog.querySelectorAll("[data-edit-part]")) { const text = `${tr("Edit", "Editar")}: ${parts[button.dataset.editPart].name()}`; button.setAttribute("aria-label", text); button.title = text; }
    if (!on) close();
  }
  // A linked project keeps its own reviewed policy, so its Edit brief still goes back to the form.
  document.addEventListener("click", event => {
    if (!event.target.closest?.("[data-revise-card]") || !window.AgentizableForm?.values().manual || !window.AgentizableForm.values().objective) return;
    event.stopPropagation(); event.preventDefault();
    if (!busy) editing(!dialog.hasAttribute("data-editing"));
  }, true);
  dialog.addEventListener("close", () => editing(false));
  editing(false);
})();
