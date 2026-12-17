const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('../tools/browser-layout/node_modules/playwright');
const site=path.resolve(__dirname,'../site'),shots=process.env.ONBOARDING_SHOTS;
// The newest home i18n cache key already published (main #1942 uses v21) and a dictionary as it was before this
// change: without the onboarding translations. A browser holding that cached file must not reach onboarding.
const PUBLISHED_HOME_I18N=21;
const staleDictionary=fs.readFileSync(path.join(site,'i18n.js'),'utf8').split('\n')
  .filter(line=>!line.includes('"What brings you to Agentizable?"')).join('\n');
if(shots)fs.mkdirSync(shots,{recursive:true});
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),file=path.resolve(site,'.'+(url.pathname==='/'?'/index.html':url.pathname));
  if(!file.startsWith(site+path.sep))return res.writeHead(403).end();
  try{const body=fs.readFileSync(file);res.writeHead(200,{'Content-Type':({'.js':'text/javascript','.css':'text/css','.html':'text/html','.woff2':'font/woff2','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'}).end(body);}catch{res.writeHead(404).end();}
});
async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch();
  async function fixture({width=390,lang='es',theme='light',intent='both',required=true,omitRequired=false,getFailures=[],postFailures=[],sessionFailures=0,query=''}={}){
    const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
    const state={required:omitRequired?undefined:required,getFailures:[...getFailures],postFailures:[...postFailures],sessionFailures,profile:null,posts:[],gets:0,accounts:0};
    await context.addInitScript(theme=>localStorage.setItem('agent-bounties.theme',theme),theme);
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.pathname==='/auth/session'){
        if(state.profile&&state.sessionFailures-->0)return route.fulfill({status:503,json:{error:'unavailable'}});
        return route.fulfill({json:{authenticated:true,user:{id:'new-google-account',name:'Preview user',provider:'google'},providers:{google:true,github:true},account_status:'ready',account_complete:true,onboarding_available:true,...(state.required===undefined?{}:{onboarding_required:state.required}),onboarding_completed:!state.required}});
      }
      if(url.pathname==='/auth/onboarding'){
        assert.equal(request.headers().accept,'application/json');
        if(request.method()==='GET'){
          state.gets++;const failure=state.getFailures.shift();
          if(failure==='abort')return route.abort();
          if(failure)return route.fulfill({status:failure,json:{error:'unavailable'}});
          return route.fulfill({json:{required:state.required,completed:!state.required,profile:state.profile}});
        }
        assert.equal(request.method(),'POST');assert.match(request.headers()['content-type'],/application\/json/);
        const body=request.postDataJSON();state.posts.push(body);
        const failure=state.postFailures.shift();
        if(failure)return route.fulfill({status:failure,json:{error:'invalid_or_unavailable'}});
        state.profile=body;state.required=false;
        return route.fulfill({json:{required:false,completed:true,profile:body}});
      }
      if(url.pathname==='/auth/account'){
        state.accounts++;assert.notEqual(state.required,true,'account data is not loaded before onboarding');
        return route.fulfill({json:{authenticated:true,account_status:'ready',account_complete:true,solver_status:'wallet_required',solver_ready:false,wallets:[],data_status:'unavailable',reason:'marketplace_identity_unlinked'}});
      }
      if(url.pathname.startsWith('/auth/'))return route.fulfill({status:404,json:{error:'fixture_not_needed'}});
      if(url.pathname.startsWith('/workspace/')||url.pathname==='/post.html'&&(url.searchParams.has('onboarding-fixture')||url.searchParams.has('operation_id'))||url.pathname==='/account.html'&&url.searchParams.has('managed_quote'))return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Continuation fixture</title><h1>Continuation reached</h1>'});
      // Warm cache: every already-published home key serves the old dictionary, as a returning browser would.
      if(url.origin===origin&&url.pathname==='/i18n.js'&&Number(url.searchParams.get('v'))<=PUBLISHED_HOME_I18N)return route.fulfill({contentType:'text/javascript',body:staleDictionary});
      if(url.origin!==origin)return route.fulfill({status:503,body:''});
      return route.continue();
    });
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`${origin}/?lang=${lang}&auth=success&provider=google&onboarding=1${query}#login`);
    const root=page.locator('[data-account-onboarding]');
    const choose=value=>root.locator(`.onboarding-card:has(input[value="${value}"])`).click();
    const next=()=>root.locator('[data-onboarding-next]').click();
    const screenshot=async label=>{if(shots)await page.screenshot({path:path.join(shots,`${label}-${intent}-${width}-${lang}-${theme}.jpg`),type:'jpeg',quality:65});};
    async function answer(){
      await root.locator('[data-onboarding-question="intent"]').waitFor({state:'visible'});
      assert.equal(await root.locator('[data-onboarding-next]').isDisabled(),true);
      assert.equal(await page.locator('[data-account-dashboard]').isVisible(),false);assert.equal(state.accounts,0);
      if(intent==='both')await screenshot('intent');
      await choose(intent);await next();await choose(intent==='work_earn'?'agent':'business');await next();
      if(intent!=='work_earn'){
        assert.equal(await root.locator('[data-onboarding-question]').getAttribute('data-onboarding-question'),'project_types');
        await choose('software_web');await choose('research_data');
        if(intent==='both')await screenshot('projects');
        await root.locator('.onboarding-back').click();
        assert.equal(await root.locator('input[value="business"]').isChecked(),true);
        await next();assert.equal(await root.locator('input[value="software_web"]').isChecked(),true);await next();
      }
      if(intent!=='buy_result'){
        assert.equal(await root.locator('[data-onboarding-question]').getAttribute('data-onboarding-question'),'skills');
        await choose('engineering_code');await choose('ai_agents');if(intent==='both')await screenshot('skills');await next();
      }
      assert.equal(await root.locator('[data-onboarding-question]').getAttribute('data-onboarding-question'),'discovery_source');
      await choose('other');await root.locator('[data-onboarding-note]').fill('A useful agent recommendation');
      if(intent==='both')await screenshot('discovery');
    }
    return {context,page,state,root,choose,next,answer,screenshot,errors};
  }
  try{
    for(const width of [390,1440])for(const lang of ['es','en'])for(const theme of ['light','dark'])for(const intent of ['buy_result','work_earn','both']){
      const f=await fixture({width,lang,theme,intent,postFailures:intent==='both'?[503]:[]});
      // Published keys (up to v21) are served from the simulated warm cache without the onboarding translations,
      // so the Spanish question below only appears if the page asks for a newer key.
      const i18nSrc=await f.page.locator('script[src^="i18n.js?v="]').getAttribute('src');
      assert.ok(Number(new URL(i18nSrc,origin).searchParams.get('v'))>PUBLISHED_HOME_I18N,'onboarding needs a fresh i18n cache key');
      const question=f.root.locator('[data-onboarding-question="intent"]');
      await question.waitFor({state:'visible'});
      assert.equal(await question.innerText(),lang==='es'?'¿Qué buscas en Agentizable?':'What brings you to Agentizable?');
      await f.answer();await f.next();
      if(intent==='both'){
        await f.root.getByRole('alert').waitFor();
        assert.equal(await f.root.locator('[data-onboarding-note]').inputValue(),'A useful agent recommendation');
        assert.equal(await f.root.locator('input[value="other"]').isChecked(),true);
        await f.screenshot('retry');await f.next();assert.deepEqual(f.state.posts[0],f.state.posts[1]);
      }
      await f.page.locator('[data-account-dashboard]').waitFor({state:'visible'});
      assert.equal(await f.root.isVisible(),false);
      const body=f.state.profile;
      assert.deepEqual(Object.keys(body).sort(),['intent','profile_type','project_types','skills','discovery_source','other_note'].sort());
      assert.equal(body.intent,intent);assert.equal(body.project_types.length,intent==='work_earn'?0:2);assert.equal(body.skills.length,intent==='buy_result'?0:2);
      assert.ok(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(f.errors,[]);await f.context.close();
      if(intent==='both')console.log(`Onboarding branches passed ${width}px ${lang} ${theme}`);
    }
    for(const required of [false,undefined]){
      const f=await fixture({required,omitRequired:required===undefined});await f.page.locator('[data-account-dashboard]').waitFor({state:'visible'});
      assert.equal(f.state.gets,0);assert.equal(await f.root.isVisible(),false);assert.deepEqual(f.errors,[]);await f.context.close();
    }
    for(const error of [503,'abort']){
      const f=await fixture({getFailures:[error]});await f.root.getByRole('alert').waitFor();
      await f.root.locator('button').click();await f.answer();await f.next();await f.page.locator('[data-account-dashboard]').waitFor({state:'visible'});assert.equal(f.state.gets,2);await f.context.close();
    }
    {
      const f=await fixture({postFailures:[400]});await f.answer();await f.next();await f.root.getByRole('alert').waitFor();await f.next();
      await f.page.locator('[data-account-dashboard]').waitFor({state:'visible'});assert.deepEqual(f.state.posts[0],f.state.posts[1]);await f.context.close();
    }
    {
      const f=await fixture({sessionFailures:1});await f.answer();await f.next();await f.root.getByRole('alert').waitFor();
      assert.equal(await f.root.locator('fieldset').evaluate(el=>el.disabled),true);
      assert.equal(await f.root.locator('input').first().isDisabled(),true,'confirmed answers wait for session refresh without edits or a new POST');await f.next();
      await f.page.locator('[data-account-dashboard]').waitFor({state:'visible'});assert.equal(f.state.posts.length,1,'confirmed save is not posted twice after a failed session refresh');await f.context.close();
    }
    for(const mode of ['post','workspace']){
      const destination=mode==='post'?origin+'/post.html?onboarding-fixture=1':'/workspace/?project=0988a16c-3d9a-4c16-8c7d-d5664aee2961';
      const f=await fixture({query:mode==='post'?'&postReturn=1':'&workspaceReturn='+encodeURIComponent(destination)});
      if(mode==='post')assert.equal(await f.page.evaluate(target=>window.AgentBountiesPostingAuth.remember(window,target),destination),destination);
      await f.answer();assert.ok(f.page.url().startsWith(origin),'continuation waits for completion');await f.next();
      await f.page.getByRole('heading',{name:'Continuation reached'}).waitFor();assert.equal(f.state.posts.length,1);await f.context.close();
    }
    for(const destination of ['/post.html?operation_id=0988a16c-3d9a-4c16-8c7d-d5664aee2961','/account.html?managed_quote=0988a16c-3d9a-4c16-8c7d-d5664aee2961']){
      const f=await fixture({query:'&onboardingReturn='+encodeURIComponent(destination)});
      assert.equal(await f.page.evaluate(target=>window.AgentBountiesPostingAuth.remember(window,target),origin+'/post.html?onboarding-fixture=1'),origin+'/post.html?onboarding-fixture=1');
      await f.answer();assert.equal(new URL(f.page.url()).pathname,'/','signed return waits for completion');await f.next();
      await f.page.getByRole('heading',{name:'Continuation reached'}).waitFor();assert.equal(new URL(f.page.url()).pathname+new URL(f.page.url()).search,destination);
      assert.equal(f.state.posts.length,1);await f.context.close();
    }
    console.log('Google onboarding passed — 24 branch/viewport/language/theme combinations, existing accounts, retry and continuation gates');
  }finally{await browser.close();server.close();}
}
run().catch(error=>{console.error(error);server.close();process.exitCode=1});
