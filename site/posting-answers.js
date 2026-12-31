/* The answers a person gave their own AI (owner, Dec 31). They fill in the same form a person fills in and open the
 * draft to review. They arrive in the box "Draft from your AI" or in the link the AI gives: post.html#ai-draft=<JSON>.
 * Nothing here approves, publishes or pays. The part after # never reaches the server. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  root.AgentizableAnswers = api.mount(root);
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const CURRENCIES = ["usd", "mxn", "eur", "gbp", "cad", "jpy", "usdc"], HASH = "#ai-draft=";
  const fail = (field, message) => { throw Object.assign(new Error(message), { field }); };
  const isAnswers = value => Boolean(value && typeof value === "object" && !Array.isArray(value) && "budget" in value && !("solver_reward_usdc" in value));
  function read(value) {
    const text = (item, name, max) => {
      if (item == null) return "";
      if (typeof item !== "string") fail(name, `${name} must be text.`);
      if (item.trim().length > max) fail(name, `${name} can have up to ${max} characters.`);
      return item.trim();
    };
    const goal = text(value.goal, "goal", 1000);
    if (!goal) fail("objective", "The goal is missing.");
    const tests = String(value.review || "human").toLowerCase() === "tests";
    const lines = Array.isArray(value.criteria) ? value.criteria : String(value.criteria || "").split(/\r?\n/);
    const criteria = lines.map(line => String(line ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!tests && !criteria.length) fail("acceptance_criteria", "Add at least one success criterion.");
    if (criteria.length > 20 || criteria.some(line => line.length > 1000)) fail("acceptance_criteria", "Use up to 20 success criteria of 1,000 characters each.");
    const budget = String(value.budget ?? "").replace(/[,\s$]/g, "");
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(budget) || !(Number(budget) > 0)) fail("budget_currency", "The budget must be an amount, for example 20.");
    const currency = String(value.currency || "usd").toLowerCase();
    if (!CURRENCIES.includes(currency)) fail("budget_currency", "Use USD, MXN, EUR, GBP, CAD, JPY or USDC.");
    const days = Number(value.days);
    if (!Number.isInteger(days) || days < 1 || days > 30) fail("delivery_window_days", "Days to deliver must be from 1 to 30.");
    const test = value.test && typeof value.test === "object" ? { name: text(value.test.name, "test", 200), content: String(value.test.content ?? "") } : null;
    const schema = value.evidence_schema && typeof value.evidence_schema === "object" && !Array.isArray(value.evidence_schema) ? value.evidence_schema : null;
    return { objective: goal, description: text(value.context, "context", 3000), evaluation: tests ? "code_tests" : "human_review", criteria: criteria.join("\n"), budget, currency, days, test, schema };
  }
  function mount(win) {
    const status = win.document.querySelector("[data-composer-status]");
    async function apply(value) {
      const answers = read(value), form = win.AgentizableForm;
      if (!form) throw new Error("The form is still loading. Try again.");
      await win.AgentBountiesComposer?.ready?.().catch(() => { /* The draft stays in this browser until the account answers. */ });
      let benchmark = "";
      if (answers.test?.content) {
        const checked = win.AgentizableTestFile?.analyze(answers.test.name, answers.test.content);
        if (checked?.status === "passed") benchmark = JSON.stringify(checked.benchmark);
      }
      await form.fill({ ...answers, benchmark, evidence_schema: answers.schema ? JSON.stringify(answers.schema, null, 2) : "" });
      try { await form.review(); }
      catch (error) {
        win.dispatchEvent(new CustomEvent("posting-form-filled", { detail: { field: error.field || "objective" } }));
        throw error;
      }
      win.dispatchEvent(new CustomEvent("agentizable:ai-answers"));
    }
    async function fromLink() {
      if (!win.location.hash.startsWith(HASH)) return;
      const raw = win.location.hash.slice(HASH.length), clean = new URL(win.location.href);
      clean.hash = "project"; win.history.replaceState(win.history.state, "", clean);
      try {
        if (win.AgentBountiesWorkflow?.createPostingJournal(win).load()) throw new Error("Finish the project you are paying for before opening another one.");
        let value; try { value = JSON.parse(decodeURIComponent(raw)); } catch (_) { throw new Error("The link from your AI is incomplete. Ask it for the answers and paste them here."); }
        await apply(value);
      } catch (error) { if (status) { status.textContent = error.message; status.dataset.tone = "error"; } }
    }
    if (win.document.readyState === "complete") void fromLink(); else win.addEventListener("load", () => void fromLink(), { once: true });
    // A link opened in this same tab only changes the hash.
    win.addEventListener("hashchange", () => void fromLink());
    return Object.freeze({ isAnswers, apply });
  }
  return { isAnswers, read, mount };
});
