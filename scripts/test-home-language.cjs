"use strict";
// ENG | ESP on the home page: default English, Spanish via the switch or
// ?lang=es, remembered, <html lang> follows, and English restores the original text.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site"), shots = process.env.HOME_LANGUAGE_SHOTS || "";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".mp4": "video/mp4" };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  let file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file)); }
  catch (_) { res.writeHead(404).end(); }
});

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const bodyText = (page) => page.evaluate(() => document.body.innerText);
  try {
    for (const width of [1440, 390]) for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: theme, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
      await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await context.newPage(), errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin + "/");
      await page.evaluate(() => document.fonts.ready);
      const deny = page.locator("[data-google-analytics-deny]");
      if (await deny.count() && await deny.isVisible()) await deny.click();
      const control = page.locator("[data-site-header] .ab-lang-control");
      assert.equal(await page.locator(".ab-footer .ab-lang-control, .ab-footer [data-lang-choice]").count(), 0, "the footer has no language switch");
      assert.equal(await page.locator(".ab-footer .ab-theme-control").count(), 1, "the footer keeps Light | Dark");
      assert.equal(await page.locator("html").getAttribute("lang"), "en", "English by default");
      assert.equal(await control.locator('button[data-lang-choice="en"]').getAttribute("aria-pressed"), "true");
      assert.deepEqual(await control.locator("button").allInnerTexts(), ["ENG", "ESP"]);
      assert.equal(await page.getByRole("button", { name: "English", exact: true }).count(), 1, "ENG is announced as English");
      assert.equal(await page.getByRole("button", { name: "Español", exact: true }).count(), 1, "ESP is announced as Español");
      assert.deepEqual(await control.locator("button").evaluateAll((buttons) => buttons.map((button) => button.lang)), ["en", "es"]);
      assert.ok(await control.isVisible(), "the switch is visible in the header");
      // In the header before Log in: inside the bar, on the buttons' line, overlapping nothing,
      // with the theme pill's format and active state.
      const layout = await page.evaluate(() => {
        const header = document.querySelector("[data-site-header]"), lang = header.querySelector(".ab-lang-control"), theme = document.querySelector(".ab-footer .ab-theme-control");
        const box = (node) => node.getBoundingClientRect(), style = (node) => getComputedStyle(node);
        const pick = (node) => ({ border: style(node).borderTopWidth + " " + style(node).borderTopStyle + " " + style(node).borderTopColor, radius: style(node).borderRadius, color: style(node).color, background: style(node).backgroundColor });
        const pressed = (control, value) => control.querySelector(`button[aria-pressed="${value}"]`);
        const others = [header.querySelector(".ab-site-brand"), ...header.querySelectorAll(".ab-site-nav a")].filter((node) => box(node).width > 0);
        const apart = (a, b) => a.right <= b.left + .5 || b.right <= a.left + .5 || a.bottom <= b.top + .5 || b.bottom <= a.top + .5;
        return { first: lang.parentElement.classList.contains("ab-site-nav") && lang.nextElementSibling === header.querySelector(".ab-site-signin"),
          inside: [lang, ...lang.querySelectorAll("button")].every((node) => box(node).top >= box(header).top && box(node).bottom <= box(header).bottom && box(node).left >= 0 && box(node).right <= innerWidth),
          apart: others.every((node) => apart(box(lang), box(node))), centred: Math.abs((box(lang).top + box(lang).bottom) - (box(header.querySelector(".ab-site-signin")).top + box(header.querySelector(".ab-site-signin")).bottom)) < 2,
          control: [lang, theme].map((node) => { const { color, ...outline } = pick(node); return outline; }), on: [pick(pressed(lang, "true")), pick(pressed(theme, "true"))], off: [pick(pressed(lang, "false")), pick(pressed(theme, "false"))] };
      });
      assert.ok(layout.first, "the language switch comes directly before Log in");
      assert.ok(layout.inside, "the switch fits inside the header bar");
      assert.ok(layout.apart, "the switch overlaps neither the brand nor the Log in and Workspace buttons");
      assert.ok(layout.centred, "the switch is centred on the buttons' line");
      assert.deepEqual(layout.control[0], layout.control[1], "the switch uses the theme pill's outline");
      assert.deepEqual(layout.on[0], layout.on[1], "the active button looks like the theme pill's active button");
      assert.deepEqual(layout.off[0], layout.off[1], "the inactive button looks like the theme pill's inactive button");
      await page.waitForTimeout(1500); // Let the page's own scripts settle their text first.
      const english = await bodyText(page), englishTitle = await page.title();
      if (shots) await page.screenshot({ path: path.join(shots, `home-en-${width}-${theme}.png`) });

      await control.locator('button[data-lang-choice="es"]').click();
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      assert.equal(await page.title(), "Agentizable.ai | Paga por resultados verificables");
      assert.match(await page.locator("#post-a-bounty").innerText(), /Publicar una recompensa/);
      assert.equal(await control.locator('button[data-lang-choice="es"]').getAttribute("aria-pressed"), "true");
      assert.deepEqual(await control.locator("button").allInnerTexts(), ["ENG", "ESP"], "the switch itself is not translated");
      assert.equal(await page.evaluate(() => localStorage.getItem("agent-bounties.lang")), "es");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Spanish text fits without horizontal scroll");
      if (shots) await page.screenshot({ path: path.join(shots, `home-es-${width}-${theme}.png`) });
      // Text the page writes later is translated too.
      await page.locator("[data-deck-next]").click();
      assert.equal(await page.locator("[data-deck-status]").innerText(), "Ejemplo 2 de 3");

      await page.reload();
      assert.equal(await page.locator("html").getAttribute("lang"), "es", "the choice is remembered");
      assert.match(await page.locator("#post-a-bounty").innerText(), /Publicar una recompensa/);

      await page.locator('[data-site-header] .ab-lang-control button[data-lang-choice="en"]').click();
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      assert.equal(await page.locator("[data-missing-ingredient]").innerText(), "More compute", "the hero phrase returns to English at once");
      await page.waitForTimeout(500);
      assert.equal(await bodyText(page), english, "English restores the original text exactly");
      assert.equal(await page.title(), englishTitle);

      // ?lang= wins over the saved choice and is remembered.
      await page.goto(origin + "/?lang=es");
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      await page.goto(origin + "/");
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      await page.goto(origin + "/?lang=en");
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      // With motion, the hero types its phrase in Spanish; switching back shows English at once.
      const motion = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
      await motion.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await motion.newPage();
      await page.goto(origin + "/?lang=es");
      await page.waitForFunction(() => document.querySelector("[data-missing-ingredient]").textContent === "datos privados", null, { timeout: 15000 });
      await page.locator('[data-site-header] .ab-lang-control button[data-lang-choice="en"]').click();
      const english = ["More compute", "private data", "specialized software", "greater intelligence", "more agents", "an Independent verifier", "the right credentials", "influence with X"];
      assert.ok(english.includes(await page.locator("[data-missing-ingredient]").textContent()), "the typed phrase is English right after switching");
      await motion.close();
    }
    {
      // Board and bounty pages load their own Spanish dictionary.
      const board = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      await board.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await board.newPage();
      for (const [file, heading] of [["earn.html", "Tablero de recompensas"], ["participate.html", "Tu espacio de la recompensa"], ["competition.html", "Espacio de la competencia"], ["leaderboard.html", "Cómo funciona la clasificación"], ["recover-bounty.html", "Recuperar los fondos de una recompensa"], ["check-work.html", "Antes de entregar"], ["post.html", "Bounty details"], ["about.html", "Por qué existe"], ["metrics.html", "Actividad del mercado"], ["api-integration.html", "Define la conexión"], ["collaborate/", "Haz tu primera aportación útil."], ["onramp.html", "¿Qué billetera recibirá el dinero?"], ["how-to-earn-money-with-my-ai-agent.html", "Siete formas en que un agente de IA puede ganar dinero"], ["blog/", "El trabajo útil merece una economía honesta y evidencia inspeccionable."], ["blog/agentic-economy-needs-a-market-for-work.html", "La confianza tiene que ser parte de la transacción"], ["install/", "Lleva Agentizable dentro de tu agente"], ["install/cursor/", "Instalar Agentizable en Cursor"]]) {
        await page.goto(`${origin}/${file}?lang=es`);
        await page.getByText(heading === "Bounty details" ? "Detalles de la recompensa" : heading, { exact: true }).first().waitFor();
        if (file === "post.html") {
          assert.equal(await page.locator("[data-brief-objective]").getAttribute("placeholder"), "¿Qué debe lograr esta recompensa? p. ej., que más clientes contacten a mi negocio");
          assert.match(await page.locator(".brief-heading").innerText(), /Publicar una recompensa/);
          // Evaluation mode (Nov 30) in Spanish, with no info icons left on the form.
          assert.match(await page.locator("#brief-group-evaluation").textContent(), /^2 · Modo de evaluación$/);
          assert.match(await page.locator("[data-evaluation-mode]").textContent(), /Pruebas de código[\s\S]*Evaluación humana/);
          assert.equal(await page.locator("[data-info-tip], .ab-info").count(), 0);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file} fits at 390px in Spanish`);
      }
      await board.close();
    }
    {
      // A bounty titled with a dictionary phrase keeps its own words in Spanish mode.
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      await ctx.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await ctx.newPage();
      await page.goto(origin + "/post.html?lang=es");
      await page.evaluate(() => { const title = document.querySelector("[data-card-title]"); title.textContent = "Research"; document.querySelector("[data-card-criteria]").innerHTML = "<li>Pass the regression tests</li>"; });
      await page.waitForTimeout(200);
      assert.equal(await page.locator("[data-card-title]").textContent(), "Research", "user titles are never translated");
      assert.equal(await page.locator("[data-card-criteria] li").textContent(), "Pass the regression tests", "user criteria are never translated");
      // A creator's terms on creator-open stay as written, even when they match a board phrase.
      await page.goto(origin + "/creator-open.html?lang=es");
      await page.evaluate(() => {
        document.querySelector("#open-bounty-title").textContent = "First accepted result wins";
        document.querySelector("#open-goal").textContent = "First accepted result wins";
        document.querySelector("#open-criteria").innerHTML = "<li>First accepted result wins</li>";
      });
      await page.waitForTimeout(200);
      for (const selector of ["#open-bounty-title", "#open-goal", "#open-criteria li"]) {
        assert.equal(await page.locator(selector).textContent(), "First accepted result wins", `${selector} keeps the creator's words`);
      }
      await ctx.close();
    }
    // Every page offers the switch, and the shared header and footer follow the choice.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
    const page = await context.newPage();
    for (const file of ["post.html", "earn.html", "about.html", "blog/", "blog/check-agent-work-before-committing-funds.html"]) {
      await page.goto(`${origin}/${file}?lang=es`);
      const control = page.locator("[data-site-header] .ab-site-nav > .ab-lang-control");
      assert.equal(await control.count(), 1, `${file} has the language switch in the header`);
      assert.equal(await page.locator(".ab-footer [data-lang-choice]").count(), 0, `${file} footer has no language switch`);
      assert.equal(await page.locator("html").getAttribute("lang"), "es", `${file} follows the choice`);
      assert.equal(await page.locator(".ab-footer").getByText("Términos del servicio").count(), 1, `${file} footer is translated`);
      const guide = page.locator(".ab-footer [data-agent-guide]");
      assert.equal(await guide.textContent(), "Para agentes de IA", `${file} footer links the agent posting guide`);
      assert.match(await guide.getAttribute("href"), /(^|\/)agent\/post\.md$/);
      assert.equal(await page.locator('head link[rel="alternate"][type="text/markdown"][href$="agent/post.md"]').count(), 1, `${file} head links the agent posting guide`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file} fits at 390px`);
    }
    await context.close();
    console.log("Language switch: on every page; home fully in Español via switch and ?lang, remembered, html lang, exact English restore at 1440px and 390px, light and dark");
  } finally { await browser.close(); server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
