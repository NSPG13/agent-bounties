"use strict";
// Local UI fixtures only. Clicks are intercepted so visual checks cannot open flows.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {chromium}=require("../tools/browser-layout/node_modules/playwright");
const site=path.resolve(__dirname,"../site"),shots=process.env.BUTTON_PRESS_SHOTS;
const mime={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json",".svg":"image/svg+xml",".webp":"image/webp",".png":"image/png",".ttf":"font/ttf",".woff2":"font/woff2"};
const server=http.createServer((req,res)=>{let file=path.resolve(site,"."+new URL(req.url,"http://localhost").pathname);if(!file.startsWith(site+path.sep))return res.writeHead(403).end();try{if(fs.statSync(file).isDirectory())file=path.join(file,"index.html");const bytes=fs.readFileSync(file);res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(bytes)}catch{res.writeHead(404).end()}});
const tick=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
(async()=>{await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch();try{
for(const width of [390,1440])for(const lang of ["en","es"])for(const theme of ["light","dark"])for(const motion of ["no-preference","reduce"]){
 const ctx=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:motion});
 await ctx.addInitScript(({lang,theme})=>{localStorage.setItem("agentizable.lang",lang);localStorage.setItem("agent-bounties.theme",theme);localStorage.setItem("agentizable.tour.home.v2","dismissed")},{lang,theme});
 await ctx.route("**/*",r=>{const u=new URL(r.request().url());if(/\.(mp4|webm)$/.test(u.pathname))return r.abort();if(u.pathname.includes("/auth/session"))return r.fulfill({json:{authenticated:false,providers:{}}});if(u.origin!==origin)return r.fulfill({status:503,body:"Isolated press fixture"});return r.continue()});
 const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/index.html?lang="+lang);await page.evaluate(()=>document.fonts.ready);
 const deny=page.locator("[data-google-analytics-deny]");if(await deny.isVisible())await deny.click();
 await page.evaluate(()=>document.addEventListener("click",e=>{e.preventDefault();e.stopImmediatePropagation()},true));
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue("--glow").trim()),"#52dde3");
 const ring=theme==="light"?"rgb(19, 127, 134)":"rgb(82, 221, 227)";
 for(const selector of ["#post-a-bounty",".ab-site-workspace",".ab-integration-grid a[href$=github]"]){
  const button=page.locator(selector);await button.scrollIntoViewIfNeeded();const box=await button.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await tick(page);
  if(motion==="no-preference"){
   const timing=await button.evaluate(el=>{const a=el.getAnimations().find(a=>a.animationName==="ab-button-press-glow");if(!a)return null;a.pause();a.currentTime=40;return a.effect.getTiming().duration});assert.equal(timing,250);await tick(page);
  }
  const style=await button.evaluate(el=>{const s=getComputedStyle(el);return {shadow:s.boxShadow,animation:s.animationName,transform:s.transform}});assert.ok(style.shadow.includes(ring),JSON.stringify({selector,width,lang,theme,motion,...style}));
  if(selector==="#post-a-bounty")assert.ok(style.shadow.includes("inset")&&style.shadow.includes("-2px"),"primary retains its pressed green base");
  if(motion==="reduce"){assert.equal(style.animation,"none");assert.equal(style.transform,"none")}
  if(shots&&selector==="#post-a-bounty") {fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,`press-${width}-${lang}-${theme}-${motion==="reduce"?"static":"flash"}.jpg`),type:"jpeg",quality:78})}
  if(motion==="no-preference"){await button.evaluate(el=>{const a=el.getAnimations().find(a=>a.animationName==="ab-button-press-glow");a.currentTime=300});await tick(page);assert.ok(!(await button.evaluate(el=>getComputedStyle(el).boxShadow)).includes(ring),"flash ends even while held")}
  await page.mouse.up();await tick(page);assert.ok(!(await button.evaluate(el=>getComputedStyle(el).boxShadow)).includes(ring),"release restores normal styling");
 }
 const primary=page.locator("#post-a-bounty");await primary.focus();await page.keyboard.down("Space");await tick(page);assert.equal(await primary.evaluate(el=>el.matches(":active")),true,"keyboard Space presses the real button");await page.keyboard.up("Space");
 await primary.evaluate(el=>{el.disabled=true});const box=await primary.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await tick(page);assert.equal(await primary.evaluate(el=>getComputedStyle(el).animationName),"none","disabled controls never flash");await page.mouse.up();
 assert.deepEqual(errors,[]);await ctx.close();console.log(`press ${width} ${lang} ${theme} ${motion}: primary/secondary, end/release, keyboard, disabled PASS`);
}
// The isolated account keeps its scripts unchanged and loads only the CSS addition.
const account=fs.readFileSync(path.join(site,"account.html"),"utf8");assert.ok(account.includes('href="button-press.css?v=1"'));
}finally{await browser.close();await new Promise(r=>server.close(r))}})().catch(e=>{console.error(e);process.exitCode=1});
