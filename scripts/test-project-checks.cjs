"use strict";
// Exercise the exact portable programs exported by the homepage without a service or an account.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const api = require("../site/project-checks.js");
const sample = require("../site/project-samples.js");
if (!globalThis.crypto) globalThis.crypto = webcrypto;

test("each project has a downloadable test and a separate sample generator", () => {
  const markup = fs.readFileSync(path.join(__dirname,"../site/index.html"),"utf8");
  const projects = Array.from(markup.matchAll(/role="tabpanel"[^>]+data-project="([^"]+)"/g), m => m[1]);
  assert.equal(projects.length, 7);
  assert.deepEqual(projects, Object.keys(api.files));
  for (const key of ["code", "plan", "work", "inputs"]) {
    assert.equal(markup.split('data-get="' + key + '"').length - 1, projects.length);
  }
});

for (const [id, name] of Object.entries(api.files)) {
  test(id + " runs the same rules in the browser, the plan and the downloaded test", async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentizable-project-"));
    t.after(() => fs.rmSync(directory, {force:true, recursive:true}));
    const plan = await api.plan(id);
    const [contents, tests] = plan.checks;
    assert.deepEqual(contents.rule.paths, [name]);
    assert.equal(tests.rule.checker, "published_tests_v1");
    assert.equal(tests.purpose, "required");
    const code = api.portable(id);
    assert.equal(code, tests.rule.benchmark_files["check.cjs"]);
    assert.equal(tests.rule.benchmark_sha256, "sha256:" + createHash("sha256")
      .update(JSON.stringify(tests.rule.benchmark_files)).digest("hex"));
    fs.writeFileSync(path.join(directory,"check.cjs"),code);
    const run = (...args) => spawnSync(process.execPath, ["check.cjs",...args],
      {cwd:directory, encoding:"utf8", timeout:15000, maxBuffer:16777216});
    const inputs = run("--inputs");
    assert.equal(inputs.status,0,inputs.stderr);
    assert.equal(inputs.stdout, JSON.stringify(api.project(id).inputs()));
    fs.writeFileSync(path.join(directory,"inputs.json"),inputs.stdout);
    const good = sample(id), wrong = sample(id,true);
    for (const [bytes, status] of [[good,0],[wrong,1],[good.subarray(0,350),1],[Buffer.from('{"status":"passed"}'),1]]) {
      if (status === 0) assert.equal(api.test(id,bytes),true);
      else assert.throws(() => api.test(id,bytes));
      fs.writeFileSync(path.join(directory,name),bytes);
      const result = run();
      assert.equal(result.status,status,result.stderr);
      assert.match(status ? result.stderr : result.stdout, status ? /^FAIL/ : /^PASS/);
      if (!status) assert.equal(run(name,"inputs.json").status,0);
    }
  });
}
