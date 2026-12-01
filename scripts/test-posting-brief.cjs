"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const brief = require("../site/posting-brief.js");

// A remote browser's host zone must not change the agreed calendar deadline.
for (const hostZone of ["UTC", "Asia/Shanghai", "America/Los_Angeles"]) {
  process.env.TZ = hostZone;
  assert.equal(brief.resolveDeadline("2026-09-10T21:00", "America/Mexico_City").iso, "2026-09-10T21:00:00-06:00");
  assert.equal(brief.resolveDeadline("2026-09-10T21:00", "America/Chicago").iso, "2026-09-10T21:00:00-05:00");
  assert.equal(brief.resolveDeadline("2026-12-10T21:00", "America/Chicago").iso, "2026-12-10T21:00:00-06:00");
  assert.equal(brief.wallTime(Date.parse("2026-09-11T03:00:00Z"), "America/Mexico_City"), "2026-09-10T21:00");
}
assert.match(brief.resolveDeadline("2026-03-08T02:30", "America/Chicago").error, /does not exist/);
assert.match(brief.resolveDeadline("2026-11-01T01:30", "America/Chicago").error, /occurs twice/);
assert.equal(brief.resolveDeadline("2026-11-01T01:30", "-05:00").iso, "2026-11-01T01:30:00-05:00");
assert.equal(brief.resolveDeadline("2026-11-01T01:30", "-06:00").iso, "2026-11-01T01:30:00-06:00");
assert.equal(brief.resolveDeadline("2026-09-10T21:00", "Asia/Kathmandu").iso, "2026-09-10T21:00:00+05:45");
for (const [date, zone] of [["2026-02-30T21:00", "UTC"], ["2026-09-10T21:00", "CST"], ["2026-09-10T21:00", "+14:30"], ["2026-09-10T21:00", "Wrong/Zone"]]) {
  assert.equal(brief.resolveDeadline(date, zone).iso, null);
  assert.ok(brief.resolveDeadline(date, zone).error);
}
assert.deepEqual(brief.proposedSplit("5.00"), { solver: "4.50", reserve: "0.50", total: "5.00" });
assert.deepEqual(brief.proposedSplit("0.02"), { solver: "0.01", reserve: "0.01", total: "0.02" });
assert.deepEqual(brief.proposedSplit("5.05"), { solver: "4.54", reserve: "0.51", total: "5.05" });
for (const invalid of ["0.01", "-1", "1.001", "NaN", "1e2", ""]) assert.equal(brief.proposedSplit(invalid), null);
const now = Date.parse("2026-09-11T02:00:00Z");
const deadline = "2026-09-10T21:00:00-06:00";
assert.equal(brief.countdown(deadline, now), "1h 0m remaining");
assert.equal(brief.countdown(deadline, now + 3599000), "1 minute remaining");
assert.match(brief.countdown(deadline, now + 3600000), /Deadline passed/);
assert.equal(brief.countdown(null, now), "");
const draft = { solver_reward_usdc: "3.00", acceptance_criteria: Array(7).fill("Deliver one checked artifact") };
const warnings = brief.warnings({ goal: "Make a 30 second video", budget: "5.00", deadline, draft }, now);
assert.equal(warnings.length, 2);
assert.match(warnings[0], /two hours/);
assert.match(warnings[1], /3\.00 USDC/);
assert.match(warnings[1], /scope guidance/);
assert.deepEqual(brief.warnings({ goal: "Correct a typo", budget: "5", deadline: "2026-09-20T21:00:00-06:00" }, now), []);
assert.deepEqual(brief.warnings({}), []);
console.log("Posting brief: exact calendar zones, DST boundaries, cent splits and urgency checks passed.");

test("budget estimator keeps assumptions explicit and rounds work up to a cent", () => {
  const { estimateBudget } = require("../site/posting-brief.js");
  assert.deepEqual(estimateBudget("1.01", "20.01", "1"), { solver: "20.22", reserve: "1.00", total: "21.22" });
  assert.equal(estimateBudget("-1", "20", "1"), null);
  assert.equal(estimateBudget("1", "Infinity", "1"), null);
  assert.equal(estimateBudget("100000", "100000", "1"), null);
});


test("manual form preserves explicit terms without an AI and rejects incomplete or unfundable drafts", () => {
  const now = Date.parse("2026-10-03T00:00:00Z");
  const input = { title: "Research competitors", goal: "Deliver a comparison spreadsheet", criteria: "Include 20 competitors\nLink each pricing source", budget_usdc: "20.01", review_reward_usdc: "0.11", deadline_at: "2026-10-10T12:00:00-06:00", review_consent: true };
  const draft = brief.manualDraft(input, now);
  // The review reward is always 10% of the total; a stored review_reward_usdc no longer changes it.
  assert.equal(draft.solver_reward_usdc, "18.01");
  assert.equal(draft.verifier_reward_usdc, "2.00");
  assert.deepEqual(draft.acceptance_criteria, ["Include 20 competitors", "Link each pricing source"]);
  assert.equal(draft.review_mode, "creator");
  assert.equal(draft.delivery_deadline, input.deadline_at);
  assert.equal(draft.task_window_days, 8);
  for (const bad of [{title:""}, {criteria:""}, {criteria:Array(21).fill("check").join("\n")}, {criteria:"x".repeat(1001)}, {budget_usdc:"2.10"}, {budget_usdc:"2.21"}, {budget_usdc:"1e3"}, {deadline_at:"invalid"}, {deadline_at:"2026-10-01T00:00:00Z"}, {deadline_at:"2027-01-01T00:00:00Z"}, {review_consent:false}]) assert.throws(() => brief.manualDraft({...input,...bad}, now));
  const smallest = brief.manualDraft({...input, budget_usdc:"2.22", review_reward_usdc:"0.01"},now);
  assert.deepEqual([smallest.solver_reward_usdc, smallest.verifier_reward_usdc], ["2.00", "0.22"], "2.22 USDC is the smallest total that leaves 2 USDC for the worker");
  assert.equal(brief.reviewReward("25"), "2.50"); assert.equal(brief.reviewReward("0.05"), "0.01"); assert.equal(brief.reviewReward(""), "");
  // New briefs carry an objective, required, and it leads the goal agents read.
  assert.throws(() => brief.manualDraft({...input, objective:"  "}, now), /objective/);
  assert.equal(brief.manualDraft({...input, objective:"Win more clients", goal: brief.composeGoal("Win more clients", "Spanish market")}, now).goal, "Win more clients\n\nDetails: Spanish market");
  assert.equal(brief.composeGoal("Win more clients", ""), "Win more clients");
  assert.equal(brief.composeGoal("", "Only details"), "Only details");
  // The description is optional: without it the title and criteria describe the work.
  const bare = brief.manualDraft({...input, goal:"", title:"Landing page", criteria:"Loads on mobile\nHas a contact form"}, now);
  assert.equal(bare.goal, "Landing page. Done when: Loads on mobile; Has a contact form");
  assert.throws(() => brief.manualDraft({...input, goal:"", title:""}, now));
  assert.equal(brief.fallbackGoal("Landing page", ["Loads on mobile", "Has a contact form"]), bare.goal, "form text and published criteria produce the same generated description");
  assert.equal(brief.fallbackGoal("Landing page", ""), "");
  assert.ok(brief.fallbackGoal("Landing page", Array(20).fill("x".repeat(1000)).join("\n")).length <= 4000);
  assert.throws(() => brief.manualDraft({...input, goal:"x".repeat(4001)}, now), /4,000 characters/, "a written description is validated, never shortened silently");
  assert.throws(() => brief.manualDraft({...input, objective:"Aim", goal:"x".repeat(4001)}, now), /objective and description together/);
  assert.doesNotMatch(brief.resolveDeadline("2026-11-01T01:30", "America/Chicago").error, /UTC offset/, "the form has no offset field to point at");
});

test("each form rule fails with one stable code and field, shared by the form and agents", () => {
  const now = Date.parse("2026-11-01T12:00:00Z");
  const ok = { title: "Landing page", objective: "Get more contacts", goal: "Get more contacts", criteria: "Loads on mobile", budget_usdc: "10", deadline_at: "2026-11-05T12:00:00Z", review_consent: true };
  assert.equal(brief.manualDraft(ok, now).review_mode, "creator");
  const cases = [
    [{ objective: "" }, "objective_required", "objective"],
    [{ criteria: "" }, "criteria_required", "acceptance_criteria"],
    [{ budget_usdc: "2.21" }, "min_total_budget", "total_budget_usdc"],
    [{ deadline_at: "" }, "deadline_required", "delivery_deadline"],
    [{ deadline_at: "2026-10-31T12:00:00Z" }, "deadline_in_past", "delivery_deadline"],
    [{ deadline_at: "2026-12-05T12:00:00Z" }, "deadline_too_far", "delivery_deadline"],
    [{ review_consent: false }, "review_consent_required", "review_consent"],
  ];
  for (const [change, code, field] of cases) {
    assert.throws(() => brief.manualDraft({ ...ok, ...change }, now), (error) => error.code === code && error.field === field, code);
  }
  // The title comes from the objective; only a brief saved before the objective existed can lack one.
  const { objective: _objective, ...legacy } = ok;
  assert.throws(() => brief.manualDraft({ ...legacy, title: "" }, now), (error) => error.code === "title_required" && error.field === "title");
  assert.equal(brief.manualDraft({ ...ok, title: "" }, now).title, "Get more contacts");
  const split = brief.manualDraft({ ...ok, budget_usdc: "2.22" }, now);
  assert.deepEqual([split.solver_reward_usdc, split.verifier_reward_usdc], ["2.00", "0.22"]);
});

test("an agent-prefilled benchmark turns the form draft into automated review without a creator deadline", () => {
  const now = Date.parse("2026-11-01T12:00:00Z");
  const ok = { title: "Fix the parser", objective: "Make the tests pass", goal: "Make the tests pass", criteria: "All tests pass", budget_usdc: "10", deadline_at: "2026-11-05T12:00:00Z", review_consent: true };
  const draft = brief.manualDraft({ ...ok, benchmark: '{"kind":"command","command":"npm test"}', evidence_schema: '{"type":"object"}' }, now);
  assert.equal(draft.review_mode, "automated");
  assert.deepEqual(draft.benchmark, { kind: "command", command: "npm test" });
  assert.deepEqual(draft.evidence_schema, { type: "object" });
  assert.equal(draft.delivery_deadline, undefined);
  assert.equal(draft.task_window_days, 4);
  assert.throws(() => brief.manualDraft({ ...ok, benchmark: "[1]" }, now), (error) => error.code === "invalid_benchmark" && error.field === "benchmark");
  assert.throws(() => brief.manualDraft({ ...ok, benchmark: '{"kind":"command"}', evidence_schema: "not json" }, now), (error) => error.code === "invalid_evidence_schema");
  assert.equal(brief.manualDraft({ ...ok, benchmark: "  " }, now).review_mode, "creator");
});

test("one field: the title is the objective, cut at a word within the 200-byte terms limit", () => {
  const bytes = (text) => Buffer.byteLength(text, "utf8");
  assert.equal(brief.titleFromObjective("  Get more\n customers  "), "Get more customers", "one line, trimmed");
  const exact = "a".repeat(200);
  assert.equal(brief.titleFromObjective(exact), exact, "exactly 200 bytes is kept whole");
  const long = "Build a landing page for my bakery ".repeat(10).trim();
  const cut = brief.titleFromObjective(long);
  assert.ok(cut.endsWith("…") && bytes(cut) <= 200, `${bytes(cut)} bytes`);
  assert.ok(long.startsWith(cut.slice(0, -1)) && /\S…$/.test(cut), "cut at a word, nothing invented");
  assert.equal(long[cut.length - 1], " ", "the word before the ellipsis is whole");
  // Accented letters are two bytes each: 150 of them already exceed the limit.
  const accented = "Diseñar ".repeat(40).trim();
  const accentedCut = brief.titleFromObjective(accented);
  assert.ok(bytes(accentedCut) <= 200 && accentedCut.endsWith("Diseñar…"), accentedCut);
  // One very long word is cut inside the word rather than dropped.
  const word = brief.titleFromObjective("x".repeat(500));
  assert.equal(word, `${"x".repeat(197)}…`);
  assert.equal(bytes("x".repeat(197) + "…"), 200);
  // manualDraft takes the title from the objective, never from a separate title.
  const now = Date.parse("2026-12-01T00:00:00Z");
  const base = { objective: long, title: "Ignored", criteria: "Two concepts", budget_usdc: "20", deadline_at: "2026-12-05T12:00:00Z", review_consent: true };
  assert.equal(brief.manualDraft(base, now).title, cut);
  // A brief saved before the objective existed keeps its own title.
  const { objective: _o, ...legacy } = base;
  assert.equal(brief.manualDraft({ ...legacy, goal: "Two logo concepts" }, now).title, "Ignored");
});

test("evaluation mode: Code tests needs at least one executable test; Human review is the creator's review", () => {
  const now = Date.parse("2026-11-01T12:00:00Z");
  const ok = { objective: "Make the tests pass", criteria: "All tests pass", budget_usdc: "10", deadline_at: "2026-11-05T12:00:00Z", review_consent: true };
  const tests = { benchmark: '{"source":{"kind":"github_commit"},"runner_manifest":{"command":["npm","test"]}}', evidence_schema: '{"type":"object"}' };
  // Code tests: the tests decide, there is no creator deadline, and a test is required.
  const coded = brief.manualDraft({ ...ok, ...tests, evaluation_mode: "code_tests" }, now);
  assert.equal(coded.review_mode, "automated");
  assert.equal(coded.delivery_deadline, undefined);
  assert.equal(coded.discovery_source, "Platform form (code tests)");
  for (const missing of [{}, { benchmark: "  " }]) {
    assert.throws(() => brief.manualDraft({ ...ok, ...missing, evaluation_mode: "code_tests" }, now), (error) => error.code === "tests_required" && error.field === "benchmark" && /Human review/.test(error.message));
  }
  for (const benchmark of ['{"runner_manifest":{"command":[]}}', '{"runner_manifest":{"command":["npm",""]}}', '{"command":"  "}', '{"kind":"command"}']) {
    assert.throws(() => brief.manualDraft({ ...ok, benchmark, evaluation_mode: "code_tests" }, now), (error) => error.code === "tests_required", benchmark);
  }
  assert.equal(brief.manualDraft({ ...ok, benchmark: '{"kind":"command","command":"npm test"}', evaluation_mode: "code_tests" }, now).review_mode, "automated", "a single command line counts");
  // Human review: the creator reviews against the criteria; tests left in the brief are ignored.
  const reviewed = brief.manualDraft({ ...ok, ...tests, evaluation_mode: "human_review" }, now);
  assert.equal(reviewed.review_mode, "creator");
  assert.equal(reviewed.benchmark, undefined);
  assert.equal(reviewed.delivery_deadline, "2026-11-05T12:00:00Z");
  // A brief saved before the choice existed keeps its old meaning.
  assert.equal(brief.manualDraft(ok, now).review_mode, "creator");
  assert.equal(brief.manualDraft({ ...ok, ...tests }, now).review_mode, "automated");
});
