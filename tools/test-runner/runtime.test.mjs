import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluate} from './vm-entry.mjs';
const run = (program, text = 'paid', legacy = false) => evaluate({
  program, fileName:'result.txt', bytes:new TextEncoder().encode(text).buffer, legacy
});
test('same test accepts the correct file and catches a wrong one', async () => {
  const rule='return text() === "paid";';
  assert.equal(await run(rule), true);
  assert.equal(await run(rule,'void'), false);
});
test('no host API, ambient credential, network or page access', async () => {
  assert.equal(await run('return [typeof fetch, typeof require, typeof process, typeof document, typeof postMessage, typeof WebSocket, typeof WebAssembly].every(x=>x==="undefined");'),true);
});
test('only explicit booleans produce results', async () => {
  for (const script of ['return 1;', 'throw new Error();','return Promise.resolve(true);','return "pass";', 'return Math.random();']) {
    await assert.rejects(run(script));
  }
});
test('UTF-8 and JSON preserve the intended file', async () => {
  assert.equal(await run('return json().city==="Mérida" && bytes.length>0;', '{"city":"Mérida"}'),true);
  await assert.rejects(run('return text()==="";','',true));
  await assert.rejects(evaluate({program:'return text()==="";',bytes:new Uint8Array([192]).buffer,fileName:'a',legacy:false}));
});
test('the compatibility reader only exposes one named file', async () => {
  assert.equal(await run('if(require("node:fs").readFileSync("result.txt","utf8")==="paid") console.log("PASS");','paid',true),true);
  await assert.rejects(run('require("node:fs").readFileSync("other.txt");console.log("PASS");','paid',true));
  await assert.rejects(run('console.log("PASS");process.exitCode=1;','paid',true));
});
