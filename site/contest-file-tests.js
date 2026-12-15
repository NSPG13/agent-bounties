// Keep the import format and isolated worker in sync with Check Work.
(() => {
  'use strict';
  const el = id => document.getElementById('ft-'+id);
  const engine = 'portable_file_v1';
  const pin = 'sha256:f447f33612072bd33a0216ff47d5c7033b6c79fc5ab1cd7fa678b19275fe211f';
  const encoder = new TextEncoder();
  const limit = 256 * 1024;
  const format = 'agentizable/file-test-v1';
  const need = (ok, message) => { if (!ok) throw Error(message); };
  const sha = async bytes => 'sha256:' + Array.from(new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');
  const sameKeys = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
  const str = (s, max) => typeof s === 'string' && s.trim() && !s.includes('\0') &&
    encoder.encode(s).length <= max && new TextDecoder().decode(encoder.encode(s)) === s;
  async function decode(raw) {
    need(raw.byteLength<=limit,'Choose a test file up to 256 KiB.');
    const source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw);
    const parsed=JSON.parse(source);
    let file, title, program, legacy=false;
    if (parsed?.format===format) {
      need(sameKeys(parsed,['format','title','file','program']),'Use an unmodified test format.');
      ({file,title,program}=parsed);
    } else {
      // Support the entire single-file Check Work plan, never skip extra checks.
      need(parsed?.schema_version==='broad-verification/v1' &&
        sameKeys(parsed,['schema_version','criteria','checks']) && Array.isArray(parsed.criteria) &&
        parsed.criteria.length===1 && Array.isArray(parsed.checks) && parsed.checks.length===2,
        'Use a portable JSON test or a supported single-file checking plan.');
      const [a,b]=parsed.checks, [criterion]=parsed.criteria;
      need([a,b].every(check=>sameKeys(check,['id','criteria','purpose','rule']) &&
        check.purpose==='required' && check.criteria.length===1 && check.criteria[0]===criterion.id) &&
        sameKeys(criterion,['id','text']) && sameKeys(a.rule,['checker','paths']) &&
        a.rule.checker==='contents_v1' && Array.isArray(a.rule.paths) && a.rule.paths.length===1 &&
        b.rule.checker==='published_tests_v1' && sameKeys(b.rule,['checker','image','benchmark_files','benchmark_sha256','command','timeout_seconds','memory_bytes']) &&
        b.rule.image==='node@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d' &&
        b.rule.timeout_seconds===30 && b.rule.memory_bytes===536870912 &&
        JSON.stringify(b.rule.command)==='["node","/benchmark/check.cjs"]' &&
        sameKeys(b.rule.benchmark_files,['check.cjs']),
        'This plan needs a different runner. No rules were skipped.');
      need(await sha(encoder.encode(JSON.stringify(b.rule.benchmark_files)))===b.rule.benchmark_sha256,
        'The program does not match its fingerprint.');
      file=a.rule.paths[0];title=criterion.text;program=b.rule.benchmark_files['check.cjs'];legacy=true;
    }
    need(str(file,255) && !/[\/\\\x00-\x1f\x7f]/.test(file) && !['.','..'].includes(file) && !file.startsWith('--'),
      'Enter one file name without a folder.');
    need(str(title,8000),'Describe what the file must do.');
    need(str(program,196608),'Write a test up to 192 KiB.');
    return {file,title,program,legacy,source,hash:await sha(raw)};
  }
  function save(source,name) {
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([source],{type:'application/json'}));
    a.download=name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  let stop;
  function preview(plan,bytes) {
    stop?.();
    return new Promise((resolve,reject)=>{
      const worker=new Worker('test-worker.js?v=1',{credentials:'omit'});
      const finish=state=>{
        clearTimeout(timer);
        worker.terminate();
        stop=null;
        if(state==='pass'||state==='fail') resolve(state);
        else reject(Error('No result. Check the syntax and return true or false within 30 seconds.'));
      };
      const timer=setTimeout(()=>finish('timeout'),34000);
      stop=()=>finish('stop');
      worker.onerror=e=>{e.preventDefault();finish('error');};
      worker.onmessageerror=()=>finish('error');
      worker.onmessage=e=>finish(e.data?.state);
      worker.postMessage({bytes,fileName:plan.file,program:plan.program,legacy:plan.legacy},[bytes]);
    });
  }
  const message=e=>e instanceof SyntaxError ? 'Choose valid test JSON.' : e.message;
  function editor(profile,changed) {
    let imported,checked,revision=0;
    const active=profile?.benchmark.runtime_sha256===pin;
    const fields=['name','title','code'];
    const tell=text=>{el('result').textContent=text;};
    function reset(clear=false) {
      ++revision;
      stop?.();
      checked=null;
      if(clear) {
        imported=null;
        el('import').value='';
        for(const k of fields) el(k).readOnly=false;
      }
      el('run').disabled=false;
      tell('Run a sample to check the current test.');
      changed();
      return revision;
    }
    function source() {
      return imported?.source ?? JSON.stringify({format,file:el('name').value,title:el('title').value,program:el('code').value});
    }
    function fill(plan) {
      el('name').value=plan.file;
      el('title').value=plan.title;
      el('code').value=plan.program;
      for(const k of fields) el(k).readOnly=!!plan.legacy;
    }
    for(const k of fields) el(k).oninput=()=>reset(true);
    el('sample').oninput=()=>{el('upload').value='';reset();};
    el('upload').onchange=()=>reset();
    el('example').onclick=()=>{
      if(fields.some(k=>el(k).value) && !confirm('Replace the current test and sample with the example?')) return;
      reset(true);
      fill({file:'results.json',title:'Three scores from 0 to 100',program:
        'try {\n  const scores = json();\n  return Array.isArray(scores) && scores.length === 3 &&\n    scores.every(n => Number.isInteger(n) && n >= 0 && n <= 100);\n} catch {\n  return false;\n}'});
      el('upload').value='';
      el('sample').value='[80, 95, 100]';
      tell('Run this passing example, then change 100 to 101 to see a failure.');
    };
    el('import').onchange=async()=>{
      const file=el('import').files[0], id=reset();
      if(!file)return;
      try {
        need(file.size<=limit,'Choose a test up to 256 KiB.');
        const plan=await decode(await file.arrayBuffer());
        if(id!==revision)return;
        imported=plan;fill(plan);
        tell(plan.legacy?'Imported a read-only checking plan. Run it on a sample file.':'Test loaded. Try it with a sample.');
      } catch(e) {if(id===revision){el('import').value='';tell(message(e));}}
    };
    el('save').onclick=async()=>{
      const id=revision;
      try {const plan=await decode(encoder.encode(source()));if(id===revision)save(plan.source,'test.json');}
      catch(e){if(id===revision)tell(message(e));}
    };
    el('run').onclick=async()=>{
      const id=reset();
      el('run').disabled=true;
      tell('Checking on this device…');
      try {
        const plan=await decode(encoder.encode(source()));
        const file=el('upload').files[0];
        need(!file||file.size<=16777216,'Choose a file up to 16 MiB.');
        const bytes=file ? await file.arrayBuffer() : encoder.encode(el('sample').value).buffer;
        need(bytes.byteLength,'Paste sample content or choose a sample file.');
        if(id!==revision)return;
        const state=await preview(plan,bytes);
        if(id!==revision)return;
        checked=plan;
        tell((state==='pass'?'Pass · This sample qualifies.':'Fail · This sample does not qualify.')+' Try both good and bad samples. Only your test will be published.');
      } catch(e) {if(id===revision)tell(message(e));}
      finally {if(id===revision){el('run').disabled=false;changed();}}
    };
    el('availability').textContent=active?
      'Run a sample before continuing. The first passing result recorded by the checker wins, even if your written brief says something different.':
      'You can write, run and save your test here. Funding with your own test is unavailable until the shared checker is connected.';
    return {
      ready:()=>active && checked && source()===checked.source,
      capture(){
        need(this.ready(),'Run your test before funding.');
        return {test_document:checked.source,verification:{kind:'tests',benchmark:{...profile.benchmark,test_sha256:checked.hash},evidence_schema:{type:'object'}}};
      }
    };
  }
  async function published(terms) {
    const b=terms.brief.verification.benchmark;
    const error='This test could not be verified against the funded rules.';
    need(b.runtime_sha256===pin && b.engine===engine && terms.plan.verification.benchmark.test_sha256===b.test_sha256 &&
      terms.plan.verification.benchmark.runtime_sha256===pin && terms.plan.verification.benchmark.engine===engine &&
      typeof terms.file_test_zlib==='string' && terms.file_test_zlib.length<=24000,error);
    const stream=new Blob([Uint8Array.from(atob(terms.file_test_zlib),c=>c.charCodeAt(0))]).stream()
      .pipeThrough(new DecompressionStream('deflate')).getReader();
    const raw=new Uint8Array(limit);
    let length=0;
    try {
      while(true) {
        const {done,value}=await stream.read();
        if(done)break;
        need(length+value.length<=limit,error);
        raw.set(value,length);length+=value.length;
      }
    } finally {await stream.cancel();}
    const plan=await decode(raw.slice(0,length));
    need(plan.hash===b.test_sha256,error);
    return plan;
  }
  async function solver(terms) {
    const plan=await published(terms);
    el('description').textContent=plan.title+' · Required file: '+plan.file;
    el('source').textContent=plan.program;
    el('digest').textContent=plan.hash;
    el('download').onclick=()=>save(plan.source,'test.json');
    const tell=text=>{el('verdict').textContent=text;};
    let rev=0;
    el('delivery').onchange=()=>{rev++;stop?.();tell('');};
    async function check(pack) {
      const id=++rev;
      stop?.();
      try {
        const file=el('delivery').files[0];
        need(file?.name===plan.file,'Choose the file named '+plan.file+'.');
        need(file.size>0&&file.size<=16777216,'Choose a nonempty file up to 16 MiB.');
        const bytes=await file.arrayBuffer();
        if(id!==rev)return;
        if(pack) {
          need(file.size<=225000,'This file needs a compressed entry. The saved submission must fit in 300,000 bytes.');
          let data='';
          for(const c of new Uint8Array(bytes))data+=String.fromCharCode(c);
          const doc=JSON.stringify({files:[{path:'test.json',content:plan.source},{path:'delivery.b64',content:btoa(data)}]});
          need(encoder.encode(doc).length<=300000,'The submission exceeds 300,000 bytes including its test. Use a smaller file or a compressed entry.');
          save(doc,'submission.json');
          tell('Saved. Submit submission.json in Workspace to enter.');
          return;
        }
        tell('Checking on this device…');
        const state=await preview(plan,bytes);
        if(id===rev)tell(state==='pass'?'Pass · Your file passed locally.':'Fail · Your file did not pass.');
      } catch(e) {if(id===rev)tell(message(e));}
    }
    el('try').onclick=()=>check(false);
    el('package').onclick=()=>check(true);
    el('solver').hidden=false;
  }
  window.ContestFileTests={engine,pin,editor,solver,published};
})();
