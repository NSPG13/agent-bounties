"use strict";
// Isolated browser fixtures. No project, wallet or network writes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const { item, opportunity, contract } = require("./fixtures/funded-bounty.cjs");
const site = path.resolve(__dirname, "../site");
const origin = "http://localhost:7831";
const shots = process.env.PROJECT_GARDEN_SHOTS;
const inventory = [
  opportunity,
  { ...opportunity, title: "Combine four supplier catalogs in one spreadsheet", goal: "Match part numbers, prices and stock without duplicates.", categories: ["Data"] },
  { ...opportunity, title: "Translate a technical manual for support", goal: "Use the approved glossary for every term in the guide.", categories: ["Documents"] },
].map((row, index) => {
  const id = "0x" + String(index + 1).repeat(40);
  return { ...row, source_id: id, opportunity_id: "canonical:base-mainnet:" + id, competition_mode: "exclusive_claim", deadline: "2099-01-01T00:00:00Z" };
});
const project = structuredClone(item);
project.terms.document.benchmark = { checks: [
  { rule: { checker: "contents_v1", paths: ["collector.step", "assembly.pdf"] } },
  { rule: { checker: "published_tests_v1", benchmark_files: { "check.cjs": "fixture" } } },
] };
project.events.push({ ...item.events[0], kind: "bounty_settled", bounty_id: "unrelated" });

async function routeFixture(route) {
  const url = new URL(route.request().url());
  const identity = url.searchParams.get("opportunity_id");
  if (url.pathname === "/v1/opportunities" && identity) return route.fulfill({ json: {
    schema_version: "agent-bounties/opportunity-projection-v1", network: "base-mainnet", applied_view: "recent",
    degraded: false, coverage: "complete", coverage_scope: "canonical_identity", requested_opportunity_id: identity, has_more: false,
    source_statuses: [{ source_type: "canonical_base", available: true, coverage: "complete", item_count: 1,
      protocol_statuses: [{ protocol: "autonomous-v1", coverage: "complete", item_count: 1, error: null }] }],
    items: [inventory[0]],
  } });
  if (url.pathname === "/v1/opportunities") return route.fulfill({ json: {
    schema_version: "agent-bounties/opportunity-projection-v1", network: "base-mainnet", applied_view: "ready_to_earn",
    degraded: false, source_statuses: [{ source_type: "canonical_base", available: true }], items: inventory,
  } });
  if (url.pathname === "/v1/base/autonomous-bounties/feed") return route.fulfill({ json: [project] });
  if (url.origin !== origin) return route.abort();
  const file = path.resolve(site, "." + url.pathname);
  if (file.startsWith(site + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
  return route.fulfill({ status: 404, body: "" });
}

async function check(page, name, lang, theme) {
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 640, 768, 800, 801, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 960 });
    const key = [name, lang, theme, width].join("-");
    const metrics = await page.evaluate(() => {
      const main = document.querySelector("main");
      const box = selector => main.querySelector(selector)?.getBoundingClientRect();
      const bounds = [...main.querySelectorAll(".opportunity-row,.garden-project-link,.workspace-facts,.workspace-content,.market-toolbar,.market-button:not([hidden])")]
        .filter(el => el.getClientRects().length).every(el => {
          const rect = el.getBoundingClientRect();
          return rect.left >= -1 && rect.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
        });
      function luminance(color) {
        const [r, g, b] = color.match(/[0-9.]+/g).map(Number).map(x => x / 255)
          .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const lowContrast = [];
      for (const el of main.querySelectorAll("*")) {
        if (!el.getClientRects().length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
        let surface = el;
        while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)" && !surface.matches(".garden-hero")) {
          surface = surface.parentElement;
        }
        // Worst case for the hero gradient: its most transparent stop over white.
        const bg = surface.matches(".garden-hero") ? "rgb(72,81,76)" : getComputedStyle(surface).backgroundColor;
        const ratio = (luminance(getComputedStyle(el).color) + 0.05) / (luminance(bg) + 0.05);
        if (Math.max(ratio, 1 / ratio) < 4.5) lowContrast.push([el.tagName, el.className, bg, getComputedStyle(el).color]);
      }
      const first = main.querySelector(".opportunity-row, .workspace-facts");
      const css = getComputedStyle(first);
      const panel = box(".workspace-facts"), content = box(".workspace-content");
      return {
        theme: document.documentElement.dataset.theme, lang: document.documentElement.lang,
        width: document.documentElement.scrollWidth, bounds, lowContrast, bg: getComputedStyle(main).backgroundColor,
        gold: css.borderColor, even: css.borderTopWidth === css.borderBottomWidth && css.borderLeftWidth === css.borderRightWidth,
        arch: parseFloat(css.borderTopLeftRadius) > 90,
        order: !panel || (innerWidth <= 800 ? panel.bottom <= content.top : panel.left >= content.right - 1),
      };
    });
    if (shots && [390, 1440].includes(width)) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ fullPage: true, path: path.join(shots, key + ".png") });
    }
    assert.deepEqual(metrics.lowContrast, [], key + JSON.stringify(metrics.lowContrast));
    assert.equal(metrics.theme, theme); assert.equal(metrics.lang, lang);
    assert.equal(metrics.bg, theme === "light" ? "rgb(243, 239, 226)" : "rgb(12, 22, 16)");
    assert.equal(metrics.gold, theme === "light" ? "rgb(168, 130, 58)" : "rgb(201, 162, 90)");
    assert.ok(metrics.width <= width && metrics.bounds && metrics.order && metrics.arch && metrics.even, key + JSON.stringify(metrics));
  }
}
(async () => {
  const browser = await chromium.launch();
  try {
    for (const lang of ["en", "es"]) for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({ colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block" });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", routeFixture);
      await page.goto(origin + "/earn.html?lang=" + lang);
      await page.waitForSelector(".opportunity-row");
      assert.equal(await page.locator(".opportunity-row img").count(), 0);
      await check(page, "board", lang, theme);
      await page.locator('[data-filter-by="kind"][value="competition"]').click();
      assert.equal(await page.locator(".opportunity-row").count(), 0);
      await page.locator('[data-filter-by="kind"][value="direct"]').click();
      assert.equal(await page.locator(".opportunity-row").count(), 3);
      await page.locator("[data-market-search]").fill("catalogs");
      assert.equal(await page.locator(".opportunity-row").count(), 1);
      await page.goto(origin + "/participate.html?bountyContract=" + contract + "&network=base-mainnet&lang=" + lang);
      await page.waitForSelector("[data-work-prepare]:visible");
      await page.waitForSelector("[data-work-category]:visible", { timeout: 4000 });
      assert.equal(await page.locator("[data-work-category]").innerText(), "Design · CAD");
      assert.equal(await page.locator("[data-work-events] li").count(), 2);
      assert.equal(await page.locator("[data-work-criteria]").evaluate(el => el.previousElementSibling.innerText), lang === "es" ? "Hecho cuando" : "Done when");
      assert.deepEqual(await page.locator("[data-work-files] li").allTextContents(), ["collector.step", "assembly.pdf", "check.cjs"]);
      assert.equal(await page.locator("[data-work-title]").textContent(), project.terms.document.title);
      await check(page, "detail", lang, theme);
      const prepare = page.locator("[data-work-prepare]");
      await prepare.hover();
      await page.mouse.down();
      assert.equal(await prepare.evaluate(el => getComputedStyle(el).transform), "none");
      await page.mouse.move(0, 0); await page.mouse.up();
      assert.deepEqual(errors, []);
      await page.close();
      console.log("Project board and details passed", lang, theme);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
