(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AgentBountiesPostingBrief = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const MINUTE = 60000;
  function offsetText(minutes) {
    return `${minutes < 0 ? "-" : "+"}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0")}:${String(Math.abs(minutes) % 60).padStart(2, "0")}`;
  }
  function fixedOffset(zone) {
    const match = /^([+-])(\d{2}):(\d{2})$/.exec(zone);
    if (!match) return null;
    const hours = Number(match[2]), minutes = Number(match[3]);
    if (hours > 14 || minutes > 59 || (hours === 14 && minutes)) throw new Error("Use a UTC offset between -14:00 and +14:00.");
    return (match[1] === "-" ? -1 : 1) * (hours * 60 + minutes);
  }
  function formatter(zone) {
    if (!zone || (!zone.includes("/") && zone !== "UTC")) throw new Error("Choose a location such as America/Mexico_City or an exact offset such as -06:00. Abbreviations such as CST are ambiguous.");
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    } catch (_) { throw new Error("Choose a valid location time zone or an exact UTC offset such as -06:00."); }
  }
  function wallTime(timestamp, zone) {
    const offset = fixedOffset(zone);
    if (offset !== null) return new Date(timestamp + offset * MINUTE).toISOString().slice(0, 16);
    const parts = Object.fromEntries(formatter(zone).formatToParts(timestamp).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  }
  function resolveDeadline(local, zone) {
    if (!local) return { iso: null, error: null };
    try {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) throw new Error("Enter a complete calendar date and time.");
      const naive = Date.parse(local + ":00Z");
      if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 16) !== local) throw new Error("Enter a valid calendar date and time.");
      const fixed = fixedOffset(zone);
      if (fixed !== null) return { iso: local + ":00" + offsetText(fixed), error: null };
      formatter(zone);
      // Check both sides of clock changes. Round-trips reject nonexistent
      // times and expose repeated times, rather than silently choosing one.
      const offsets = new Set();
      for (const hours of [-36, -12, 0, 12, 36]) {
        const timestamp = naive + hours * 3600000;
        offsets.add((Date.parse(wallTime(timestamp, zone) + ":00Z") - timestamp) / MINUTE);
      }
      const matches = [...offsets].filter(offset => wallTime(naive - offset * MINUTE, zone) === local);
      if (!matches.length) throw new Error("That local time does not exist because the clocks change. Choose another time.");
      if (matches.length > 1) throw new Error("That local time occurs twice because the clocks change. Choose a time before or after the repeated hour.");
      return { iso: local + ":00" + offsetText(matches[0]), error: null };
    } catch (error) { return { iso: null, error: error.message }; }
  }
  function cents(value) {
    const text = String(value ?? "").trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
    const [whole, fraction = ""] = text.split(".");
    const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(result) && result > 0 ? result : null;
  }
  function proposedSplit(value) {
    const total = cents(value);
    if (total === null || total < 2) return null;
    const reserve = Math.max(1, Math.round(total / 10));
    return { solver: ((total - reserve) / 100).toFixed(2), reserve: (reserve / 100).toFixed(2), total: (total / 100).toFixed(2) };
  }
  function estimateBudget(hours, hourlyRate, reviewReserve) {
    // Hundredths of an hour times cents/hour; round the work budget up to a cent.
    const time = cents(hours), rate = cents(hourlyRate), reserve = cents(reviewReserve);
    if (time === null || rate === null || reserve === null || time > 100000 || rate > 1000000 || reserve > 100000000) return null;
    const work = Math.ceil(time * rate / 100);
    return { solver: (work / 100).toFixed(2), reserve: (reserve / 100).toFixed(2), total: ((work + reserve) / 100).toFixed(2) };
  }
  function countdown(iso, now = Date.now()) {
    const remaining = Date.parse(iso) - now;
    if (!Number.isFinite(remaining)) return "";
    if (remaining <= 0) return "Deadline passed. Update it before posting.";
    const minutes = Math.ceil(remaining / MINUTE);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} remaining`;
    const hours = Math.floor(minutes / 60), rest = minutes % 60;
    if (hours < 24) return `${hours}h ${rest}m remaining`;
    return `${Math.floor(hours / 24)}d ${hours % 24}h remaining`;
  }
  function warnings({ goal = "", budget = "", deadline = null, draft = null }, now = Date.now()) {
    const output = [];
    const remaining = Date.parse(deadline) - now;
    if (remaining <= 0) output.push("The delivery deadline has passed. Choose a new calendar deadline before publishing.");
    else if (remaining < 2 * 3600000) output.push("Less than two hours remain, including wallet setup and solver work. Consider extending the deadline.");
    else if (remaining < 86400000) output.push("Less than a day remains. Wallet setup uses part of the same delivery window.");
    const total = cents(budget);
    const solver = draft ? cents(draft.solver_reward_usdc) : null;
    if (total !== null && total <= 500 && (/\b(video|animation|animate|3d|simulation)\b/i.test(goal) || draft?.acceptance_criteria?.length >= 5)) {
      output.push(`This ${((solver ?? Math.round(total * .9)) / 100).toFixed(2)} USDC solver reward accompanies substantial creative work or several checks. Consider a smaller first deliverable or a higher budget; this is scope guidance, not a market price estimate.`);
    }
    return output;
  }
  // The description is optional on the form: without one, the title and criteria describe the work.
  function fallbackGoal(title, criteria) {
    const name = String(title || "").trim();
    const checks = (Array.isArray(criteria) ? criteria : String(criteria || "").split(/\r?\n/)).map(s => String(s).trim()).filter(Boolean);
    return name && checks.length ? `${name}. Done when: ${checks.join("; ")}`.slice(0, 4000) : "";
  }
  // The creator's review reward is a fixed share of the total: 10%, at least 0.01 USDC. It is not a form field.
  const REVIEW_SHARE_PERCENT = 10;
  function reviewRewardCents(totalCents) { return Math.max(1, Math.round(totalCents * REVIEW_SHARE_PERCENT / 100)); }
  function reviewReward(total) { const value = cents(total); return value === null ? "" : (reviewRewardCents(value) / 100).toFixed(2); }
  // What agents read as the goal: the objective first, then any extra details.
  function composeGoal(objective, description) {
    const aim = String(objective || "").trim(), details = String(description || "").trim();
    return aim && details ? `${aim}\n\nDetails: ${details}` : aim || details;
  }
  // Owner rule (Nov 30): the form has one field for the title and the objective. The title is the
  // objective on one line; a longer one is cut at a word and ends in "…". The terms count the
  // title's UTF-8 bytes (at most 200), so accented letters use two.
  const TITLE_MAX_BYTES = 200;
  function utf8Length(text) {
    let bytes = 0;
    for (const ch of String(text)) { const code = ch.codePointAt(0); bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; }
    return bytes;
  }
  function titleFromObjective(objective) {
    const text = String(objective || "").replace(/\s+/g, " ").trim();
    if (utf8Length(text) <= TITLE_MAX_BYTES) return text;
    let kept = "", used = 0;
    for (const ch of text) { const size = utf8Length(ch); if (used + size > TITLE_MAX_BYTES - utf8Length("…")) break; kept += ch; used += size; }
    // Drop a word cut in half, unless that would drop most of the title (one very long word).
    const whole = text[kept.length] === " " ? kept : kept.replace(/\s+\S*$/, "");
    const base = (whole.length >= kept.length / 2 ? whole : kept).replace(/[\s,;:.!?¿¡\-–—]+$/u, "");
    return `${base}…`;
  }
  // One stable code and field per rule, shared by the form, WebMCP and the prefill routes.
  function fieldError(code, field, message) { const error = new Error(message); error.code = code; error.field = field; return error; }
  function manualDraft(brief, now = Date.now()) {
    // Briefs saved before the objective field existed have no objective key; new ones must fill it.
    const hasObjective = Object.prototype.hasOwnProperty.call(brief, "objective");
    if (hasObjective && (!String(brief.objective || "").trim() || String(brief.objective).trim().length > 1000)) throw fieldError("objective_required", "objective", "Enter the objective of the project in up to 1,000 characters.");
    // The title comes from the objective; an older brief without one keeps its own title.
    const title = hasObjective ? titleFromObjective(brief.objective) : String(brief.title || "").trim();
    const criteria = String(brief.criteria || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    // Code tests decide on their own; a project without written criteria says so in its terms (owner, Dec 31).
    if (!criteria.length && brief.evaluation_mode === "code_tests") criteria.push("The delivery passes the project's code tests.");
    const goal = String(brief.goal || "").trim() || fallbackGoal(title, criteria);
    if (!title || utf8Length(title) > TITLE_MAX_BYTES) throw fieldError("title_required", "title", "Enter a title of up to 200 characters.");
    if (!goal) throw fieldError("description_required", "description", "Describe the work in up to 4,000 characters.");
    if (goal.length > 4000) throw fieldError("description_too_long", "description", Object.prototype.hasOwnProperty.call(brief, "objective") ? "The objective and description together must stay under 4,000 characters. Shorten the description." : "Describe the work in up to 4,000 characters.");
    if (!criteria.length || criteria.length > 20 || criteria.some(s => s.length > 1000)) throw fieldError("criteria_required", "acceptance_criteria", "Add 1–20 acceptance criteria, one per line, with up to 1,000 characters each.");
    const total = cents(brief.budget_usdc), reserve = total === null ? null : reviewRewardCents(total);
    if (total === null || total > 900000000000 || total - reserve < 200) throw fieldError("min_total_budget", "total_budget_usdc", `Enter a total budget of at least 2.22 USDC: the worker receives at least 2 USDC after the ${REVIEW_SHARE_PERCENT}% review reward.`);
    const relative = brief.delivery_window_days != null;
    const days = brief.delivery_window_days;
    if (relative && (!Number.isInteger(days) || days < 1 || days > 30 || brief.deadline_at)) throw fieldError("invalid_days", "delivery_window_days", "Enter a whole number of days from 1 to 30.");
    if (!relative && !Number.isFinite(Date.parse(brief.deadline_at))) throw fieldError("deadline_required", "delivery_deadline", "Choose a future delivery deadline within 30 days. Use a smaller milestone for longer work.");
    const remaining = Date.parse(brief.deadline_at) - now;
    if (!relative && (!Number.isFinite(remaining) || remaining <= 0)) throw fieldError("deadline_in_past", "delivery_deadline", "Choose a future delivery deadline within 30 days. Use a smaller milestone for longer work.");
    if (!relative && remaining > 30 * 86400000) throw fieldError("deadline_too_far", "delivery_deadline", "Choose a future delivery deadline within 30 days. Use a smaller milestone for longer work.");
    if (brief.review_consent !== true) throw fieldError("review_consent_required", "review_consent", "Confirm that you will review submissions yourself.");
    const draft = { title, goal, acceptance_criteria: criteria, solver_reward_usdc: ((total - reserve) / 100).toFixed(2), verifier_reward_usdc: (reserve / 100).toFixed(2), task_window_days: relative ? days : Math.max(1, Math.ceil(remaining / 86400000)), ...(relative ? { delivery_window_days: days } : {delivery_deadline: brief.deadline_at}), ...(brief.budget_currency ? {budget_currency: brief.budget_currency} : {}), review_mode: "creator", discovery_source: "Platform form (no AI)", ...(Array.isArray(brief.images) && brief.images.length ? { images: brief.images } : {}) };
    // Evaluation mode (owner decision, Nov 30): Code tests is the default and needs at least one
    // executable test; Human review is the creator's own review against the acceptance criteria.
    // A brief saved before the choice existed is decided by whether it carries tests.
    const evaluation = brief.evaluation_mode;
    if (evaluation === "human_review") return draft;
    const benchmark = jsonObject(brief.benchmark, "invalid_benchmark", "benchmark", "The tests must be one JSON object.");
    if (!benchmark) {
      if (evaluation === "code_tests") throw fieldError("tests_required", "benchmark", "Add at least one executable test, or choose Human review.");
      return draft;
    }
    if (relative && (Object.hasOwn(benchmark,"delivery_deadline") || (Object.hasOwn(benchmark,"delivery_window_days") && benchmark.delivery_window_days!==days))) throw fieldError("conflicting_delivery_terms","benchmark","The test benchmark and the chosen delivery window must agree.");
    if (evaluation === "code_tests" && !hasExecutableTest(benchmark)) throw fieldError("tests_required", "benchmark", "Add at least one executable test: the command that runs it.");
    const evidenceSchema = jsonObject(brief.evidence_schema, "invalid_evidence_schema", "evidence_schema", "The evidence schema must be one JSON object.");
    const { delivery_deadline: _creatorDeadline, ...automated } = draft;
    return { ...automated, review_mode: "automated", benchmark:relative ? {...benchmark,delivery_window_days:days} : benchmark, ...(evidenceSchema ? { evidence_schema: evidenceSchema } : {}), discovery_source: "Platform form (code tests)" };
  }
  // At least one test the runner can execute: a non-empty command (the sandbox runner's argument
  // list, or a single command line). Whether it can be funded is checked again on review.
  function hasExecutableTest(benchmark) {
    const command = benchmark?.runner_manifest?.command ?? benchmark?.command;
    if (Array.isArray(command)) return command.length > 0 && command.every((part) => typeof part === "string" && part.trim() !== "");
    return typeof command === "string" && command.trim() !== "";
  }
  function jsonObject(value, code, field, message) {
    if (value && typeof value === "object") { if (Array.isArray(value)) throw fieldError(code, field, message); return value; }
    const text = String(value ?? "").trim();
    if (!text) return null;
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { throw fieldError(code, field, message); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw fieldError(code, field, message);
    return parsed;
  }
  return Object.freeze({ manualDraft, fieldError, fallbackGoal, composeGoal, titleFromObjective, TITLE_MAX_BYTES, reviewReward, REVIEW_SHARE_PERCENT, resolveDeadline, wallTime, proposedSplit, estimateBudget, countdown, warnings, cents });
});
