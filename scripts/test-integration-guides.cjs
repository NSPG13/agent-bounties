"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf", ".webp": "image/webp" };
const server = http.createServer((req,res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, {"Content-Type":mime[path.extname(file)] || "application/octet-stream"});
  res.end(fs.readFileSync(file));
});
const live = process.argv.includes("--live");
async function main() {
  if (!live) await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const origin = live ? "https://agentizable.ai" : "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  try {
    for (const [width, lang] of [[1440,"en"],[390,"es"],[320,"en"],[820,"es"]]) {
      const ctx = await browser.newContext({ viewport:{ width,height:900 }, reducedMotion:"reduce", serviceWorkers:"block", hasTouch:width<500 });
      const requests=[];
      await ctx.route("**/*", route => {
        const req=route.request(), url=new URL(req.url());
        if (url.origin !== origin || req.method() !== "GET" || url.pathname.startsWith("/cdn-cgi/") || req.resourceType() === "media") return route.abort();
        requests.push(url.href);
        return route.continue();
      });
      await ctx.addInitScript(() => {
        localStorage.setItem("agentizable.tour.home.v2","dismissed");
        Object.defineProperty(navigator, "clipboard", { value:{
          writeText: async value => { if (window.refuseCopy) throw Error(); window.planCopy = value; }
        }});
      });
      const p=await ctx.newPage(), errors=[];
      p.on("pageerror",e=>errors.push(e.message));
      p.setDefaultTimeout(9000);
      for(const name of ["github","jira","linear","slack"]) {
        await p.goto(origin + "/?lang=" + lang, {waitUntil:"domcontentloaded"});
        const link=p.locator('.ab-integration-grid a[href$="#'+name+'"]');
        const logo=link.locator("img");
        if(width<500)await logo.tap();else await logo.click();
        await p.waitForURL(url=>url.hash==="#"+name && /\/integrations(\.html)?$/.test(url.pathname));
        await p.waitForFunction(lang=>document.documentElement.lang===lang && document.querySelector(".tools [aria-current]"),lang);
        assert.equal(await p.locator("[data-source]:visible").count(),1);
        assert.equal(await p.locator("[data-source]:visible").getAttribute("data-source"),name);
        assert.equal(await p.locator(".instructions h3:visible").count(),3);
        assert.ok((await p.locator("#request-setup").getAttribute("href")).toLowerCase().includes(name));
        assert.equal(await p.locator("#request-setup").evaluate(el=>el.protocol),"mailto:");
        assert.ok(await p.locator(".tools [aria-current] img").evaluate(el=>el.complete && el.naturalWidth>0));
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        assert.match(await p.locator(".instructions h2").innerText(),lang==="es"?/Configuración/:/Set up/);
        assert.ok(await p.locator("#copy-plan").isDisabled());
        assert.doesNotMatch(await p.locator("body").innerText(),/\bbount(?:y|ies)\b/i);
      }
      const fill=(id,value)=>p.locator("#"+id).fill(value);
      const amount=async id=>(await p.locator("#"+id).textContent()).replace(/^USD\s+/,"$");
      await p.click("#example");
      assert.equal(await amount("ceiling"),"$240.00");
      assert.equal(await amount("available"),"$280.00");
      assert.equal(await amount("internal"),"$420.00");
      await p.locator(".tools a#jira").click();
      await p.waitForFunction(()=>document.querySelector("[data-source=jira]").hidden===false);
      assert.equal(await amount("ceiling"),"$240.00");
      await p.click("#copy-plan");
      const plan=await p.evaluate(()=>window.planCopy);
      assert.match(plan,/Jira/);
      assert.ok(!plan.includes("Slack") && plan.includes("240.00"));
      for (const term of (lang==="es"?["tarea","entregable","tokens","suscripciones","aprobación"]:["task","deliverable","tokens","subscriptions","approval"])) assert.ok(plan.includes(term));
      if (process.env.GUIDE_SHOTS) {
        await p.evaluate(()=>window.scrollTo(0,0));
        await p.screenshot({path:path.join(process.env.GUIDE_SHOTS,"guide-"+width+".png"),fullPage:true});
      }
      await fill("used","10");
      assert.equal(await amount("ceiling"),"$379.99");
      for (const bad of ["-1","4,000","1.009","1e3","1000000","NaN","","0"]) {
        await fill("monthly",bad);
        assert.ok(await p.locator("#copy-plan").isDisabled());
        assert.equal(await p.locator("#review-plan textarea").inputValue(),"");
      }
      await fill("monthly","900");
      await fill("overhead","420");
      assert.equal(await amount("ceiling"),"$0.00");
      assert.ok(await p.locator("#copy-plan").isDisabled());
      await fill("overhead","0,35");await fill("rate","0.40");await fill("extra","0");
      assert.equal(await amount("ceiling"),"$2.84");
      await p.evaluate(()=>{window.refuseCopy=true;});
      await p.click("#copy-plan");
      assert.ok(await p.locator("#review-plan textarea").isVisible());
      await p.locator(".ab-footer select[data-lang-select]").selectOption(lang==="es"?"en":"es");
      assert.match(await p.locator("#review-plan textarea").inputValue(), lang==="es"?/Wait for my approval/:/Espera mi aprobación/);
      await p.click("#clear");
      assert.equal(await amount("ceiling"),"—");
      assert.equal(await p.locator("#review-plan textarea").inputValue(),"");
      assert.ok(!requests.some(r=>r.includes("379.99") || r.includes("240.00")));
      assert.deepEqual(errors,[]);
      await ctx.close();
      console.log("PASS",width,lang,"four logo links, setup, monthly limit, in-house comparison, AI brief, language and clipboard fallback");
    }
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
