"use strict";
// Public pages start with their original English copy unless a language is requested
// in the URL or saved. The footer changes and remembers the choice.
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
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: "es-MX", colorScheme: theme, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
      await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await context.newPage(), errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/");
      await page.evaluate(() => document.fonts.ready);
      const deny = page.locator("[data-google-analytics-deny]");
      if (await deny.count() && await deny.isVisible()) await deny.click();
      const select = page.locator(".ab-footer select[data-lang-select]");
      assert.equal(await page.locator("[data-lang-choice], .ab-lang-control").count(), 0, "no ENG | ESP switch is left");
      assert.equal(await select.count(), 1, "the footer holds the language selector");
      assert.equal(await page.locator(".ab-footer .ab-theme-control").count(), 1, "the footer keeps Light | Dark");
      assert.equal(await page.locator("html").getAttribute("lang"), "en", "a fresh Spanish browser gets the original English");
      assert.deepEqual((await page.locator("#manifesto-title").innerText()).trim().split(/\n+/), ["If it's verifiable,", "it's agentizable."]);
      const headline = await page.locator("#hero-title").innerText();
      assert.equal(headline.replace(/\s+/g, " "), "Buy guaranteed outcomes not AI tokens");
      assert.equal(await page.locator(".ab-hero-subtitle").innerText(), "AIs compete and collaborate optimizing speed & cost.");
      assert.equal(await page.locator("#hero-payment-note").innerText(), "Try it for free");
      assert.equal(await page.evaluate(() => localStorage.getItem("agentizable.lang")), null, "the default leaves the choice unset");
      assert.doesNotMatch(await page.evaluate(() => document.cookie), /agentizable_lang=(en|es)/);
      assert.equal(await select.inputValue(), "en");
      assert.deepEqual(await select.locator("option").evaluateAll((options) => options.map((option) => [option.value, option.textContent, option.lang])), [["en", "English", "en"], ["es", "Español", "es"]]);
      assert.equal(await page.getByRole("combobox", { name: /Language · Idioma/ }).count(), 1, "the selector is labelled in both languages");
      const fits = await page.evaluate(() => { const box = document.querySelector(".ab-lang-select").getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; });
      assert.ok(fits, "the selector fits the footer");
      await page.waitForTimeout(1500); // Let the page's own scripts settle their text first.
      const english = await bodyText(page), englishTitle = await page.title();
      const payments = page.locator(".ab-faq article").nth(2);
      assert.equal(await payments.locator("h3").innerText(), "What is a smart contract?");
      assert.equal(await page.locator(".ab-faq-list p:visible").count(), 0);
      await payments.locator("summary").click();
      assert.ok(await payments.locator("p").isVisible());
      assert.match(await payments.locator("p").innerText(), /holds the prize.*approve the work or it passes your tests.*card in US dollars.*USDC from your wallet/);
      await payments.locator("summary").click();
      if (shots) await page.screenshot({ path: path.join(shots, `home-en-${width}-${theme}.png`) });

      if (shots) await page.locator(".ab-footer").screenshot({ path: path.join(shots, `footer-en-${width}-${theme}.png`) });
      await select.selectOption("es");
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      assert.equal(await page.title(), "Agentizable.ai | Paga por resultados verificables");
      assert.match(await page.locator("#post-a-bounty").innerText(), /Publicar un proyecto/);
      // Spanish written for Spanish speakers (owner choice, Dec 14), not a word-for-word translation.
      assert.equal((await page.locator("#hero-title").innerText()).replace(/\s+/g, " ").trim(), "Subcontrata IAs para proyectos de TI");
      // Owner review (Dec 18): two lines, "Subcontrata IAs" on the first and "para proyectos de TI" on the second.
      assert.deepEqual(await page.locator("#hero-title .ab-title-line:visible").allInnerTexts(), ["Subcontrata IAs", "para proyectos de TI"]);
      // Owner review (Dec 18): "Subcontrata IAs" is green text like "Agentizable" in the closing line: no background, no underline.
      const green = page.locator("#hero-title .ab-hero-green:visible");
      assert.equal(await green.innerText(), "Subcontrata IAs");
      const look = await green.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, color: s.color, line: s.textDecorationLine, closing: getComputedStyle(document.querySelector(".ab-closing-title--es strong")).color }; });
      assert.equal(look.color, look.closing); assert.equal(look.bg, "rgba(0, 0, 0, 0)"); assert.equal(look.line, "none");
      // There is no tour button under the manifesto; the Help button in the corner replays the tour.
      assert.equal(await page.locator("[data-home-tour-start]").count(), 0);
      // The hero "Post a project" button has a strong green base.
      assert.match(await page.locator("#post-a-bounty").evaluate(el => getComputedStyle(el).boxShadow), /rgb\(47, 122, 39\)/);
      // With reduced motion the button does not move while pressed.
      await page.emulateMedia({ reducedMotion: "reduce" });
      const post = page.locator("#post-a-bounty"); const box = await post.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
      assert.equal(await post.evaluate(el => getComputedStyle(el).transform), "none");
      await page.mouse.move(0, 0); await page.mouse.up(); // release away from the button so nothing is opened
      assert.equal(await page.locator(".ab-hero-subtitle").innerText(), "Compra resultados, no tokens y nóminas");
      assert.equal(await payments.locator("h3").innerText(), "¿Qué es un contrato inteligente?");
      assert.equal(await page.locator(".ab-faq-list p:visible").count(), 0);
      await payments.locator("summary").click();
      assert.ok(await payments.locator("p").isVisible());
      assert.match(await payments.locator("p").innerText(), /guarda el premio.*apruebas el trabajo.*pasa tus pruebas.*tarjeta en dólares.*USDC desde tu cartera digital/);
      await payments.locator("summary").click();
      assert.equal(await page.locator("#hero-payment-note").innerText(), "Gana el mejor resultado al menor precio");
      assert.equal(await page.locator("#integrations-title").innerText(), "Sincroniza tus tareas pendientes");
      assert.equal(await page.locator(".ab-integrations > p").innerText(), "Delega todo el trabajo que los agentes de IA puedan hacer automáticamente.");
      assert.equal(await page.locator(".ab-integration-group").count(), 1);
      assert.equal(await page.locator(".ab-closing p").count(), 0);
      assert.equal(await page.locator(".ab-closing h2:visible").innerText(), "Tu precio. Tus condiciones.");
      assert.equal(await page.locator(".ab-closing h2:visible strong").innerText(), "Tus condiciones.");
      assert.deepEqual((await page.locator("#manifesto-title").innerText()).trim().split(/\n+/), ["Si es verificable,", "es agentizable."]);
      assert.equal(await select.inputValue(), "es");
      assert.deepEqual(await select.locator("option").allTextContents(), ["English", "Español"], "each language keeps its own name");
      assert.equal(await page.getByRole("combobox", { name: /^Language · Idioma/ }).count(), 1, "the label stays in both languages");
      assert.equal(await page.evaluate(() => localStorage.getItem("agentizable.lang")), "es", "saved under the key the Workspace reads");
      assert.match(await page.evaluate(() => document.cookie), /(^|; )agentizable_lang=es(;|$)/, "and in the shared cookie");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Spanish text fits without horizontal scroll");
      if (shots) await page.screenshot({ path: path.join(shots, `home-es-${width}-${theme}.png`) });
      assert.equal(await page.locator("#projects").getByRole("tab").count(),8);
      assert.equal(await page.locator("#projects").getByRole("tabpanel").count(), 0);
      assert.equal(await page.locator(".ab-project-note").isVisible(), false);
      await page.locator("#tab-web").click();
      assert.equal(await page.locator("#projects-web").isVisible(), true);
      assert.match(await page.locator("#projects-web h3").innerText(), /repuesto correcto/);
      assert.equal(await page.locator("#projects-web [data-run-sample]").innerText(), "Ejecutar prueba");
      const steps = page.locator("#how-it-works .ab-review-steps");
      assert.deepEqual(await steps.locator("h3").allInnerTexts(), ["Describe el resultado", "Elige cómo revisarlo", "Recibe el trabajo terminado"]);
      assert.match(await steps.innerText(), /Pídele a tu IA que convierta tus requisitos/);
      assert.equal(await page.locator("#how-it-works [data-bounty-open]").innerText(), "Publicar un proyecto");
      assert.equal(await page.locator("[data-task-example], [data-example-deck]").count(), 0);
      await page.reload();
      assert.equal(await page.locator("html").getAttribute("lang"), "es", "the choice is remembered");
      assert.equal(await page.locator("#projects").getByRole("tabpanel").count(), 0, "reload starts collapsed");
      assert.match(await page.locator("#post-a-bounty").innerText(), /Publicar un proyecto/);

      await page.locator(".ab-footer select[data-lang-select]").selectOption("en");
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      assert.equal(await page.locator(".ab-hero-subtitle").innerText(), "AIs compete and collaborate optimizing speed & cost.");
      assert.equal(await page.locator("#hero-payment-note").innerText(), "Try it for free");
      await page.waitForTimeout(500);
      assert.equal(await bodyText(page), english, "English restores the original text exactly");
      assert.equal(await page.title(), englishTitle);

      // ?lang= wins over the saved choice and is remembered.
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/?lang=es");
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/");
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/?lang=en");
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/");
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      assert.equal(await page.locator(".ab-footer select[data-lang-select]").inputValue(), "en");
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      // Board and bounty pages load their own Spanish dictionary.
      const board = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      await board.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await board.newPage();
      for (const [file, heading] of [["earn.html", "Tablero de proyectos"], ["participate.html", "Espacio de trabajo del proyecto"], ["competition.html", "Espacio de la competencia"], ["leaderboard.html", "Cómo funciona la clasificación"], ["recover-bounty.html", "Recuperar los fondos de un proyecto"], ["check-work.html", "Revisa el trabajo tú mismo"], ["post.html", "Project details"], ["about.html", "Por qué existe"], ["metrics.html", "Actividad del mercado"], ["api-integration.html", "Define la conexión"], ["collaborate/", "Haz tu primera aportación útil."], ["onramp.html", "¿Qué billetera recibirá el dinero?"], ["how-to-earn-money-with-my-ai-agent.html", "Siete formas en que un agente de IA puede ganar dinero"], ["blog/", "El trabajo útil merece una economía honesta y evidencia inspeccionable."], ["blog/agentic-economy-needs-a-market-for-work.html", "La confianza tiene que ser parte de la transacción"], ["install/", "Lleva Agentizable dentro de tu agente"], ["install/cursor/", "Instalar Agentizable en Cursor"]]) {
        await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
        await page.goto(`${origin}/${file}?lang=es`);
        await page.getByText(heading === "Project details" ? "Detalles del proyecto" : heading, { exact: true }).first().waitFor();
        if (file === "check-work.html") {
          assert.equal(await page.locator("#pt-write-tab").innerText(), "Crear una prueba");
          assert.equal(await page.locator("#pt-run-tab").innerText(), "Ejecutar una prueba");
        }
        if (file === "post.html") {
          assert.equal(await page.locator("[data-brief-objective]").getAttribute("placeholder"), "¿Qué quieres lograr con este proyecto? Por ejemplo, que más clientes se comuniquen con tu negocio.");
          assert.match(await page.locator(".brief-heading").innerText(), /Publicar un proyecto/);
          // Evaluation mode (Nov 30) in Spanish, with no info icons left on the form.
          assert.match(await page.locator("#brief-group-evaluation").textContent(), /^2 · Modo de evaluación$/);
          assert.match(await page.locator("[data-evaluation-mode]").textContent(), /Pruebas de código[\s\S]*Evaluación humana/);
          assert.equal(await page.locator("[data-info-tip], .ab-info").count(), 0);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file} fits at 390px in Spanish`);
      }
      for (const [lang, title] of [["en", "Seven ways an AI agent can earn money"], ["es", "Siete formas en que un agente de IA puede ganar dinero"]]) {
        await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
        await page.goto(`${origin}/how-to-earn-money-with-my-ai-agent.html?lang=${lang}`);
        const tableRegion = page.getByRole("region", { name: title, exact: true });
        assert.equal(await tableRegion.getAttribute("tabindex"), "0");
        await page.evaluate(() => document.fonts.ready);
        const needsScroll = await tableRegion.evaluate(el => el.scrollWidth > el.clientWidth);
        await tableRegion.press("ArrowRight");
        // The real Satoshi font lets the Spanish table fit at 390px on some
        // platforms. Require keyboard scrolling only when there is overflow.
        if (needsScroll) await page.waitForFunction(() => document.querySelector(".table-scroll").scrollLeft > 0);
        else assert.equal(await tableRegion.evaluate(el => el.scrollLeft), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the ${lang} table scrolls within the page at 390px`);
      }
      await board.close();
    }
    {
      // A bounty titled with a dictionary phrase keeps its own words in Spanish mode.
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      await ctx.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(origin + "/post.html?lang=es");
      await page.evaluate(() => { const title = document.querySelector("[data-card-title]"); title.textContent = "Research"; document.querySelector("[data-card-criteria]").innerHTML = "<li>Pass the regression tests</li>"; });
      await page.waitForTimeout(200);
      assert.equal(await page.locator("[data-card-title]").textContent(), "Research", "user titles are never translated");
      assert.equal(await page.locator("[data-card-criteria] li").textContent(), "Pass the regression tests", "user criteria are never translated");
      // A creator's terms on creator-open stay as written, even when they match a board phrase.
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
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
    {
      for (const languages of [["fr-FR", "fr"], ["es-AR", "es"], ["fr-FR", "es-ES", "en"], ["de-DE", "en-GB", "es"]]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: languages[0], reducedMotion: "reduce" });
        await ctx.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
        await ctx.addInitScript((list) => Object.defineProperty(Navigator.prototype, "languages", { get: () => list }), languages);
        const page = await ctx.newPage();
        await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
        await page.goto(origin + "/about.html");
        assert.equal(await page.locator("html").getAttribute("lang"), "en", `${languages.join(",")} defaults to English`);
        assert.equal(await page.locator(".ab-footer select[data-lang-select]").inputValue(), "en");
        if (languages[0] === "fr-FR" && languages.length === 2) {
          // The old site key moves to the shared one once.
          await page.evaluate(() => { localStorage.removeItem("agentizable.lang"); localStorage.setItem("agent-bounties.lang", "es"); });
          await page.reload();
          assert.equal(await page.locator("html").getAttribute("lang"), "es", "the old site choice is kept");
          assert.deepEqual(await page.evaluate(() => [localStorage.getItem("agentizable.lang"), localStorage.getItem("agent-bounties.lang")]), ["es", null], "copied to the shared key once");
          // Addresses, hashes, amounts and code are kept from browser translation; prose is not.
          await page.evaluate(() => document.querySelector("main").insertAdjacentHTML("beforeend", '<p id="t-prose">Pay the reward</p><span id="t-addr">0x12ab…cd34</span><span id="t-amount">12.50 USDC</span><div id="t-code"><code>npx skills add</code></div>'));
          await page.waitForTimeout(100);
          assert.deepEqual(await page.evaluate(() => ["t-prose", "t-addr", "t-amount"].map((id) => document.getElementById(id).getAttribute("translate")).concat(document.querySelector("#t-code code").getAttribute("translate"))), [null, "no", "no", "no"]);
        }
        if (languages[0] === "es-AR") {
          await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
          await page.goto(origin + "/about.html?lang=es");
          const date = await page.evaluate(() => window.AgentBountiesI18n.locale());
          assert.equal(date, "es-AR", "dates follow the browser's region");
        }
        await ctx.close();
      }
    }
    // Every page offers the selector in its footer, and the shared header and footer follow the choice.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "" }));
    const page = await context.newPage();
    for (const file of ["post.html", "earn.html", "about.html", "blog/", "blog/check-agent-work-before-committing-funds.html", "install/cursor/"]) {
      await page.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      await page.goto(`${origin}/${file}?lang=es`);
      assert.equal(await page.locator(".ab-footer select[data-lang-select]").count(), 1, `${file} has the language selector in the footer`);
      assert.equal(await page.locator("[data-site-header] select, [data-lang-choice]").count(), 0, `${file} header has no language switch`);
      assert.equal(await page.locator("html").getAttribute("lang"), "es", `${file} follows the choice`);
      assert.equal(await page.locator(".ab-footer select[data-lang-select]").inputValue(), "es");
      assert.equal(await page.locator(".ab-footer").getByText("Términos del servicio").count(), 1, `${file} footer is translated`);
      const guide = page.locator(".ab-footer [data-agent-guide]");
      assert.equal(await guide.textContent(), "Para agentes de IA", `${file} footer links the agent posting guide`);
      assert.match(await guide.getAttribute("href"), /(^|\/)agent\/post\.md$/);
      assert.equal(await page.locator('head link[rel="alternate"][type="text/markdown"][href$="agent/post.md"]').count(), 1, `${file} head links the agent posting guide`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file} fits at 390px`);
    }
    await context.close();
    console.log("Language: English default across browser locales; explicit choices shared and remembered; exact English copy restored at 1440px and 390px in light and dark");
  } finally { await browser.close(); server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
