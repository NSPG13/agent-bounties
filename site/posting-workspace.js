(() => {
  "use strict";
  const flow = window.AgentBountiesWorkflow;
  const client = flow.createClient(window);
  const form = document.querySelector("#bounty-composer-form");
  const goal = document.querySelector("#bounty-composer-input");
  const budget = document.querySelector("[data-brief-budget]");
  const deadline = document.querySelector("[data-brief-deadline]");
  const days = document.querySelector("[data-delivery-days]");
  const money = window.AgentizableBudget;
  const status = document.querySelector("[data-brief-status]");
  const timezone = document.querySelector("[data-brief-timezone]");
  const helper = window.AgentBountiesPostingBrief;
  const mode = document.querySelector("[data-brief-mode]");
  const manualOnly = document.querySelectorAll("[data-manual-only]");
  const aiOnly = document.querySelectorAll("[data-ai-only]");
  const goalLabel = document.querySelector("[data-composer-label]");
  const zoneNote = document.querySelector("[data-brief-zone-note]");
  const criteria = document.querySelector("[data-brief-criteria]");
  const objective = document.querySelector("[data-brief-objective]");
  const reviewShare = document.querySelector("[data-brief-review-share]");
  const benchmark = document.querySelector("[data-brief-benchmark]");
  const evidenceSchema = document.querySelector("[data-brief-evidence-schema]");
  // Evaluation mode (owner decision, Nov 30): Code tests (default) or Human review.
  const evaluationChoices = [...document.querySelectorAll("[data-brief-evaluation]")];
  const codeTests = document.querySelector("[data-code-tests]");
  const evaluationMode = () => evaluationChoices.find((choice) => choice.checked)?.value || "code_tests";
  function setEvaluation(value) { for (const choice of evaluationChoices) choice.checked = choice.value === value; }
  function showEvaluation() {
    const tests = evaluationMode() === "code_tests";
    if (codeTests) codeTests.hidden = !tests;
    if (benchmark) benchmark.required = tests && mode.value === "manual";
    // The tests decide on their own, so they need no written criteria (owner, Dec 31).
    if (criteria) criteria.required = !tests && mode.value === "manual";
  }
  function showReviewShare() {
    // Kept for the tools that read the form; people see the split when they review the draft (owner, Dec 29).
    if (!reviewShare) return;
    if (money && money.currency !== 'usdc' && evaluationMode() === 'human_review') { reviewShare.textContent = 'Stripe shows your solver reward, review deposit, and posting costs before you pay.'; return; }
    if (money && money.currency !== "usdc" && evaluationMode()==="code_tests") {reviewShare.textContent="Stripe shows the test verification and posting fees before you pay. Code tests have no human-review deposit.";return;}
    const reward = helper.reviewReward(budget.value);
    // With code tests the 10% pays the verifiers that run them; with human review it is the creator's.
    const who = evaluationMode() === "code_tests" ? "pays the verifiers who run the tests" : "is your review reward";
    reviewShare.textContent = reward ? `${helper.REVIEW_SHARE_PERCENT}% of the total (${reward} USDC) ${who}, set automatically.` : `${helper.REVIEW_SHARE_PERCENT}% of the total ${who}, set automatically.`;
  }
  const params = new URLSearchParams(window.location.search);
  const protectedHandoff = params.has("parentBounty") || ["ai-app", "chatgpt-app"].includes(params.get("from"));
  const pad = n => String(n).padStart(2, "0");
  const localInput = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  // The deadline is always read in the device's own time zone. If the browser cannot name a usable
  // zone, use the device's current UTC offset instead of an error that nobody could correct.
  const detectedTimezone = (() => {
    const named = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try { helper.wallTime(Date.now(), named); return named; } catch (_) { /* Use the offset below. */ }
    const minutes = -new Date().getTimezoneOffset();
    return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
  })();
  function limitDeadline() {
    const now = new Date(), manual = mode.value === "manual";
    deadline.min = localInput(now);
    // The form's own drafts run up to 30 days. A draft prepared with an AI follows its own review limits.
    deadline.max = manual ? localInput(new Date(now.getTime() + 30 * 86400000)) : "";
    if (zoneNote) zoneNote.textContent = deadline.disabled ? "" : `In your time zone (${detectedTimezone}).${manual ? " Pick a date and time within the next 30 days." : ""}`;
  }
  // An empty description is filled in from the title and criteria when the proposal is prepared.
  // That generated text stays out of the field, so a later edit cannot leave an outdated copy in the terms.
  const generatedGoals = journey => [helper.fallbackGoal(journey?.draft?.title, journey?.draft?.acceptance_criteria), helper.fallbackGoal(journey?.brief?.title, journey?.brief?.criteria)].filter(Boolean);
  const ownGoal = (value, journey) => { const text = String(value || "").trim(); return mode.value === "manual" && generatedGoals(journey).includes(text) ? "" : text; };
  function setMode() {
    const manual = mode.value === "manual";
    limitDeadline();
    // Manual posting asks only for its own fields; the AI handoff shows only in AI mode.
    for (const block of manualOnly) {
      block.hidden = !manual;
      for (const field of block.querySelectorAll("input, textarea, select")) field.disabled = !manual;
    }
    for (const block of aiOnly) block.hidden = manual;
    goal.required = !manual;
    if (goalLabel) goalLabel.textContent = manual ? "Additional context and files" : "What do you want delivered?";
    goal.placeholder = manual ? "Optional: links, background, preferences." : "Describe the result you need.";
    form.querySelector("[data-composer-submit]").textContent = manual ? "Review draft" : "Continue with my AI →";
    showEvaluation();
  }
  const saved = client.load();
  const requestedMode = ["manual", "ai"].includes(params.get("mode")) ? params.get("mode") : null;
  mode.value = protectedHandoff ? "ai" : requestedMode || saved?.brief?.preparation_mode || (saved?.draft ? "ai" : "manual");
  mode.disabled = protectedHandoff;
  setMode();
  const deadlineSummary = document.querySelector("[data-brief-deadline-summary]");
  const budgetSummary = document.querySelector("[data-brief-budget-summary]");
  const warningList = document.querySelector("[data-brief-warnings]");
  timezone.value = detectedTimezone;
  // Open the calendar and clock as soon as the field is touched, not only from the small icon.
  const openPicker = () => { limitDeadline(); try { deadline.showPicker?.(); } catch (_) { /* Some browsers allow it only on a direct click. */ } };
  deadline.addEventListener("click", openPicker);
  deadline.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openPicker(); } });
  const friendly = iso => new Intl.DateTimeFormat(globalThis.AgentBountiesI18n?.locale?.(), { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  let restoring = false;
  // Uploaded images as the box holds them (alt text as typed); the composer validates them on review.
  const images = () => window.AgentBountiesImages?.current?.() || [];
  const actions = document.querySelector(".bounty-card-actions");
  if (actions) {
    const measureActions = () => document.documentElement.style.setProperty("--posting-actions-height", `${Math.ceil(actions.getBoundingClientRect().height)}px`);
    if (typeof ResizeObserver === "function") new ResizeObserver(measureActions).observe(actions);
    window.addEventListener("resize", measureActions);
    measureActions();
  }
  function render() {
    const result = deadline.disabled ? {iso:null,error: days.value && !(Number.isInteger(days.valueAsNumber) && days.valueAsNumber>=1 && days.valueAsNumber<=30) ? "Choose 1–30 whole days." : ""} : helper.resolveDeadline(deadline.value, timezone.value.trim());
    const journey = client.load();
    const savedDeadline = journey?.brief?.deadline_at || journey?.draft?.delivery_deadline;
    // datetime-local shows minutes. Preserve an already committed second or
    // millisecond when this is only an edit to another field.
    if (result.iso && Number.isFinite(Date.parse(savedDeadline)) && helper.wallTime(Date.parse(savedDeadline), timezone.value.trim()) === deadline.value) result.iso = savedDeadline;
    deadline.setCustomValidity(result.error || "");
    if (deadlineSummary) deadlineSummary.textContent = result.error || (result.iso ? `${friendly(result.iso)} · ${helper.countdown(result.iso)}` : "");
    const draft = journey?.draft_stale ? null : journey?.draft;
    if (budgetSummary) {
      const staged = journey?.draft;
      budgetSummary.textContent = staged
        ? `Proposal split: ${staged.solver_reward_usdc} USDC for the worker + ${staged.verifier_reward_usdc} USDC ${staged.review_mode === "creator" ? "creator-review reserve" : "verifier reward"}.${journey.draft_stale ? " Your brief changed; prepare an updated proposal before approving." : " These are the amounts on the review card."}`
        : "Enter the combined worker and review budget. The exact split will appear on the review card.";
    }
    if (warningList) {
      warningList.replaceChildren();
      const changes = window.AgentBountiesPostingSession?.create(window).approvalChanges() || [];
      if (changes.length) { const item = document.createElement("li"); item.textContent = `Changed since approval: ${changes.join("; ")}. Review the updated card and approve these changes.`; warningList.append(item); }
      for (const warning of helper.warnings({ goal: goal.value, budget: budget.value, deadline: result.iso, draft })) {
        const item = document.createElement("li"); item.textContent = warning; warningList.append(item);
      }
      warningList.hidden = !warningList.childElementCount;
    }
    return result;
  }
  function restore(journey) {
    if (!journey || journey.role !== "post") { render(); return; }
    restoring = true;
    const brief = journey.brief || {};
    // A journey without a brief (just started) does not clear images the person is adding.
    if (journey.brief || journey.draft) window.AgentBountiesImages?.set?.(Object.prototype.hasOwnProperty.call(brief, "images") ? brief.images : journey.draft?.images || []);
    const savedDeadline = Object.hasOwn(brief,"deadline_at") ? brief.deadline_at : journey.draft?.delivery_deadline || "";
    if (brief.preparation_mode && !protectedHandoff) mode.value = brief.preparation_mode;
    // The form keeps the description separately from the composed goal agents read.
    const ownDescription = brief.preparation_mode === "manual" && Object.prototype.hasOwnProperty.call(brief, "description");
    if (document.activeElement !== goal) goal.value = ownDescription ? brief.description : ownGoal(brief.goal || journey.draft?.goal || journey.goal || "", journey);
    // One field holds the title and the objective: an older brief or a draft with only a title fills it.
    if (document.activeElement !== objective) objective.value = brief.objective ?? brief.title ?? journey.draft?.title ?? "";
    const legacy = !!savedDeadline && !(Object.hasOwn(brief,"delivery_window_days") ? brief.delivery_window_days : journey.draft?.delivery_window_days);
    if(days){
    deadline.hidden = deadline.disabled = !legacy; days.hidden = days.disabled = legacy;
    document.querySelector('[data-days-label]').htmlFor=legacy?'brief-deadline':'brief-days';document.querySelector('[data-days-label]').textContent=legacy?'Agreed delivery deadline':'Days to deliver';
    document.querySelector('#brief-days-note').hidden=legacy;
    if (document.activeElement !== days && (brief.delivery_window_days ?? journey.draft?.delivery_window_days)!=null) days.value = brief.delivery_window_days ?? journey.draft.delivery_window_days;
    }
    money?.restore(brief.budget_currency || journey.draft?.budget_currency || (legacy?'usdc':money.currency),brief.budget_local ?? (brief.budget_usdc || null));
    if (!money && document.activeElement !== budget) budget.value = brief.budget_usdc || (journey.draft ? String(Number(journey.draft.solver_reward_usdc) + Number(journey.draft.verifier_reward_usdc)) : "");
    timezone.value = detectedTimezone;
    if (document.activeElement !== deadline) {
      try {
        const local = helper.resolveDeadline(brief.deadline_local || "", timezone.value);
        // A restaged draft may update only deadline_at. Do not let an older
        // display field overwrite that newly agreed instant on the next edit.
        const localMatches = !savedDeadline || Date.parse(local.iso) === Date.parse(savedDeadline);
        deadline.value = brief.deadline_local && localMatches ? brief.deadline_local : (savedDeadline ? helper.wallTime(Date.parse(savedDeadline), timezone.value) : "");
      }
      catch (_) { deadline.value = brief.deadline_local || ""; }
    }
    if (document.activeElement !== criteria) criteria.value = brief.criteria ?? journey.draft?.acceptance_criteria?.join("\n") ?? "";
    if (benchmark) benchmark.value = brief.benchmark ?? "";
    if (evidenceSchema) evidenceSchema.value = brief.evidence_schema ?? "";
    // A brief saved before the choice existed keeps what it had: tests if it carries them, else review.
    // A journey without a brief (just started) keeps the choice on screen: Code tests, or what the person just picked.
    if (journey.brief) setEvaluation(brief.evaluation_mode ?? (brief.benchmark ? "code_tests" : "human_review"));
    showEvaluation();
    showReviewShare();
    setMode();
    status.textContent = journey.draft ? "Draft saved on this device. Review the proposal below." : "Brief saved on this device. Complete the details to prepare your proposal.";
    restoring = false;
    render();
  }
  function save() {
    if (restoring) return;
    // Read the images first: starting a new journey restores the form from it.
    const chosenImages = images();
    const current = client.load() || client.start({ role: "post" });
    const result = render();
    showReviewShare();
    const manual = mode.value === "manual";
    // The title is taken from the objective (owner rule, Nov 30); AI drafts keep the title they came with.
    const keptTitle = current.brief?.title ?? current.draft?.title ?? "";
    const brief = { preparation_mode: mode.value, title: manual ? helper.titleFromObjective(objective.value) : keptTitle, criteria: criteria.value, review_reward_usdc: helper.reviewReward(budget.value), review_consent: manual,
      ...(manual ? { objective: objective.value, description: goal.value, evaluation_mode: evaluationMode() } : {}),
      ...(deadline.disabled ? {delivery_window_days: days.value === "" ? null : Number(days.value)} : {}),
      ...(money ? {budget_currency:money.currency,budget_local:money.local} : {}),
      goal: manual ? helper.composeGoal(objective.value, goal.value) : ownGoal(goal.value, current), budget_usdc: budget.value, deadline_at: result.iso, deadline_local: deadline.value, timezone: timezone.value.trim(),
      ...(benchmark?.value.trim() ? { benchmark: benchmark.value } : {}), ...(evidenceSchema?.value.trim() ? { evidence_schema: evidenceSchema.value } : {}),
      // Once a brief has had images, an emptied list is saved as [] so the draft's old images don't return.
      ...(chosenImages.length || Array.isArray(current.brief?.images) ? { images: chosenImages } : {}) };
    // Compare decisions, not display formatting, so restoring an old brief
    // does not invalidate approval simply because display fields were added.
    const before = current.brief || {};
    const manualChanged = mode.value === "manual" && (brief.title !== (before.title ?? current.draft?.title ?? "")
      || brief.criteria !== (before.criteria ?? current.draft?.acceptance_criteria?.join("\n") ?? "")
      || brief.objective !== (before.objective ?? before.title ?? current.draft?.title ?? "")
      || brief.review_consent !== (before.review_consent === true)
      || (brief.benchmark || "") !== (before.benchmark || "") || (brief.evidence_schema || "") !== (before.evidence_schema || "")
      || brief.evaluation_mode !== (before.evaluation_mode ?? (before.benchmark ? "code_tests" : "human_review")))
      || JSON.stringify(brief.images || []) !== JSON.stringify(before.images || []);
    const beforeGoal = before.preparation_mode === "manual" && Object.prototype.hasOwnProperty.call(before, "description") ? before.goal : ownGoal(before.goal || current.draft?.goal || current.goal || "", current);
    const changed = (brief.budget_currency || "") !== (before.budget_currency || "") || (brief.budget_local || "") !== (before.budget_local || "") || brief.delivery_window_days !== before.delivery_window_days || manualChanged || brief.goal !== beforeGoal
      || Number(brief.budget_usdc) !== Number(before.budget_usdc || (current.draft ? Number(current.draft.solver_reward_usdc) + Number(current.draft.verifier_reward_usdc) : ""))
      || (Date.parse(brief.deadline_at) || null) !== (Date.parse(before.deadline_at || current.draft?.delivery_deadline) || null);
    if (changed && current.draft) window.AgentBountiesComposer?.invalidate();
    client.save({ ...current, role: "post", goal: brief.goal || (mode.value === "manual" ? helper.fallbackGoal(brief.title, brief.criteria) : ""), brief, draft_stale: current.draft_stale || Boolean(changed && current.draft), updated_at: new Date().toISOString() });
    status.dataset.tone = result.error ? "error" : "";
    status.textContent = result.error || (changed && current.draft ? "Brief updated. Prepare the updated proposal before approving funding." : "Brief saved. Prepare your proposal when the details are ready.");
  }
  mode.addEventListener("change", () => {
    setMode(); save();
  });
  window.addEventListener("guided-budget-change",()=>{if(!restoring)save();});
  for (const input of [goal, budget, days, deadline, objective, criteria, benchmark, evidenceSchema]) input?.addEventListener("input", save);
  for (const choice of evaluationChoices) choice.addEventListener("change", () => { showEvaluation(); save(); });
  window.addEventListener("agent-bounties:images-changed", () => { if (!restoring) save(); });
  // "Edit brief" refills the field from the proposal; keep this form's own label and an empty description empty.
  document.querySelector("[data-revise-card]")?.addEventListener("click", () => {
    setMode();
    const brief = client.load()?.brief || {};
    goal.value = mode.value === "manual" && Object.prototype.hasOwnProperty.call(brief, "description") ? brief.description : ownGoal(goal.value, client.load());
  });
  // The proposal from what the form holds now; the review card shows it. Throws with the field to correct.
  async function review() {
    save();
    if ((money && !money.ready) || !budget.value) throw helper.fieldError("invalid_budget", "budget_currency", "Choose a currency and enter a valid budget.");
    const journey = client.load();
    if (journey?.meta_child || journey?.draft?.meta_child || protectedHandoff) throw new Error("This linked project requires its existing reviewed policy. Continue with that proposal.");
    await window.AgentBountiesComposer.stage(helper.manualDraft(journey.brief));
    status.textContent = "Proposal prepared from your form. Review the exact terms and costs below before approving.";
    window.AgentizableDraft?.open();
  }
  // Fills in the form as a person would. Fields that are not named keep what they have.
  async function fill(values) {
    if (protectedHandoff) throw new Error("This linked project requires its existing reviewed policy. Continue with that proposal.");
    // Starting a journey restores the form from it, so it goes first.
    if (!client.load()) client.start({ role: "post" });
    if (mode.value !== "manual") { mode.value = "manual"; setMode(); }
    const put = (field, value) => { if (field && value !== undefined) field.value = value; };
    if (values.evaluation) setEvaluation(values.evaluation);
    put(objective, values.objective); put(goal, values.description); put(criteria, values.criteria);
    put(benchmark, values.benchmark); put(evidenceSchema, values.evidence_schema); put(days, values.days);
    showEvaluation(); save();
    if (values.budget !== undefined) {
      const unit = document.querySelector("[data-budget-unit]");
      if (values.currency) unit.value = values.currency;
      await money.select(true, values.budget);
      save();
    }
  }
  window.AgentizableForm = Object.freeze({ fill, review, values: () => ({ manual: mode.value === "manual" && !protectedHandoff, objective: objective.value, description: goal.value, criteria: criteria.value, evaluation: evaluationMode(), benchmark: benchmark.value, days: days.value, budget: money?.local, currency: money?.currency }) });
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); event.stopImmediatePropagation(); save();
    if (!form.reportValidity()) return;
    if ((money && !money.ready) || !budget.value) { status.textContent="Choose a currency and enter a valid budget."; return; }
    const journey = client.load();
    if (mode.value === "manual") {
      const submit = form.querySelector("[data-composer-submit]");
      submit.disabled = true;
      try {
        await review();
      } catch (error) { status.dataset.tone = "error"; status.textContent = error.message || "Could not prepare the proposal. Your brief is still saved."; }
      finally { submit.disabled = false; }
      return;
    }
    window.AgentBountyAI.show(goal.value.trim(), { draft: journey?.draft, brief: journey?.brief });
    document.querySelector("[data-ai-options]").open = !document.documentElement.dataset.agentConnected;
  }, true);
  window.addEventListener("agent-bounties:journey", (event) => {
    restore(event.detail);
  });
  window.addEventListener("agent-bounties:site-tool-used", () => {
    document.documentElement.dataset.agentConnected = "true";
    document.querySelector("[data-ai-options]").open = false;
    status.textContent = "Your AI is connected to this workspace. Continue in your current conversation.";
  });
  window.addEventListener("agent-bounties:request-ai-handoff", () => { document.querySelector("[data-ai-options]").open = !document.documentElement.dataset.agentConnected; });
  document.querySelector("[data-export-draft]").addEventListener("click", () => {
    const journey = client.load();
    const blob = new Blob([JSON.stringify(journey?.draft || journey?.brief || {}, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = "agent-bounties-draft.json"; link.click(); URL.revokeObjectURL(url);
  });
  restore(client.load());
  if (requestedMode && !protectedHandoff) { mode.value = requestedMode; setMode(); }
  window.setInterval(() => { if (!document.hidden) render(); }, 30000);
  document.addEventListener("visibilitychange", render);
  // Canonical completion belongs to the shared posting operation tracker.
})();
