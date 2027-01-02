"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site"), shots = process.env.GARDEN_HOME_SHOTS;
const mime = { ".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".json":"application/json", ".ttf":"font/ttf", ".woff2":"font/woff2", ".svg":"image/svg+xml", ".webp":"image/webp" };
const server = http.createServer((req,res) => {
  const pathname = new URL(req.url,"http://localhost").pathname;
  const file = path.resolve(site,"."+(pathname === "/" ? "/index.html" : pathname));
  if(!file.startsWith(site+path.sep)) return res.writeHead(403).end();
  try { const bytes=fs.readFileSync(file); res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(bytes); }
  catch { res.writeHead(404).end(); }
});
function luminance(rgb) {
  const values = rgb.slice(0,3).map(v => { v/=255; return v<=.04045?v/12.92:((v+.055)/1.055)**2.4; });
  return values[0]*.2126+values[1]*.7152+values[2]*.0722;
}
function contrast(a,b) { const values=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (values[0]+.05)/(values[1]+.05); }
(async()=>{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const origin=`http://127.0.0.1:${server.address().port}`, browser=await chromium.launch();
  let scenarios=0;
  try {
    for(const width of (process.env.GARDEN_QUICK?[390,1440]:[320,360,390,540,700,768,850,1024,1280,1440,1600,1920])) for(const lang of ["en","es"]) for(const theme of ["light","dark"]) {
      const context=await browser.newContext({viewport:{width,height:900},locale:"en-US",colorScheme:theme,reducedMotion:"reduce"});
      await context.addInitScript(({lang,theme})=>{localStorage.setItem("agentizable.tour.home.v2","dismissed");localStorage.setItem("agentizable.lang",lang);localStorage.setItem("agent-bounties.theme",theme);},{lang,theme});
      await context.route("**/*",route=>{
        const url=new URL(route.request().url());
        if(url.pathname==="/post.html")return route.fulfill({contentType:"text/html",body:"<!doctype html><h1>Posting destination</h1>"});
        if(url.pathname.includes("/auth/session"))return route.fulfill({json:{authenticated:false,providers:{google:true}}});
        if(url.origin!==origin)return route.fulfill({status:503,body:"Isolated garden fixture"});
        return route.continue();
      });
      const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
      await page.goto(origin+"/?lang="+lang);await page.evaluate(()=>document.fonts.ready);
      const deny=page.locator("[data-google-analytics-deny]");if(await deny.isVisible())await deny.click();
      await page.locator("#tab-web").click();
      assert.equal(await page.locator("html").getAttribute("lang"),lang);
      assert.equal(await page.locator("html").getAttribute("data-theme"),theme);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`page overflow ${width}/${lang}/${theme}`);
      const header=await page.locator(".ab-site-header").evaluate(el=>{const brand=el.querySelector(".ab-site-brand").getBoundingClientRect(),nav=el.querySelector("nav").getBoundingClientRect();return {brand:{left:brand.left,right:brand.right,top:brand.top,bottom:brand.bottom},nav:{left:nav.left,right:nav.right,top:nav.top,bottom:nav.bottom}};});
      assert.ok(header.brand.right<=header.nav.left&&header.brand.left>=0&&header.nav.right<=width,"header has one nonoverlapping row");
      assert.ok(header.brand.top<header.nav.bottom&&header.nav.top<header.brand.bottom,"header items align vertically");
      const wordmark = await page.locator(".ab-site-brand img:visible").evaluate(img => ({alt:img.alt,src:img.getAttribute("src"),height:Math.round(img.getBoundingClientRect().height*16/parseFloat(getComputedStyle(document.documentElement).fontSize)),decoded:img.naturalWidth>0}));
      assert.equal(wordmark.alt,"Agentizable");assert.equal(wordmark.decoded,true);
      assert.ok(wordmark.src.endsWith(`agentizable-wordmark-${theme === "light" ? "claro" : "oscuro"}.svg?v=2`));
      assert.equal(wordmark.height, width <= 352 ? 34 : width <= 400 ? 40 : width <= 480 ? 46 : 64);
      assert.equal(await page.locator(".ab-metric").count(),4);
      assert.equal(await page.locator(".ab-manifesto .ab-garden-lily").count(),2);
      assert.equal(await page.locator(".ab-review-steps > li").count(),3);
      assert.equal(await page.locator(".ab-faq-list details").count(),3);
      assert.equal(await page.locator(".ab-integration-grid img").count(),4);
      assert.equal(await page.locator(".ab-step-number svg").count(), 3);
      const stream = await page.locator(".ab-footer-stream img").evaluate(async img => {
        img.loading = "eager";
        await img.decode();
        return img.currentSrc;
      });
      assert.ok(stream.endsWith(width <= 700 ? "river-phone.svg?v=3" : "river-wide.svg?v=3"));
      const columns = await page.locator(".ab-footer-links nav").evaluateAll(nodes =>
        nodes.map(n => ({top:n.offsetTop, links:n.querySelectorAll("a").length})));
      assert.deepEqual(columns.map(n=>n.links), [4,4]);
      assert.ok(await page.locator(".ab-footer-links nav").evaluateAll(nodes =>
        nodes.every(n => getComputedStyle(n).textAlign === "center")), "center both link groups");
      assert.equal(columns[0].top, columns[1].top, "footer links form two columns");
      if (width <= 700) {
        const rows = await page.locator(".ab-project-tabs button").evaluateAll(tabs=>tabs.map(t=>t.offsetTop));
        assert.deepEqual([...new Set(rows)].map(top=>rows.filter(y=>y===top).length), [2,2,2,2]);
        assert.ok(await page.locator("#manifesto-title").evaluate(h=>parseFloat(getComputedStyle(h).fontSize)>28));
        const hero = await page.locator(".ab-hero").boundingBox(), content = await page.locator(".ab-hero-content").boundingBox();
        const scale = await page.evaluate(()=>parseFloat(getComputedStyle(document.documentElement).fontSize)/16);
        assert.ok(Math.abs(hero.height - 590*scale) < 1);
        assert.ok(Math.abs(content.y - hero.y - 102*scale) < 1);
        const sky = await page.locator(".ab-forest-backdrop").evaluate(el=>getComputedStyle(el,"::before").backgroundImage);
        assert.ok(sky.includes("canopy-stars.svg") && sky.includes("agent-hall-loop-poster-small-v3.webp"));
        await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight, behavior:"instant"}));
        const guide = await page.locator(".az-tour-trigger").boundingBox();
        const toggle = await page.locator(".ab-footer .ab-theme-control").boundingBox();
        const bottom = await page.locator(".ab-footer-bottom").boundingBox();
        assert.ok(guide.x + guide.width < toggle.x, "both theme choices clear the fixed guide");
        assert.ok(Math.abs(toggle.x + toggle.width - bottom.x - bottom.width) < 1, "switch is right-aligned");
      }
      if(lang==="es")assert.deepEqual((await page.locator("#faq-title").innerText()).trim().split(/\n/),["Preguntas","frecuentes"]);
      for(const selector of [".ab-metrics",".ab-manifesto h2",".ab-projects",".ab-process",".ab-faq",".ab-closing",".ab-integrations",".ab-footer"]) {
        const box=await page.locator(selector).boundingBox();assert.ok(box.x>=-1&&box.x+box.width<=width+1,selector+" fits");
      }
      if(width<=850){
        // Owner, Dec 19: on phones the sprigs stand beside the title, left and right, never above it or over it.
        const left=await page.locator(".ab-garden-lily--left").boundingBox(),right=await page.locator(".ab-garden-lily--right").boundingBox(),title=await page.locator("#manifesto-title").boundingBox();
        assert.ok(left.x+left.width<=title.x+1&&title.x+title.width<=right.x+1,"phone lilies sit beside the manifesto, not over it");
        const middle=title.y+title.height/2;assert.ok(left.y<middle&&middle<left.y+left.height&&right.y<middle&&middle<right.y+right.height,"phone lilies line up with the manifesto title");
        const fontSize=parseFloat(await page.locator("#manifesto-title").evaluate(el=>getComputedStyle(el).fontSize));assert.ok(title.height<fontSize*2*1.3,"manifesto title keeps two lines between the lilies");
        assert.equal(await page.locator(".ab-garden-closing-lily").isVisible(),false);
      } else {
        const button=await page.locator(".ab-garden-process-cta button").boundingBox(),left=await page.locator(".ab-garden-sprig--left").boundingBox(),right=await page.locator(".ab-garden-sprig--right").boundingBox();assert.ok(left.x+left.width<=button.x&&button.x+button.width<=right.x,"sprigs never overlap the button");
      }
      for(const selector of [".ab-project-tabs button",".ab-project-brief p",".ab-step-number",".ab-review-steps p",".ab-faq-list h3",".ab-integration-group h3",".ab-footer-links a"]) {
        const pairs=await page.locator(selector).evaluateAll(els=>els.filter(el=>el.getClientRects().length).map(el=>{const color=getComputedStyle(el).color;let p=el,bg;while(p){bg=getComputedStyle(p).backgroundColor;if(bg!=="rgba(0, 0, 0, 0)")break;p=p.parentElement;}return {color,bg};}));
        for(const pair of pairs){const rgb=s=>s.match(/[\d.]+/g).map(Number);assert.ok(contrast(rgb(pair.color),rgb(pair.bg))>=4.5,`${selector} contrast ${JSON.stringify(pair)}`);}
      }
      const faq=page.locator(".ab-faq-list details").first();await faq.locator("summary").click();assert.equal(await faq.getAttribute("open"),"");
      if(shots&&[390,1440].includes(width)){await page.locator(".ab-integrations").scrollIntoViewIfNeeded();await page.locator(".ab-integration-grid img").evaluateAll(images=>Promise.all(images.map(img=>img.decode())));fs.mkdirSync(shots,{recursive:true});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(shots,`home-${width}-${lang}-${theme}.png`),fullPage:true,animations:"disabled"});}
      const cta=page.locator(".ab-garden-process-cta button");await cta.scrollIntoViewIfNeeded();const before=await cta.boundingBox();await cta.hover();await page.mouse.down();assert.equal(await cta.evaluate(el=>getComputedStyle(el).transform),"none","reduced motion has no press movement");await page.mouse.up();await page.waitForURL(url=>url.pathname==="/post.html");assert.equal(new URL(page.url()).hash,"#project","existing manual posting destination opens");assert.ok(before.width>0);
      assert.deepEqual(errors,[]);scenarios++;await context.close();
    }
    // Signed in, "Account" is wider than "Join": the phone header still fits in one row (#1997 review).
    for(const width of [320,361,390,414,430,480]) for(const lang of ["en","es"]) {
      const context=await browser.newContext({viewport:{width,height:844},reducedMotion:"reduce"});
      await context.addInitScript(lang=>{localStorage.setItem("agentizable.tour.home.v2","dismissed");localStorage.setItem("agentizable.lang",lang);},lang);
      await context.route("**/*",route=>{const url=new URL(route.request().url());
        if(url.pathname.includes("/auth/session"))return route.fulfill({json:{authenticated:true,user:{id:"fixture",name:"Fixture"},providers:{google:true}}});
        return url.origin===origin?route.continue():route.fulfill({status:503,body:"Isolated garden fixture"});});
      const page=await context.newPage();await page.goto(origin+"/post.html");await page.locator('.ab-site-header[data-auth="signed-in"]').waitFor();await page.evaluate(()=>document.fonts.ready);
      const fit=await page.evaluate(()=>{const box=q=>document.querySelector(q).getBoundingClientRect(),brand=box(".ab-site-brand"),nav=box(".ab-site-header nav");
        return {page:document.documentElement.scrollWidth,brand:brand.right,left:nav.left,right:nav.right,row:nav.top<brand.bottom,cut:[...document.querySelectorAll(".ab-site-nav a")].some(a=>a.scrollWidth>a.clientWidth+1)};});
      assert.ok(fit.page<=width&&fit.right<=width&&fit.brand<=fit.left&&fit.row&&!fit.cut,`signed-in header fits at ${width}px ${lang}: ${JSON.stringify(fit)}`);
      scenarios++;await context.close();
    }
    console.log(`Garden home passed ${scenarios} width/language/theme scenarios, contrast, ornaments, header and posting flow`);
  } finally { await browser.close();server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
