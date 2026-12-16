# Portable file tests

Open [Check Work](https://agentizable.ai/check-work.html#create) to write a test, ask the available on-device language model for a draft or copy the prompt into your own AI. A browser that does not provide an installed model can still create, import and run every supported test. Review generated code and try both a known correct file and one with a deliberate mistake. Tests can be incomplete or written to accept everything.

A portable test is a UTF-8 JSON file of at most 256 KiB. A small example follows.

```json
{
  "format": "agentizable/file-test-v1",
  "title": "At least 20 lines and a Returns heading",
  "file": "report.txt",
  "program": "const lines = text().trim().split(/\\r?\\n/); return lines.length >= 20 && lines.some(line => line.trim() === 'Returns');"
}
```

The program is the body of a synchronous JavaScript function. It gets a Uint8Array called `bytes`, a strict UTF-8 reader `text()` and a JSON reader `json()`. Only a boolean return is a verdict. Keep results deterministic. Network calls, imports, user interface APIs, timers and host files are unavailable. An error, invalid result, cancellation or timeout yields no verdict. The optional compatibility adapter supports narrowly defined single-file published tests with a virtual read-only file and explicit PASS or FAIL conventions. It does not provide a general Node environment.

Share the exact test file. Every reader can inspect the script and compare the SHA-256 fingerprints of the test and the work file. Reformatting a JSON file changes its fingerprint. A local report is unsigned and cannot authorize payment or select a prize winner. Never rely on someone else's report instead of rerunning the original test.

## Rebuild the browser asset

Use Node 24 with npm. From this directory run the following.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node build.mjs ../../site/test-worker.js
node --test runtime.test.mjs
```

The dependency lock pins QuickJS and esbuild. The static site serves one same-origin worker containing the JS interpreter in WebAssembly. The guest has no host functions. Each run gets its own worker, a 128 MiB guest heap, a 512 KiB stack, a 30 second execution limit and an outer termination timer. The browser does not upload the work or call a hosted model. New runtime builds must be reviewed and tested before use. A matching UI release alone does not qualify an authoritative checker.
