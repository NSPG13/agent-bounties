"use strict";
// Local UI fixtures only: the firefly cursor on computers, and its absence on phones and with reduced motion.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {chromium,devices}=require("../tools/browser-layout/node_modules/playwright");
const site=path.resolve(__dirname,"../site"),shots=process.env.FIREFLY_SHOTS;
const mime={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json",".svg":"image/svg+xml",".webp":"image/webp",".png":"image/png",".woff2":"font/woff2"};
const server=http.createServer((req,res)=>{let file=path.resolve(site,"."+new URL(req.url,"http://localhost").pathname);if(!file.startsWith(site+path.sep)&&file!==site)return res.writeHead(403).end();try{if(fs.statSync(file).isDirectory())file=path.join(file,"index.html");res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream"}).end(fs.readFileSync(file))}catch{res.writeHead(404).end()}});
(async()=>{await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch();
const open=async(options,file)=>{const ctx=await browser.newContext(options);
 await ctx.addInitScript(theme=>{localStorage.setItem("agentizable.lang","en");localStorage.setItem("agent-bounties.theme",theme);localStorage.setItem("agentizable.tour.home.v2","dismissed")},options.colorScheme||"light");
 await ctx.route("**/*",r=>{const u=new URL(r.request().url());if(/\.(mp4|webm)$/.test(u.pathname))return r.abort();if(u.pathname.includes("/auth/session"))return r.fulfill({json:{authenticated:false,providers:{}}});return u.origin===origin?r.continue():r.fulfill({status:503,body:"Isolated firefly fixture"})});
 const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/"+file);await page.evaluate(()=>document.fonts.ready);
 const deny=page.locator("[data-google-analytics-deny]");if(await deny.isVisible().catch(()=>false))await deny.click();return {ctx,page,errors}};
const state=page=>page.evaluate(()=>{const l=document.querySelector(".firefly");if(!l)return null;const b=new DOMMatrix(getComputedStyle(l.querySelector(".firefly-bug")).transform);return {hidden:l.hasAttribute("data-hidden"),link:l.hasAttribute("data-link"),x:b.e,y:b.f,point:+l.querySelector(".firefly-point").style.opacity,on:document.documentElement.classList.contains("firefly-on"),events:getComputedStyle(l).pointerEvents}});
const cursor=(page,s)=>page.locator(s).first().evaluate(e=>getComputedStyle(e).cursor);
try{
for(const colorScheme of ["light","dark"]){
 const {ctx,page,errors}=await open({viewport:{width:1440,height:900},colorScheme},"index.html");
 assert.equal(await state(page),null,"nothing before the first mouse move");
 for(const selector of ["#post-a-bounty",".ab-site-workspace",".ab-project-tabs button",".ab-integration-grid a",".ab-footer .ab-theme-control button",".ab-footer select[data-lang-select]"]){
  const button=page.locator(selector).first();await button.scrollIntoViewIfNeeded();const box=await button.boundingBox();const cx=box.x+box.width/2,cy=box.y+box.height/2;
  await page.mouse.move(cx,cy,{steps:3});await page.waitForTimeout(350);
  const sides=new Set();let moved=0,before=null;const loops=Math.ceil((2*(box.width+box.height)/130+.6)/.1);
  for(let i=0;i<loops;i++){const s=await state(page);assert.equal(s.hidden,false);assert.equal(s.point,1,"the click point stays marked");
   const now=await button.boundingBox();const out=Math.max(now.x-s.x,s.x-now.x-now.width,now.y-s.y,s.y-now.y-now.height);assert.ok(out<=10.5,`${selector}: stays on the edge (${out})`);
   if(s.y<=now.y)sides.add("top");if(s.y>=now.y+now.height)sides.add("bottom");if(s.x<=now.x)sides.add("left");if(s.x>=now.x+now.width)sides.add("right");
   if(before)moved+=Math.hypot(s.x-before.x,s.y-before.y);before=s;await page.waitForTimeout(100)}
  assert.equal(sides.size,4,`${selector}: goes all the way around, saw ${[...sides]}`);assert.ok(moved>100);
  assert.equal(await cursor(page,selector),"none");
  if(shots&&selector==="#post-a-bounty"){fs.mkdirSync(shots,{recursive:true});await page.evaluate(()=>document.querySelectorAll(".firefly-light").forEach(e=>{e.style.animation="none";e.style.opacity=1}));await page.screenshot({path:path.join(shots,`firefly-${colorScheme}.png`),clip:{x:cx-260,y:cy-120,width:520,height:240}})}
 }
 // The firefly never takes the click.
 await page.evaluate(()=>{scrollTo({top:0,behavior:"instant"});window.__hit=null;document.addEventListener("click",e=>{window.__hit=e.target.closest("button,a")?.id;e.preventDefault();e.stopImmediatePropagation()},true)});
 await page.waitForTimeout(900);await page.locator("#post-a-bounty").scrollIntoViewIfNeeded();const main=await page.locator("#post-a-bounty").boundingBox();await page.mouse.click(main.x+main.width/2,main.y+main.height/2);assert.equal(await page.evaluate(()=>window.__hit),"post-a-bounty");assert.equal((await state(page)).events,"none");
 // Above an open dialog too.
 await page.evaluate(()=>{const d=document.createElement("dialog");d.id="probe";d.innerHTML='<button type="button" id="probe-button">Probe</button><input id="probe-text"><button type="button" id="probe-off" disabled>Off</button>';document.body.append(d);d.showModal()});
 const inside=await page.locator("#probe-button").boundingBox();await page.mouse.move(inside.x+5,inside.y+5,{steps:2});await page.waitForTimeout(300);
 assert.equal((await state(page)).hidden,false);assert.equal(await page.evaluate(()=>document.querySelector(".firefly").matches(":popover-open")),true);
 for(const id of ["#probe-text","#probe-off"]){const b=await page.locator(id).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:2});assert.equal((await state(page)).hidden,true,`${id} keeps the normal cursor`);assert.notEqual(await cursor(page,id),"none")}
 // Closing the dialog from its button leaves the firefly at the pointer, never circling the page corner (owner, Dec 29).
 await page.mouse.move(inside.x+5,inside.y+5,{steps:2});await page.waitForTimeout(250);await page.evaluate(()=>document.querySelector("#probe").close());await page.waitForTimeout(250);
 const after=await page.evaluate(()=>new DOMMatrix(document.querySelector(".firefly-bug").style.transform)).then(m=>[m.e,m.f]);assert.ok(Math.hypot(after[0]-inside.x-5,after[1]-inside.y-5)<30,"the firefly stays with the pointer after a dialog closes: "+after);
 assert.deepEqual(errors,[]);await ctx.close();console.log(`firefly 1440 ${colorScheme}: orbit, click point, click target, dialog, text field, disabled PASS`);
}
{const {ctx,page}=await open({...devices["iPhone 13"],defaultBrowserType:undefined},"index.html");await page.touchscreen.tap(200,300);await page.waitForTimeout(200);assert.equal(await page.locator(".firefly").count(),0);assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("firefly-on")),false);await ctx.close();console.log("firefly phone: absent PASS")}
{const {ctx,page}=await open({viewport:{width:1440,height:900},reducedMotion:"reduce"},"index.html");await page.mouse.move(400,400,{steps:3});assert.equal(await page.locator(".firefly").count(),0);assert.notEqual(await cursor(page,"#post-a-bounty"),"none");await ctx.close();console.log("firefly reduced motion: normal cursor PASS")}
// The river draws its water and stands still with reduced motion.
for(const name of ["river-wide","river-phone"])for(const reducedMotion of ["no-preference","reduce"]){const ctx=await browser.newContext({viewport:{width:800,height:800},reducedMotion}),page=await ctx.newPage();await page.goto(`${origin}/assets/ornaments/${name}.svg?v=3`);
 const read=()=>page.evaluate(()=>[...document.querySelectorAll(".w")].map(e=>getComputedStyle(e).strokeDashoffset+getComputedStyle(e).strokeDasharray));const a=await read();await page.waitForTimeout(400);const b=await read();assert.equal(a.length,11);
 if(reducedMotion==="reduce"){assert.deepEqual(a,b);assert.ok(a.every(v=>v.includes("none")))}else assert.ok(a.filter((v,i)=>v!==b[i]).length>=4,"water moves");
 // The guinea pigs (owner, Dec 31): one crosses, prints fade, and a leaf is on the plant or in the mouth, never in both.
 assert.equal(fs.readFileSync(`${site}/assets/ornaments/${name}.svg`,"utf8"),require("../docs/design/footer-river/build-guinea-pigs.cjs").build(name.replace("river-","")),"run docs/design/footer-river/build-guinea-pigs.cjs");
 const at=t=>page.evaluate(t=>{for(const a of document.getAnimations()){a.pause();a.currentTime=t;}const o=s=>+getComputedStyle(document.querySelector(s)).opacity,shown=[...document.querySelectorAll(".pose > g")].filter(e=>getComputedStyle(e).visibility==="visible").map(e=>e.getAttribute("class"));return {x:new DOMMatrix(getComputedStyle(document.querySelector(".walker")).transform).e,shown,leaf:o(".leaf"),mouth:o(".pull"),prints:[...document.querySelectorAll(".print")].filter(e=>+getComputedStyle(e).opacity>.05).length};},t);
 const start=await at(400),before=await at(800),eats=await at(1300),across=await at(9500);
 if(reducedMotion==="reduce")assert.deepEqual([start.x,start.shown,start.leaf,start.mouth,start.prints],[across.x,["v-side"],1,0,0]);
 else{assert.ok(across.x>start.x+400,"it crosses the river");assert.deepEqual([before.leaf,before.mouth,eats.leaf,eats.mouth],[1,0,0,1]);assert.ok(across.prints>0&&across.prints<12,"old prints are gone");for(const t of [400,7400,13450,18000])assert.equal((await at(t)).shown.length,1,"one drawing at a time");}
 await ctx.close();console.log(`${name} ${reducedMotion} PASS`)}
}finally{await browser.close();await new Promise(r=>server.close(r))}})().catch(e=>{console.error(e);process.exitCode=1});
