/* Test file for "Code tests" (owner, Dec 29): drag it in or browse, then an automatic check before the next question.
 * The check reads the file in this browser. It never runs it, sends it or decides about a person's account.
 * Continue, after a file passes, adds it to the draft; a signed-in draft is saved in the account as always.
 * Passing is not an approval: a test still needs Agentizable's approval before a project can be funded. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  root.AgentizableTestFile = api.mount(root.document);
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const MAX = 20000;
  // Things a test has no reason to do. Each has the words shown to the person, in English and Spanish.
  const UNSAFE = [
    [/\/dev\/tcp\/|\bnc\b[^\n]*\s-[a-z]*e\b|pty\.spawn|bash\s+-i\b/, "It opens a remote shell.", "Abre una consola remota."],
    [/(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, "It downloads a program and runs it.", "Descarga un programa y lo ejecuta."],
    [/\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:--no-preserve-root\s+)?["']?(?:\/|~|\$HOME)|rmtree\(\s*["'](?:\/|~)|mkfs\.|:\(\)\s*\{\s*:\|:&\s*\};:/, "It deletes files outside the project.", "Borra archivos fuera del proyecto."],
    [/\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\/etc\/shadow|(?:private[_ -]?key|seed[_ -]?phrase|mnemonic)\s*[=:]|wallet\.dat|169\.254\.169\.254/i, "It looks for keys or passwords.", "Busca llaves o contraseñas."],
    [/stratum\+tcp|xmrig|coinhive|cryptonight/i, "It mines cryptocurrency.", "Mina criptomonedas."],
    [/(?:eval|exec|Function)\s*\(\s*(?:atob|Buffer\.from|base64\.b64decode|__import__\(["']base64["']\)|bytes\.fromhex|zlib\.decompress|codecs\.decode)/, "It runs hidden code.", "Ejecuta código oculto."],
  ];
  const change = (en, es) => ({ en, es });
  const words = list => list.map(([en, es]) => change(en, es));
  function unsafe(text) { return words(UNSAFE.filter(([rule]) => rule.test(text)).map(([, en, es]) => [en, es])); }

  function definition(value) {
    const changes = [], runner = value.runner_manifest, source = value.source, command = runner?.command ?? value.command;
    const parts = Array.isArray(command) ? command : typeof command === "string" ? command.trim().split(/\s+/).filter(Boolean) : [];
    if (!parts.length || parts.some(part => typeof part !== "string" || !part.trim())) changes.push(change("Add the command that runs the test in runner_manifest.command.", "Agrega en runner_manifest.command el comando que ejecuta la prueba."));
    else if (/^(?:ba|z|da)?sh$|^cmd(?:\.exe)?$|^powershell$|^pwsh$/i.test(parts[0].split(/[\\/]/).pop())) changes.push(change("Call the test program directly, not through a shell.", "Llama directo al programa de la prueba, no por medio de una consola."));
    if (!/^[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}$/.test(runner?.image || "")) changes.push(change("Set runner_manifest.image to an image with its full sha256.", "Pon en runner_manifest.image una imagen con su sha256 completo."));
    if (source?.kind !== "github_commit" || !/^[\w.-]+\/[\w.-]+$/.test(source?.repository || "")) changes.push(change("Set source to a public GitHub repository (owner/repo).", "Pon en source un repositorio público de GitHub (dueño/repo)."));
    if (!/^[0-9a-f]{40}$/.test(source?.commit || "")) changes.push(change("Set source.commit to the full 40-character commit.", "Pon en source.commit el commit completo, de 40 caracteres."));
    if (!source?.subdirectory || /^\/|\\|(?:^|\/)\.\.?(?:\/|$)/.test(source.subdirectory)) changes.push(change("Set source.subdirectory to the folder with the tests.", "Pon en source.subdirectory la carpeta de las pruebas."));
    return changes;
  }
  function script(text, python) {
    const changes = [];
    const fails = python ? /\bassert\b|\braise\b|sys\.exit|unittest|pytest/ : /\bassert\b|\bthrow\b|process\.exit|exitCode|node:test/;
    if (!fails.test(text)) changes.push(change("Make the test fail when the work is wrong, for example with assert.", "Haz que la prueba falle si el trabajo está mal, por ejemplo con assert."));
    const network = python ? /\b(?:requests|urllib|httpx|aiohttp|socket)\b/ : /\bfetch\s*\(|(?:require\(|from\s+)["'](?:node:)?(?:https?|net|tls|dgram|axios|node-fetch|undici)["']/;
    if (network.test(text)) changes.push(change("Remove the internet requests. Tests run without a connection.", "Quita las conexiones a internet. Las pruebas corren sin conexión."));
    const asks = python ? /\binput\s*\(/ : /\bprompt\s*\(|readline/;
    if (asks.test(text)) changes.push(change("Remove the questions to the user. Tests run on their own.", "Quita las preguntas al usuario. Las pruebas corren solas."));
    return changes;
  }
  /* Returns {status: "passed" | "changes" | "unsafe", changes, benchmark?, evidence?}. */
  function analyze(name, text) {
    const extension = /\.(js|mjs|cjs|py|json)$/i.exec(name || "")?.[1].toLowerCase();
    const stop = item => ({ status: "changes", changes: [item] });
    if (!extension) return stop(change("Use a .js, .mjs, .cjs, .py or .json file.", "Usa un archivo .js, .mjs, .cjs, .py o .json."));
    if (!text.trim()) return stop(change("The file is empty. Add your test.", "El archivo está vacío. Agrega tu prueba."));
    if (text.length > MAX) return stop(change("Make the file smaller than 20 KB.", "Reduce el archivo a menos de 20 KB."));
    if (/[\0\ufffd]/.test(text)) return stop(change("Save the file as plain text (UTF-8).", "Guarda el archivo como texto simple (UTF-8)."));
    const found = unsafe(text);
    if (found.length) return { status: "unsafe", changes: found };
    if (extension !== "json") {
      const python = extension === "py", changes = script(text, python);
      if (changes.length) return { status: "changes", changes };
      const file = name.replace(/^.*[\\/]/, "").replace(/[^\w.-]+/g, "-");
      return { status: "passed", changes, benchmark: { kind: "script", command: [python ? "python" : "node", file], files: { [file]: text } } };
    }
    let value;
    try { value = JSON.parse(text); } catch (_) { return stop(change("Fix the JSON format. It can’t be read.", "Corrige el formato JSON. No se puede leer.")); }
    if (!value || typeof value !== "object" || Array.isArray(value)) return stop(change("Use one JSON object.", "Usa un solo objeto JSON."));
    const { evidence_schema: evidence, ...rest } = value, benchmark = value.benchmark ?? rest, changes = [];
    if (evidence != null && (typeof evidence !== "object" || Array.isArray(evidence))) changes.push(change("Make evidence_schema a JSON object.", "Haz que evidence_schema sea un objeto JSON."));
    changes.push(...(benchmark && typeof benchmark === "object" && !Array.isArray(benchmark) ? definition(benchmark) : definition({})));
    return changes.length ? { status: "changes", changes } : { status: "passed", changes, benchmark, evidence: evidence ?? null };
  }

  function mount(document) {
    const find = name => document.querySelector(`[data-${name}]`);
    const drop = find("test-drop"), input = find("test-file"), label = find("test-file-name"), error = find("test-error"), field = find("brief-benchmark"), schema = find("brief-evidence-schema"), dialog = find("test-check");
    if (!drop || !input || !field || !dialog) return null;
    const spanish = () => document.documentElement.lang === "es", tr = (en, es) => spanish() ? es : en;
    const title = find("test-check-title"), text = find("test-check-text"), list = find("test-check-list"), progress = find("test-check-progress"), close = find("test-check-close"), next = find("test-check-continue");
    label.toggleAttribute("data-i18n-skip", true);
    let file = null, proceed = null, passed = null, own = false;
    const remove = find("test-remove"), area = find("evidence-drop"), evidenceInput = find("evidence-file"), evidenceName = find("evidence-file-name"), evidenceError = find("evidence-error"), evidenceRemove = find("evidence-remove");
    evidenceName.toggleAttribute("data-i18n-skip", true); evidenceError.toggleAttribute("data-i18n-skip", true);
    let evidenceFile = "";
    function showEvidence() {
      const saved = schema.value.trim();
      if (!saved) evidenceFile = "";
      evidenceName.textContent = saved ? evidenceFile || tr("Schema added", "Esquema agregado") : tr("Drag your file here", "Arrastra tu archivo aquí");
      area.toggleAttribute("data-ready", Boolean(saved)); evidenceRemove.hidden = !saved;
    }
    async function takeEvidence(chosen) {
      if (!chosen) return;
      evidenceError.textContent = "";
      let value = null;
      const content = chosen.size > MAX ? "" : await chosen.text();
      try { value = JSON.parse(content); } catch (_) { /* Explained below. */ }
      if (!value || typeof value !== "object" || Array.isArray(value)) { evidenceError.textContent = tr("Use one JSON object of up to 20 KB. Example shows the format.", "Usa un solo objeto JSON de hasta 20 KB. En Ejemplo puedes ver el formato."); return; }
      evidenceFile = chosen.name; put(schema, JSON.stringify(value, null, 2)); showEvidence();
    }
    const savedName = value => { try { return Object.keys(JSON.parse(value).files || {})[0] || ""; } catch (_) { return ""; } };
    function show() {
      const saved = field.value.trim();
      label.textContent = file ? file.name : savedName(saved) ? savedName(saved) : saved ? tr("Test added", "Prueba agregada") : tr("Drag your file here", "Arrastra tu archivo aquí");
      drop.toggleAttribute("data-ready", Boolean(file || saved));
      remove.hidden = !(file || saved);
      showEvidence();
    }
    function put(node, value) { own = true; node.value = value; node.dispatchEvent(new Event("input", { bubbles: true })); own = false; }
    async function take(chosen) {
      if (!chosen) return;
      error.textContent = "";
      file = { name: chosen.name, text: chosen.size > MAX * 4 ? "x".repeat(MAX + 1) : await chosen.text() };
      put(field, ""); show();
    }
    // A wrong file can be taken out again (owner, Dec 31).
    remove.addEventListener("click", () => { file = null; error.textContent = ""; put(field, ""); show(); find("test-browse").focus(); });
    evidenceRemove.addEventListener("click", () => { evidenceError.textContent = ""; put(schema, ""); showEvidence(); find("evidence-browse").focus(); });
    find("evidence-browse").addEventListener("click", () => evidenceInput.click());
    evidenceInput.addEventListener("change", () => { void takeEvidence(evidenceInput.files[0]); evidenceInput.value = ""; });
    for (const type of ["dragenter", "dragover"]) area.addEventListener(type, event => { event.preventDefault(); area.toggleAttribute("data-over", true); });
    area.addEventListener("dragleave", event => { if (!area.contains(event.relatedTarget)) area.removeAttribute("data-over"); });
    area.addEventListener("drop", event => { event.preventDefault(); area.removeAttribute("data-over"); void takeEvidence(event.dataTransfer?.files[0]); });
    find("test-browse").addEventListener("click", () => input.click());
    input.addEventListener("change", () => { take(input.files[0]); input.value = ""; });
    for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, event => { event.preventDefault(); drop.toggleAttribute("data-over", true); });
    drop.addEventListener("dragleave", event => { if (!drop.contains(event.relatedTarget)) drop.removeAttribute("data-over"); });
    drop.addEventListener("drop", event => { event.preventDefault(); drop.removeAttribute("data-over"); take(event.dataTransfer?.files[0]); });
    // A saved draft or an AI can bring its own test.
    for (const type of ["change", "input"]) field.addEventListener(type, () => { if (!own) { if (field.value.trim()) file = null; show(); } });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => { proceed = passed = null; });
    // The file stays in this page's memory until the person selects Continue. Only then does it join the draft, which saves itself.
    next.addEventListener("click", () => {
      const go = proceed, add = passed; dialog.close();
      if (add?.benchmark) { put(field, JSON.stringify(add.benchmark)); if (add.evidence) put(schema, JSON.stringify(add.evidence, null, 2)); show(); }
      go?.();
    });
    function paint(state, changes = []) {
      progress.hidden = state !== "checking";
      close.hidden = !["changes", "unsafe"].includes(state); next.hidden = state !== "passed";
      list.hidden = !changes.length;
      list.replaceChildren(...changes.map(item => { const row = document.createElement("li"); row.textContent = tr(item.en, item.es); return row; }));
      const copy = {
        checking: [tr("Agentizable is checking your test", "Agentizable está analizando tu prueba"), ""],
        passed: [tr("Your test passed the check", "Tu prueba pasó el análisis"), tr("Continue saves it in your draft. Agentizable approves it before you can fund the project.", "Al continuar se guarda en tu borrador. Agentizable la aprueba antes de que puedas financiar el proyecto.")],
        changes: [tr("Your test needs changes", "Tu prueba necesita cambios"), tr("Fix this so it can run:", "Corrige esto para que se pueda ejecutar:")],
        unsafe: [tr("This file can’t be used", "Este archivo no se puede usar"), tr("We found something unsafe. If it’s a mistake, write to np@agentizable.ai.", "Encontramos algo peligroso. Si es un error, escribe a np@agentizable.ai.")],
      }[state];
      [title.textContent, text.textContent] = copy; text.hidden = !copy[1];
      for (const node of [title, text, list]) node.toggleAttribute("data-i18n-skip", true);
      dialog.dataset.state = state;
    }
    function review(go) {
      const saved = field.value.trim();
      if (!file && !saved) { error.textContent = tr("Add your test file.", "Agrega el archivo de tu prueba."); find("test-browse").focus(); return; }
      error.textContent = "";
      // A saved test is only checked again for unsafe content: it already passed, or an AI prepared it.
      const found = file && !saved ? analyze(file.name, file.text) : (hits => ({ status: hits.length ? "unsafe" : "passed", changes: hits }))(unsafe(saved));
      proceed = go; paint("checking"); dialog.showModal(); title.focus();
      setTimeout(() => {
        if (!dialog.open) return;
        passed = found.status === "passed" ? found : null;
        paint(found.status, found.changes); (next.hidden ? close : next).focus();
      }, 900);
    }
    for (const type of ["agent-bounties:language", "agent-bounties:journey", "posting-form-filled"]) document.defaultView.addEventListener(type, () => { if (field.value.trim() && !own) file = null; show(); });
    show();
    return { analyze, review, take, name: () => file ? file.name : field.value.trim() ? label.textContent : "" };
  }
  return { analyze, mount, MAX };
});
