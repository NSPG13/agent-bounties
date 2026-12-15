// Local only. Neither a wallet provider nor Stripe receives a request.
const {chromium} = require('../tools/browser-layout/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const folder = path.resolve(__dirname,'../site');
const server = http.createServer((req,res)=>{
  const file=path.resolve(folder,'.'+new URL(req.url,'http://localhost').pathname);
  if (!file.startsWith(folder+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.setHeader('content-type', ({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
(async()=>{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(6000);
    const errors=[],quotes=[];
    page.on('pageerror',e=>errors.push(e.message));
    const id='0x'+'a'.repeat(64);
    const quote='11111111-1111-4111-8111-111111111111';
    const {createHash}=require('node:crypto'),{deflateSync}=require('node:zlib');
    const digest=s=>'sha256:'+createHash('sha256').update(s).digest('hex');
    const benchmark={engine:'portable_file_v1',runtime_sha256:'sha256:f447f33612072bd33a0216ff47d5c7033b6c79fc5ab1cd7fa678b19275fe211f'};
    const address='0x'+'3'.repeat(40);
    let enabled=false, terms, altered=false;
    const headers={'access-control-allow-origin':base,'access-control-allow-credentials':'true','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    await page.addInitScript(address=>{window.ethereum={request:async({method})=>{
      if(method==='eth_requestAccounts')return [address];
      if(method==='eth_chainId')return '0x2105';
      throw Error('No real wallet calls');
    }};},address);
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin===base)return url.pathname==='/account.html' ? route.fulfill({body:'Quote review'}) : route.continue();
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
      const reply=json=>route.fulfill({json,headers});
      if(url.pathname.endsWith('/release'))return reply({available:true,entry_policy_version:3,chain_id:8453,
        card:true,wallet:true,checks:true,factory:address,card_modes:{human:true,tests:true},
        test_profiles:[{id:'fixture',benchmark:{engine:'fixture'}},...(enabled?[{id:'portable-file-v1',benchmark}]:[])]});
      if(url.pathname.endsWith('/bounties/'+id))return reply({bounty_id:id,contract:address,funded_units:'2000000',status:'open',terms});
      if(url.pathname.endsWith('/card-quotes')||url.pathname.endsWith('/prepare')){
        const brief=req.postDataJSON().brief||req.postDataJSON();
        quotes.push(brief);
        const {test_document,...published}=brief;
        terms={brief:published,plan:{verification:brief.verification},
          file_test_zlib:deflateSync(test_document+(altered?' ':'')).toString('base64')};
        return reply({quote_id:quote,bounty_id:id,terms,chain_id:8453,transactions:[
          {to:'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',data:'0x095ea7b3'+address.slice(2).padStart(64,'0')+brief.reward_units.toString(16).padStart(64,'0')},
          {to:address,data:'0x231968de00'}]});
      }
      return route.fulfill({status:404,headers,json:{}});
    });
    const open=async()=>{
      await page.goto(base+'/open-contest.html');
      await page.selectOption('[name=mode]','tests');
      await page.fill('[name=objective]','Three grades');
      await page.fill('[name=criteria]','Return valid scores');
      await page.fill('[name=reward]','2');
      await page.fill('[name=deadline]','2030-06-01T12:00');
    };
    const run=async text=>{
      await page.click('#ft-run');
      await page.locator('#ft-result').filter({hasText:text}).waitFor();
    };
    const blocked=async state=>assert.equal(await page.isDisabled('#contest-next'),state);
    await open();
    await page.selectOption('[name=profile]','custom');
    await page.click('#ft-example');await run('Pass ·');await blocked(true);
    assert.equal(quotes.length,0);
    enabled=true;await open();
    assert.equal(await page.inputValue('[name=profile]'),'custom');
    await blocked(true);
    await page.click('#ft-example');await run('Pass ·');await blocked(false);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.fill('#ft-sample','[80,95,101]');await blocked(true);await run('Fail ·');
    const original=await page.inputValue('#ft-code');
    await page.fill('#ft-code','return 42;');await blocked(true);await run('No result');await blocked(true);
    await page.fill('#ft-code',original);await run('Fail ·');
    await page.selectOption('[name=funding]','wallet');
    altered=true;await page.click('#contest-next');
    await page.locator('#contest-status').filter({hasText:'could not be verified'}).waitFor();
    assert.equal(await page.isVisible('#contest-confirm'),false);
    altered=false;await page.click('#contest-next');await page.locator('#contest-confirm').waitFor();
    await page.fill('#ft-code',original+' ');
    assert.equal(await page.isVisible('#contest-confirm'),false);
    await blocked(true);
    await page.selectOption('[name=funding]','card');
    const raw=JSON.stringify({format:'agentizable/file-test-v1',title:'Grades',file:'results.json',program:original},null,2)+'\n';
    await page.setInputFiles('#ft-import',{name:'test.json',mimeType:'application/json',buffer:Buffer.from(raw)});
    await page.locator('#ft-result').filter({hasText:'Test loaded'}).waitFor();
    await page.fill('#ft-sample','[50,60,70]');await run('Pass ·');
    await page.click('#contest-next');await page.waitForURL('**/account.html?managed_quote=*');
    const brief=quotes.at(-1);
    assert.equal(quotes.length,3);assert.equal(brief.test_document,raw);
    assert.deepEqual(brief.verification.benchmark,{...benchmark,test_sha256:digest(raw)});
    assert.equal(brief.winner_rule,'first_valid');
    await page.goto(base+'/open-contest.html?bounty='+id);
    await page.locator('#ft-solver').waitFor();
    await page.setInputFiles('#ft-delivery',{name:'results.json',mimeType:'application/json',buffer:Buffer.from('[1,2,3]')});
    await page.click('#ft-try');await page.locator('#ft-verdict').filter({hasText:'Pass ·'}).waitFor();
    const [dl]=await Promise.all([page.waitForEvent('download'),page.click('#ft-package')]);
    const doc=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));
    assert.deepEqual(doc.files,[{path:'test.json',content:raw},{path:'delivery.b64',content:Buffer.from('[1,2,3]').toString('base64')}]);
    terms.file_test_zlib=deflateSync(raw.trim()).toString('base64');
    await page.reload();
    await page.locator('#contest-test').filter({hasText:'could not be verified'}).waitFor();
    assert.equal(await page.isVisible('#ft-solver'),false);
    assert.deepEqual(errors,[]);
    console.log('PASS: preview-only, mobile, pass, fail, invalid, wallet, card, stale quote, exact import, solver packaging, tampered test');
  } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
