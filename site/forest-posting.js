/* Presentation adapter. Existing composer/session handlers own all decisions. */
(() => {
  const form = document.querySelector("#bounty-composer-form");
  const goal = document.querySelector("#bounty-composer-input");
  if (!form || !goal) return;
  const preview = document.querySelector("#bounty-preview");
  const dialog = document.querySelector("[data-draft-dialog]");
  const options = document.querySelector("[data-ai-options]");
  const approve = document.querySelector("[data-approve-card]");
  const funding = document.querySelector("[data-open-funding]");
  const storageKey = "agent-bounties.home-task";
  const scroll = element => element?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  function stage(value) {
    document.querySelectorAll("[data-stage-target]").forEach(button => {
      if (button.dataset.stageTarget === value) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
  }
  function sync() {
    const ready = preview && !preview.hidden;
    document.querySelector('[data-stage-target="review"]').disabled = !ready;
    const fundStep = document.querySelector('[data-stage-target="fund"]');
    fundStep.disabled = !ready || approve.disabled;
    stage(ready ? (fundStep.disabled ? "review" : "fund") : "details");
  }
  function useTask(value) {
    // Starting a journey emits a synchronous restore. Finish that before setting
    // the incoming text, so the normal input handler saves the intended value.
    const client = window.AgentBountiesWorkflow.createClient(window);
    if (!client.load()) client.start({ role: "post" });
    goal.value = String(value).slice(0, goal.maxLength);
    goal.dispatchEvent(new Event("input", { bubbles: true }));
    try { sessionStorage.removeItem(storageKey); } catch (_) { /* Presentation only. */ }
    scroll(form); goal.focus({ preventScroll: true });
  }
  let incoming = "";
  try { incoming = sessionStorage.getItem(storageKey) || ""; } catch (_) { /* Query fallback works without storage. */ }
  const url = new URL(location.href);
  if (!incoming) incoming = url.searchParams.get("task") || "";
  if (url.searchParams.has("task")) { url.searchParams.delete("task"); history.replaceState(null, "", url); }
  function offerTask(task) {
    const current = window.AgentBountiesWorkflow.createClient(window).load();
    const saved = current?.brief?.goal || current?.draft?.goal || current?.goal || "";
    if (!task.trim()) return;
    if (!saved || saved === task.trim()) { useTask(task); return; }
    document.querySelector("[data-incoming-task]")?.remove();
    const notice = document.createElement("section"); notice.className = "ab-review-placeholder"; notice.dataset.incomingTask = "true";
    const label = document.createElement("p"); label.textContent = "You have a saved project brief. Keep it, or replace its task description with this new idea. Replacing it requires a fresh proposal and approval.";
    const text = document.createElement("p"); text.textContent = task.slice(0, 4000);
    const use = document.createElement("button"); use.type = "button"; use.className = "ab-button ab-button--primary"; use.textContent = "Use this new idea";
    const keep = document.createElement("button"); keep.type = "button"; keep.className = "ab-button"; keep.textContent = "Keep saved brief";
    use.addEventListener("click", () => { useTask(task); notice.remove(); });
    keep.addEventListener("click", () => { try { sessionStorage.removeItem(storageKey); } catch (_) {} notice.remove(); scroll(form); });
    notice.append(label, text, use, keep); form.before(notice);
  }
  offerTask(incoming);
  document.querySelectorAll("[data-post-example]").forEach(button => button.addEventListener("click", () => offerTask(button.dataset.postExample)));
  document.querySelector("[data-open-connected-ai]")?.addEventListener("click", () => {
    const journey = window.AgentBountiesWorkflow.createClient(window).load();
    window.AgentBountyAI.show(goal.value.trim(), { draft: journey?.draft, brief: journey?.brief });
    options.open = true; scroll(options);
  });
  document.querySelector("[data-form-jump]")?.addEventListener("click", () => { const mode = document.querySelector("[data-brief-mode]"); mode.value = "manual"; mode.dispatchEvent(new Event("change", { bubbles: true })); scroll(form); goal.focus({ preventScroll: true }); });
  document.querySelectorAll("[data-stage-target]").forEach(button => button.addEventListener("click", () => {
    const target = button.dataset.stageTarget;
    if (target === "details") { scroll(form); (goal.required ? goal : document.querySelector("[data-brief-objective]") || goal).focus({ preventScroll: true }); }
    if (target === "review") openDraft();
    if (target === "fund" && !button.disabled) {
      openDraft();
      const action = funding.hidden ? approve : funding;
      scroll(action);
      action.focus({ preventScroll: true });
    }
    stage(target);
  }));
  // The draft card opens in a dialog as soon as it is ready; Edit brief and the close button go back to the form.
  function openDraft() {
    if (preview.hidden || !dialog || dialog.open) return;
    dialog.showModal(); dialog.scrollTop = 0;
  }
  const draftStatus = document.querySelector("[data-draft-status]"), formStatus = document.querySelector("[data-composer-status]");
  // Reasons why the draft can't be approved are written under the form; repeat them where the button is.
  function explain() {
    if (!draftStatus || !formStatus) return;
    const needed = approve.dataset.nextAction === "blocked" || formStatus.dataset.tone === "error";
    draftStatus.textContent = needed ? formStatus.textContent : ""; draftStatus.hidden = !draftStatus.textContent;
  }
  if (dialog) {
    document.querySelector("[data-draft-close]").addEventListener("click", () => dialog.close());
    document.addEventListener("click", event => { if (event.target.closest?.("[data-revise-card]") && dialog.open && !event.defaultPrevented) dialog.close(); }, true);
    if (formStatus) new MutationObserver(explain).observe(formStatus, { childList: true, characterData: true, subtree: true, attributes: true });
    new MutationObserver(explain).observe(approve, { attributes: true, attributeFilter: ["data-next-action"] });
    explain();
  }
  window.AgentizableDraft = Object.freeze({ open: openDraft });
  new MutationObserver(() => { sync(); if (preview.hidden) dialog?.close(); else openDraft(); }).observe(preview, { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(sync).observe(approve, { attributes: true, attributeFilter: ["data-approved"] });
  new MutationObserver(sync).observe(funding, { attributes: true, attributeFilter: ["disabled"] });
  window.addEventListener("agent-bounties:journey", sync);
  sync();
  if (!preview.hidden) openDraft();
})();
