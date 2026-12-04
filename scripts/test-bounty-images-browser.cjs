"use strict";
// 6B-3 Images (optional) box in a real browser: upload through the signed-in endpoint
// (mocked), preview, required alt text, the four-image limit, remove, an upload error, the
// images on the review card, a 390px screen without sideways scrolling, and Spanish.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http"), zlib = require("node:zlib");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site");
const API = "https://api.agentizable.ai";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  let file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file)); }
  catch (_) { res.writeHead(404).end(); }
});

// A real 16x9 PNG so the preview and the card can draw it.
function png() {
  const crc = (buffer) => { let c = ~0; for (const byte of buffer) { c ^= byte; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8); out.writeUInt32BE(crc(Buffer.concat([Buffer.from(type), data])), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(16, 0); header.writeUInt32BE(9, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.concat(Array.from({ length: 9 }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array(16).fill([40, 120, 80]).flat())])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const PNG = png();

async function mockApi(context, origin, { failNext } = {}) {
  let uploads = 0;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    const cors = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type, accept" } });
    if (url.href === `${API}/v1/site-auth/bounty-images` && route.request().method() === "POST") {
      if (failNext?.shift()) return route.fulfill({ status: 413, headers: cors, contentType: "application/json", body: JSON.stringify({ error: "image_too_large" }) });
      uploads += 1;
      const sha256 = String(uploads % 10).repeat(64);
      return route.fulfill({ status: 201, headers: cors, contentType: "application/json", body: JSON.stringify({
        asset_url: `${API}/v1/public/bounty-images/${sha256}`, sha256, mime_type: "image/png", byte_length: PNG.length, source: "creator_upload" }) });
    }
    if (url.href.startsWith(`${API}/v1/public/bounty-images/`)) return route.fulfill({ status: 200, headers: cors, contentType: "image/png", body: PNG });
    return route.fulfill({ status: 503, body: "" });
  });
}

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const file = (name) => ({ name, mimeType: "image/png", buffer: PNG });
  try {
    for (const width of [1440, 390]) for (const theme of ["light", "dark"]) {
      const where = `${width}px ${theme}`;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
      // Images are off by default (Step 0); this flow checks the box as it works when turned on.
      await context.addInitScript(() => { window.AgentBountiesImagesEnabled = true; });
      await mockApi(context, origin, { failNext: [false, false, false, false, true] });
      const page = await context.newPage(), errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/post.html?mode=manual`);
      const deny = page.locator("[data-google-analytics-deny]");
      if (await deny.count() && await deny.isVisible()) await deny.click();
      const box = page.locator("[data-bounty-images]");
      await box.waitFor();
      const add = box.locator("[data-bounty-image-add]"), input = box.locator("[data-bounty-image-file]");
      const status = box.locator("[data-bounty-image-status]"), items = box.locator(".bounty-image-item");
      assert.equal(await box.locator("#bounty-images-label").textContent(), "Images (optional)", `${where}: label`);
      assert.equal(await add.isVisible(), true, `${where}: Add image is visible`);
      assert.equal(await items.count(), 0);

      await input.setInputFiles([file("one.png")]);
      await items.first().waitFor();
      assert.match(await status.textContent(), /Image added\. Add its alt text\./, `${where}: added`);
      const alt = items.first().locator("[data-bounty-image-alt]");
      assert.equal(await alt.evaluate((node) => node === document.activeElement), true, `${where}: focus moves to the alt text`);
      assert.equal(await alt.getAttribute("required"), "", `${where}: alt text is required`);
      await alt.fill("A dashboard screenshot");
      assert.equal(await items.first().locator("img").getAttribute("alt"), "A dashboard screenshot");
      assert.equal(await page.evaluate(() => window.AgentBountiesImages.current()[0].alt_text), "A dashboard screenshot");
      // The brief saved by the form carries the image.
      await page.waitForFunction(() => JSON.stringify(sessionStorage).includes("A dashboard screenshot"));

      // Four at most: choosing four more adds three and says so.
      await input.setInputFiles([file("2.png"), file("3.png"), file("4.png"), file("5.png")]);
      await page.waitForFunction(() => document.querySelectorAll("[data-bounty-image-list] .bounty-image-item").length === 4, null, { polling: 100, timeout: 10000 });
      assert.match(await status.textContent(), /Only 4 images fit\. The first 3 were added\./, `${where}: the fifth file is refused`);
      assert.equal(await add.isDisabled(), true, `${where}: Add image is disabled at four`);
      // Remove one; the button comes back.
      await items.nth(3).locator("button").click();
      assert.equal(await items.count(), 3);
      assert.equal(await add.isDisabled(), false, `${where}: Add image is enabled again`);
      assert.match(await status.textContent(), /Image removed\./);
      // An upload the API refuses adds nothing and explains why.
      await input.setInputFiles([file("big.png")]);
      await page.waitForFunction(() => /larger than 5 MB/.test(document.querySelector("[data-bounty-image-status]").textContent));
      assert.equal(await items.count(), 3, `${where}: a refused upload adds nothing`);
      // No sideways scrolling on a phone.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${where}: no horizontal scroll (${overflow}px)`);

      // The review card lists every image with its alt text, and refuses images without it.
      const images = await page.evaluate(() => window.AgentBountiesImages.current());
      // Typing keeps focus in the field: saving the brief does not rebuild the inputs.
      for (const index of [1, 2]) {
        const field = items.nth(index).locator("[data-bounty-image-alt]");
        await field.click();
        await field.pressSequentially(`Concept ${index + 1}`);
        assert.equal(await field.evaluate((node) => node === document.activeElement), true, `${where}: focus stays while typing`);
        assert.equal(await field.inputValue(), `Concept ${index + 1}`);
      }
      const draft = { title: "New logo", goal: "Design a logo", acceptance_criteria: ["Two concepts"], solver_reward_usdc: "18.00", verifier_reward_usdc: "2.00",
        task_window_days: 5, review_mode: "creator", delivery_deadline: new Date(Date.now() + 3 * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z"), discovery_source: "Platform form (no AI)" };
      await page.waitForFunction(() => window.AgentBountiesComposer?.stage);
      const missingAlt = await page.evaluate((value) => window.AgentBountiesComposer.stage(value).then(() => "staged", (error) => error.message), { ...draft, images: [{ ...images[0], alt_text: "" }] });
      assert.match(missingAlt, /Add alt text to image 1/, `${where}: an image without alt text is refused`);
      const staged = await page.evaluate((value) => window.AgentBountiesComposer.stage(value).then(() => "staged", (error) => error.message), { ...draft, images: await page.evaluate(() => window.AgentBountiesImages.current()) });
      assert.equal(staged, "staged", `${where}: a draft with three images stages`);
      const section = page.locator("[data-card-images-section]");
      await section.waitFor({ state: "visible" });
      assert.deepEqual(await page.locator("[data-card-images] li span").allTextContents(), ["A dashboard screenshot", "Concept 2", "Concept 3"]);
      await page.waitForFunction(() => /Your image|could not be shown/.test(document.querySelector("[data-image-status]").textContent));
      assert.equal(await page.locator("[data-image-status]").textContent(), "Your image", `${where}: the card shows the first image`);
      assert.deepEqual(errors, [], `${where}: no page errors`);

      // A reload restores the saved brief's images into the box (the box is ready before restoration).
      await page.reload();
      await page.locator("[data-bounty-image-list] .bounty-image-item").first().waitFor();
      assert.equal(await page.locator("[data-bounty-image-list] .bounty-image-item").count(), 3, `${where}: images survive a reload`);
      assert.equal(await page.locator("[data-bounty-image-alt]").first().inputValue(), "A dashboard screenshot");
      // Removing every image keeps the list empty, even though the prepared draft had images.
      for (let left = 3; left > 0; left -= 1) await page.locator("[data-bounty-image-list] .bounty-image-item button").first().click();
      await page.waitForTimeout(200);
      assert.equal(await page.locator("[data-bounty-image-list] .bounty-image-item").count(), 0, `${where}: removed images do not come back`);
      await page.reload();
      await page.locator("[data-bounty-images]").waitFor();
      await page.waitForTimeout(300);
      assert.equal(await page.locator("[data-bounty-image-list] .bounty-image-item").count(), 0, `${where}: an emptied list stays empty after a reload`);

      // Spanish labels.
      await page.goto(`${origin}/post.html?mode=manual&lang=es`);
      await page.waitForFunction(() => document.documentElement.lang === "es");
      assert.equal(await page.locator("#bounty-images-label").textContent(), "Imágenes (opcional)");
      assert.equal(await page.locator("[data-bounty-image-add]").textContent(), "Agregar imagen");
      await context.close();
    }
    // Off by default: the box stays hidden, nothing can be added, and a staged draft carries no images.
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
      await mockApi(context, origin, { failNext: [] });
      const page = await context.newPage();
      await page.goto(`${origin}/post.html?mode=manual`);
      await page.waitForFunction(() => window.AgentBountiesImages && window.AgentBountiesComposer);
      assert.equal(await page.locator("[data-bounty-images]").isHidden(), true, "images off: the box is hidden");
      assert.equal(await page.evaluate(() => typeof window.AgentBountiesImages.current), "undefined", "images off: nothing can be read from the box");
      assert.equal(await page.evaluate(() => window.AgentBountiesImages.enabled()), false);
      // A draft saved earlier with a ChatGPT image (now no longer served) resumes with the standard visual.
      const legacy = { title: "New logo", goal: "Design a logo", acceptance_criteria: ["Two concepts"], solver_reward_usdc: "18.00", verifier_reward_usdc: "2.00",
        task_window_days: 5, review_mode: "creator", delivery_deadline: new Date(Date.now() + 3 * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z"), discovery_source: "Platform form (no AI)",
        image_required: true,
        image: { source: "chatgpt_user_generated", asset_url: `https://api.agentizable.ai/v1/public/bounty-images/${"a".repeat(64)}`, sha256: "a".repeat(64),
          mime_type: "image/png", prompt: "A green release checklist.", alt_text: "A green release checklist." } };
      await page.waitForFunction(() => window.AgentBountiesComposer?.stage);
      const staged = await page.evaluate((value) => window.AgentBountiesComposer.stage(value).then(() => "staged", (error) => error.message), legacy);
      assert.equal(staged, "staged", "images off: a legacy ChatGPT-image draft still stages");
      // The card must finish with the standard visual: loading the unserved image would leave it stuck.
      await page.waitForFunction(() => /fallback visual|AI-prepared draft visual/i.test(document.querySelector("[data-image-status]")?.textContent || ""), null, { timeout: 8000 })
        .catch(() => {});
      assert.match(await page.locator("[data-image-status]").textContent(), /fallback visual|AI-prepared draft visual/i, "images off: the legacy draft uses the standard visual");
      await context.close();
    }
    // An approved saved draft that still carries images (from before images were turned off) loses its
    // approval on reload: the saved draft and brief are rewritten without images and the person approves
    // the image-free card again. A recorded wallet request keeps its exact terms and must be reconciled.
    const sha = "b".repeat(64), asset = `https://api.agentizable.ai/v1/public/bounty-images/${sha}`;
    const formats = {
      chatgpt: { draft: { image_required: true, image: { source: "chatgpt_user_generated", asset_url: asset, sha256: sha, mime_type: "image/png",
        prompt: "A blue launch checklist.", alt_text: "A blue launch checklist." } }, brief: {} },
      uploaded: { draft: { images: [{ source: "creator_upload", alt_text: "Floor plan", asset_url: asset, sha256: sha, mime_type: "image/png" }] },
        brief: { images: [{ source: "creator_upload", alt_text: "Floor plan", asset_url: asset, sha256: sha, mime_type: "image/png" }] } },
    };
    for (const [format, extra] of Object.entries(formats)) for (const recorded of [false, true]) {
      const where = `${format}${recorded ? " with a recorded wallet request" : ""}`;
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      // Images on for the first visit only: the draft is staged and approved with them, then they are turned off.
      await context.addInitScript(() => { window.AgentBountiesImagesEnabled = sessionStorage.getItem("test.images-on") === "1"; });
      await mockApi(context, origin, { failNext: [] });
      const page = await context.newPage();
      await page.goto(`${origin}/post.html?mode=manual`);
      await page.evaluate(() => sessionStorage.setItem("test.images-on", "1"));
      await page.reload();
      await page.waitForFunction(() => window.AgentBountiesComposer?.stage && window.AgentBountiesPostingSession);
      const staged = await page.evaluate(async ({ extra, recorded }) => {
        const deadline = new Date(Date.now() + 3 * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
        await window.AgentBountiesComposer.stage({ title: "Launch plan", goal: "Plan the launch", acceptance_criteria: ["A dated checklist"],
          solver_reward_usdc: "18.00", verifier_reward_usdc: "2.00", task_window_days: 3, review_mode: "creator", delivery_deadline: deadline,
          discovery_source: "Platform form (no AI)", ...extra.draft });
        const client = window.AgentBountiesWorkflow.createClient(window);
        const current = client.load();
        if (Object.keys(extra.brief).length) client.save({ ...current, brief: { ...current.brief, ...extra.brief } });
        const session = window.AgentBountiesPostingSession, saved = client.load();
        const hash = await session.digest(window, session.envelope(saved));
        sessionStorage.setItem("agent-bounties.posting-approval.v1", JSON.stringify({ owner: null, operation_id: saved.id, hash,
          reviewed_terms: session.envelope(saved), approved_at: new Date().toISOString() }));
        if (recorded) sessionStorage.setItem("agent-bounties.posting-operation.v1", JSON.stringify({ phase: "sending", bounty_id: `0x${"c".repeat(64)}` }));
        sessionStorage.removeItem("test.images-on");
        return { image: Boolean(saved.draft.image), images: saved.draft.images?.length || 0, approved: await session.create(window).approved() };
      }, { extra, recorded });
      assert.ok(staged.image || staged.images, `${where}: staged with its image (${JSON.stringify(staged)})`);
      assert.equal(staged.approved, true, `${where}: approved with images on`);
      const before = await page.evaluate(() => sessionStorage.getItem("agent-bounties.posting-approval.v1"));
      await page.reload();
      // The account service is unavailable in this harness; the saved draft is restored regardless.
      await page.waitForFunction(() => { const r = window.AgentBountiesComposer?.review?.(); return r && (r.status === "staged" || r.blocker); }, null, { timeout: 8000 });
      await page.waitForTimeout(300);
      const review = await page.evaluate(() => window.AgentBountiesComposer.review());
      const saved = await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load());
      const approval = await page.evaluate(() => sessionStorage.getItem("agent-bounties.posting-approval.v1"));
      assert.equal(review.funding_ready, false, `${where}: funding waits`);
      if (recorded) {
        // Nothing is rewritten: the recorded request's terms stay exact, and reconciling comes first.
        assert.equal(review.next_required_action, "reconcile_wallet_operation", where);
        assert.match(review.blocker || "", /Reconcile that request/, where);
        assert.equal(approval, before, `${where}: the recorded terms' approval is kept for reconciliation`);
        assert.ok(saved.draft.image || saved.draft.images?.length, `${where}: the saved draft keeps its exact terms`);
      } else {
        assert.equal(review.explicitly_approved, false, `${where}: the image-bearing approval does not carry over`);
        assert.equal(approval, null, `${where}: the earlier approval is withdrawn`);
        for (const field of ["image", "image_required", "images"]) assert.equal(field in saved.draft, false, `${where}: draft.${field} removed`);
        assert.equal("images" in (saved.brief || {}), false, `${where}: brief images removed`);
        assert.equal(review.next_required_action === "approve_terms" || review.next_required_action === "sign_in", true, `${where}: ${review.next_required_action}`);
        // The withdrawn approval is kept as "previous", so the card can show what changed since it was approved.
        const previous = await page.evaluate(() => JSON.parse(sessionStorage.getItem("agent-bounties.posting-approval.v1.previous") || "null"));
        assert.ok(previous?.reviewed_terms?.draft?.image || previous?.reviewed_terms?.draft?.images?.length, `${where}: the earlier terms remain for comparison`);
      }
      await context.close();
    }
    console.log("bounty images browser checks passed");
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
