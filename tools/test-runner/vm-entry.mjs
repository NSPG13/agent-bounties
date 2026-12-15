import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import engine from '@jitl/quickjs-singlefile-browser-release-sync';

// This function is serialized into QuickJS. Nothing from the guest is evaluated
// by the outer page or worker. No host objects or callable bridges are exposed.
function guest(input, fileName, program, legacy) {
  'use strict';
  const bytes = new Uint8Array(input);
  const compile = Function;
  const NativeDate = Date;
  globalThis.Date = class extends NativeDate {
    constructor(...args){ super(...(args.length ? args : [0])); }
    static now(){return 0;}
  };
  Math.random = () => { throw Error('Tests cannot use randomness'); };
  class TextEncoder {
    encode(value='') {
      const s=String(value), b=new Uint8Array(s.length*3);
      let i=0;
      for (let j=0;j<s.length;j++){
        let c=s.codePointAt(j);
        if(c>65535) j++;
        if(c>=0xd800 && c<=0xdfff)c=0xfffd;
        if(c<128) b[i++]=c;
        else {
          if(c<2048) b[i++]=192|(c>>6);
          else{
            if(c<65536)b[i++]=224|(c>>12);
            else { b[i++]=240|(c>>18); b[i++]=128|((c>>12)&63); }
            b[i++]=128|((c>>6)&63);
          }
          b[i++]=128|(c&63);
        }
      }
      return b.subarray(0,i);
    }
  }
  class TextDecoder {
    decode(b){
      let s='',i=0,chars=[];
      while(i<b.length) {
        let c=b[i++];
        if(c>127) {
          if(c<194||c>244)throw Error('Invalid UTF-8');
          let n=c<224 ? 1 : c<240 ? 2 : 3;
          const min=[0,128,2048,65536][n];
          c &= 63>>n;
          while(n--){
            if(i>=b.length || (b[i]&192)!==128)throw Error('Invalid UTF-8');
            c=(c<<6)|(b[i++]&63);
          }
          if(c<min||c>0x10ffff||(c>=0xd800&&c<=0xdfff))throw Error('Invalid UTF-8');
        }
        chars.push(c);
        if(chars.length===512){s+=String.fromCodePoint(...chars);chars=[];}
      }
      return (s+String.fromCodePoint(...chars)).replace(/^\uFEFF/,'');
    }
  }
  globalThis.TextEncoder=TextEncoder;
  globalThis.TextDecoder=TextDecoder;
  const text=()=>new TextDecoder().decode(bytes);
  if (!legacy) {
    const check=compile('bytes','text','json','"use strict";\n'+program);
    const result=check(bytes,text,()=>JSON.parse(text()));
    if (typeof result!=='boolean') throw Error('Expected a boolean');
    return result;
  }
  // Compatibility mode for portable, single-file published checks. Only the
  // selected byte array can be read. No filesystem, actual process or console.
  function same(path){if(path!==fileName)throw Error('Unknown file');}
  const fs = Object.freeze({
    statSync(path){same(path);return {size:bytes.length};},
    readFileSync(path,encoding){same(path);return encoding==='utf8'?text():bytes.slice();}
  });
  let passed=false,failed=false;
  const output={log(label){if(label==='PASS')passed=true;},error(label){if(label==='FAIL')failed=true;}};
  const proc={argv:['node','check.cjs',fileName],exitCode:0};
  const read=name=>{if(name==='node:fs')return fs;throw Error('Unsupported module');};
  compile('require','process','console',program)(read,proc,output);
  if(passed && !failed && proc.exitCode===0)return true;
  if(failed && !passed && proc.exitCode===1)return false;
  throw Error('No definitive result');
}

export async function evaluate({bytes,fileName,program,legacy}) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength>16*1024*1024 ||
      typeof fileName!=='string' || !fileName || fileName.length>255 ||
      typeof program!=='string' || !program.trim() || program.includes('\0') ||
      new TextEncoder().encode(program).length>196608 || typeof legacy!=='boolean') throw Error('input');
  const lib=await newQuickJSWASMModuleFromVariant(engine);
  const runtime=lib.newRuntime();
  runtime.setMemoryLimit(128*1024*1024);
  runtime.setMaxStackSize(512*1024);
  const until=performance.now()+30000;
  let dead=false;
  runtime.setInterruptHandler(()=> (dead ||= performance.now()>until));
  const vm=runtime.newContext();
  try{
    const compiled=vm.evalCode('('+guest.toString()+')','portable-test.js',{type:'global'});
    if(compiled.error){compiled.error.dispose();throw Error('engine');}
    const args=[compiled.value];
    try{
      args.push(vm.newArrayBuffer(bytes));args.push(vm.newString(fileName));args.push(vm.newString(program));
      const result=vm.callFunction(args[0],vm.undefined,args[1],args[2],args[3],legacy?vm.true:vm.false);
      if(result.error){result.error.dispose();throw Error(dead?'timeout':'invalid');}
      try {
        if(dead || performance.now()>until || vm.typeof(result.value)!=='boolean')throw Error('invalid');
        return vm.eq(result.value,vm.true);
      } finally {result.value.dispose();}
    } finally {for(const h of args)h.dispose();}
  } finally {vm.dispose();runtime.dispose();}
}
