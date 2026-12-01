"use strict";
// 6B-3: the Images (optional) box validates references exactly as the terms require, and the
// form's brief carries them into the draft unchanged.
const test = require("node:test");
const assert = require("node:assert/strict");
const images = require("../site/bounty-images.js");
// Images are off by default (Step 0); these tests exercise the box as it works when turned on.
globalThis.AgentBountiesImagesEnabled = true;
const brief = require("../site/posting-brief.js");

const sha = (digit) => digit.repeat(64);
const upload = (digit, extra = {}) => ({
  source: "creator_upload",
  alt_text: `Screenshot ${digit}`,
  asset_url: `https://api.agentizable.ai/v1/public/bounty-images/${sha(digit)}`,
  sha256: sha(digit),
  mime_type: "image/png",
  ...extra,
});

test("absent images are an empty list; up to four valid uploads pass with trimmed alt text", () => {
  assert.deepEqual(images.normalize(undefined), []);
  assert.deepEqual(images.normalize(null), []);
  const four = ["a", "b", "c", "d"].map((digit) => upload(digit, { alt_text: `  Screenshot ${digit}  `, extra: "dropped" }));
  const normalized = images.normalize(four);
  assert.equal(normalized.length, 4);
  assert.deepEqual(normalized[0], upload("a"));
  assert.deepEqual(Object.keys(normalized[0]).sort(), ["alt_text", "asset_url", "mime_type", "sha256", "source"]);
  assert.equal(images.normalize([upload("a", { alt_text: "é".repeat(250) })])[0].alt_text.length, 250, "250 accented letters are exactly 500 bytes");
  assert.equal(images.utf8Length("é"), 2);
});

test("anything the terms would reject is refused with a plain reason", () => {
  const cases = [
    ["not a list", { 0: upload("a") }, /must be a list/],
    ["five images", ["a", "b", "c", "d", "e"].map((digit) => upload(digit)), /at most 4 images/],
    ["missing alt text", [upload("a", { alt_text: "   " })], /Add alt text to image 1/],
    ["alt text too long", [upload("a", { alt_text: "x".repeat(501) })], /under 500 bytes/],
    // The terms count UTF-8 bytes: 300 accented letters are 600 bytes.
    ["accented alt text over 500 bytes", [upload("a", { alt_text: "é".repeat(300) })], /under 500 bytes/],
    ["ChatGPT source", [upload("a", { source: "chatgpt_user_generated" })], /uploaded on Agentizable/],
    ["uppercase digest", [upload("a", { sha256: "A".repeat(64) })], /invalid digest/],
    ["gif", [upload("a", { mime_type: "image/gif" })], /PNG, JPEG or WebP/],
    ["http URL", [upload("a", { asset_url: `http://api.agentizable.ai/v1/public/bounty-images/${sha("a")}` })], /uploaded copy/],
    ["URL for another digest", [upload("a", { asset_url: `https://api.agentizable.ai/v1/public/bounty-images/${sha("b")}` })], /uploaded copy/],
    ["URL with a query", [upload("a", { asset_url: `https://api.agentizable.ai/v1/public/bounty-images/${sha("a")}?x=1` })], /uploaded copy/],
    ["duplicate", [upload("a"), upload("a")], /Image 2 is already in the list/],
  ];
  for (const [name, value, reason] of cases) assert.throws(() => images.normalize(value), reason, name);
});

test("upload failures explain what to do, and nothing is added", () => {
  assert.match(images.uploadError(401), /Sign in to add images/);
  assert.match(images.uploadError(413, "image_too_large"), /larger than 5 MB/);
  assert.match(images.uploadError(415, "image_type_mismatch"), /PNG, JPEG or WebP/);
  assert.match(images.uploadError(429), /upload limit/);
  assert.match(images.uploadError(503, "posting_drafts_not_enabled"), /aren't available for your account/);
  assert.match(images.uploadError(0), /Nothing was added/);
  assert.equal(images.MAX_IMAGES, 4);
  assert.equal(images.MAX_BYTES, 5 * 1024 * 1024);
});

test("the form's brief carries its images into the manual draft unchanged", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const base = { title: "Logo", objective: "A new logo", criteria: "Two concepts", budget_usdc: "20", deadline_at: "2026-12-05T12:00:00Z", review_consent: true };
  assert.equal(Object.prototype.hasOwnProperty.call(brief.manualDraft(base, now), "images"), false);
  const withImages = brief.manualDraft({ ...base, images: [upload("a")] }, now);
  assert.deepEqual(withImages.images, [upload("a")]);
  assert.equal(withImages.review_mode, "creator");
});

test("images are off unless explicitly turned on: saved images are dropped, nothing is attached", () => {
  delete globalThis.AgentBountiesImagesEnabled;
  try {
    assert.equal(images.enabled(), false);
    assert.deepEqual(images.normalize([upload("a")]), []);
    assert.deepEqual(images.normalize(undefined), []);
    globalThis.AgentBountiesImagesEnabled = "true";
    assert.equal(images.enabled(), false, "only the boolean true turns images on");
  } finally {
    globalThis.AgentBountiesImagesEnabled = true;
  }
});
