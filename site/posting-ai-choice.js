/* "Use a browser extension" and "Use my AI app" (owner, Dec 29 and 31): the person's own AI asks the questions, fills in the
 * project and leaves it ready to review and pay.
 * A web page can neither see nor open an extension: browsers hide them on purpose, even while one is working on the page.
 * (Claude's only listens to claude.ai.) So nobody is told that an extension is missing. A pop-up, like the browser's "Open
 * Claude?" for an app, says where to open it, and goes on by itself when a side panel makes the page narrower (owner, Jan 1).
 * An app opens with its own link, and the page can tell whether something took the focus. */
(() => {
  "use strict";
  const form = document.getElementById("bounty-composer-form");
  const extensions = form?.querySelector("[data-ai-extensions]"), apps = form?.querySelector("[data-ai-apps]");
  if (!extensions || !apps) return;
  const STORE = "https://chromewebstore.google.com/detail/";
  const EXTENSIONS = {
    chatgpt: { name: "ChatGPT", store: STORE + "chatgpt/hehggadaopoacecdllhhajmbjkdcmajg" },
    claude: { name: "Claude", store: STORE + "claude/fcoeoabgfenejglbffodgkkbkcdhcgfn" },
  };
  const encoded = (base, name, text) => base + (base.includes("?") ? "&" : "?") + name + "=" + encodeURIComponent(text);
  // Each app's documented link for a new chat with the text ready. The person reviews and sends it.
  const APPS = {
    chatgpt: { name: "ChatGPT", get: "https://chatgpt.com/download", web: text => encoded("https://chatgpt.com/", "prompt", text), link: text => encoded("codex://threads/new", "prompt", text) },
    claude: { name: "Claude", get: "https://claude.com/download", web: text => encoded("https://claude.ai/new", "q", text), link: text => encoded("claude://claude.ai/new", "q", text) },
    antigravity: { name: "Antigravity", get: "https://antigravity.google/download", link: text => encoded("antigravity://open", "prompt", text) },
    cursor: { name: "Cursor", get: "https://cursor.com/download", link: text => encoded("cursor://anysphere.cursor-deeplink/prompt", "text", text) },
  };
  const LINK_LIMIT = 2000; // Windows drops longer app links without a message.
  const spanish = () => document.documentElement.lang === "es";
  // The same questions as the form, in the same order, whichever way the person chose.
  const QUESTIONS = ["1. What's your goal?", "2. Any additional context, links or files?", "3. Who will check the work: human review or code tests?",
    "4. Human review: define the success criteria. Code tests: the test file and, if any, the evidence schema.",
    "5. Total budget and currency (USD, MXN, EUR, GBP, CAD, JPY or USDC)?", "6. Days to deliver (1 to 30)?"];
  const ANSWER = '{"goal":"","context":"","review":"human","criteria":[""],"budget":"20","currency":"usd","days":7}';
  const ask = () => `Help me post a project on Agentizable. Ask me these questions one at a time, in ${spanish() ? "Spanish" : "my language"}:\n${QUESTIONS.join("\n")}\nThen sum up my project. When I agree, `;
  const rules = "For code tests use \"review\":\"tests\" and add \"test\":{\"name\":\"\",\"content\":\"\"}. Never ask for passwords or keys. I review and pay myself.";
  const message = {
    extension: () => `${ask()}write this JSON with my answers in the box "Draft from your AI" on the open Agentizable tab (close any pop-up first) and select "Use this draft":\n${ANSWER}\n${rules}`,
    app: () => `${ask()}give me one link: https://agentizable.ai/post.html#ai-draft= followed by this JSON, URL-encoded:\n${ANSWER}\n${rules}`,
  };
  const phone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
  const say = (node, en, es) => { node.textContent = spanish() ? es : en; };
  const press = (group, chosen) => { for (const button of group.querySelectorAll(".ai-choice")) button.setAttribute("aria-pressed", String(button === chosen)); };
  const box = form.querySelector("[data-ai-options]"), prompt = form.querySelector("[data-ai-prompt]"), again = form.querySelector("[data-ai-copy]");
  let turn = 0, kind = null;

  async function copy() {
    prompt.value = message[kind]();
    try { await navigator.clipboard.writeText(prompt.value); return true; } catch (_) { return false; }
  }
  function open(way) {
    kind = way; box.toggleAttribute("data-question-off", false); again.hidden = false;
    // The extension writes in this box, so it is open and in view for it.
    box.open = way === "extension";
  }
  const extensionStatus = form.querySelector("[data-ai-extension-status]"), storeLink = form.querySelector("[data-ai-extension-link]");
  for (const button of extensions.querySelectorAll("[data-ai-extension]")) button.addEventListener("click", async () => {
    const extension = EXTENSIONS[button.dataset.aiExtension], id = ++turn;
    press(extensions, button);
    if (phone()) { say(extensionStatus, "Extensions work on a computer. On your phone, go back and choose your AI app.", "Las extensiones funcionan en computadora. En tu celular, regresa y elige tu app de IA."); storeLink.hidden = true; return; }
    open("extension");
    const copied = await copy();
    if (id !== turn) return;
    waitFor(extension, copied);
  });

  // --- the pop-up that waits for the extension
  const popup = document.querySelector("[data-extension-dialog]"), part = name => popup.querySelector(`[data-extension-${name}]`);
  const ZOOMS = [.5, .67, .75, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  // Something already takes the side of the window, unless the page's own zoom explains its width.
  const besides = () => outerWidth > 0 && !ZOOMS.some(zoom => Math.abs(outerWidth - innerWidth * zoom) <= 24 && outerHeight - innerHeight * zoom > 40 && outerHeight - innerHeight * zoom < 260) && outerWidth - innerWidth > 240;
  let waiting = null;
  function opened() {
    const extension = waiting; if (!extension) return;
    waiting = null; if (popup.open) popup.close();
    say(extensionStatus, `${extension.name} is open. Paste the message there and send it. It asks you the questions and fills in the project here.`, `${extension.name} está abierto. Pega ahí el mensaje y envíalo. Te hace las preguntas y llena aquí el proyecto.`);
    storeLink.href = extension.store; storeLink.hidden = false;
    extensionStatus.scrollIntoView({ block: "center" });
  }
  function waitFor(extension, copied) {
    waiting = extension;
    if (besides()) { opened(); return; }
    say(part("title"), `Open ${extension.name}?`, `¿Abrir ${extension.name}?`);
    say(part("copied"), copied ? "We copied the message for your AI." : "Copy the message for your AI first.", copied ? "Ya copiamos el mensaje para tu IA." : "Primero copia el mensaje para tu IA.");
    say(part("where"), `Select the extensions icon at the top right of your browser and choose ${extension.name}.`, `Elige el ícono de extensiones, arriba a la derecha de tu navegador, y luego ${extension.name}.`);
    say(part("waiting"), `Waiting for ${extension.name}…`, `Esperando a ${extension.name}…`);
    say(part("done"), "It’s open", "Ya lo abrí"); say(part("cancel"), "Cancel", "Cancelar"); say(part("copy"), "Copy message", "Copiar mensaje"); say(part("install"), "Don’t have it? Install it", "¿No la tienes? Instálala");
    part("copy").hidden = copied; part("install").href = extension.store;
    part("logo").src = `assets/solarpunk/provider-${extension === EXTENSIONS.claude ? "claude" : "openai"}.svg`; part("logo").classList.toggle("ai-logo--chatgpt", extension !== EXTENSIONS.claude);
    if (!popup.open) popup.showModal();
  }
  let width = innerWidth, outer = outerWidth, ratio = devicePixelRatio;
  addEventListener("resize", () => {
    // The same window, the same zoom and a narrower page: a side panel opened.
    const panel = waiting && Math.abs(outerWidth - outer) <= 24 && devicePixelRatio === ratio && width - innerWidth > 180;
    width = innerWidth; outer = outerWidth; ratio = devicePixelRatio;
    if (panel) opened();
  });
  part("done").addEventListener("click", opened);
  part("copy").addEventListener("click", async () => { if (await copy()) { say(part("copied"), "We copied the message for your AI.", "Ya copiamos el mensaje para tu IA."); part("copy").hidden = true; } });
  const cancel = () => { if (waiting) { waiting = null; turn++; press(extensions, null); again.hidden = true; box.toggleAttribute("data-question-off", true); } };
  part("cancel").addEventListener("click", () => { cancel(); popup.close(); });
  popup.addEventListener("close", cancel);

  // The window loses the focus when the app, or the browser's "Open app?" question, comes up.
  function leaves(milliseconds) {
    return new Promise(resolve => {
      const finish = value => { clearTimeout(timer); removeEventListener("blur", yes); document.removeEventListener("visibilitychange", hidden); resolve(value); };
      const yes = () => finish(true), hidden = () => { if (document.hidden) finish(true); };
      const timer = setTimeout(() => finish(false), milliseconds);
      addEventListener("blur", yes); document.addEventListener("visibilitychange", hidden);
    });
  }
  function launch(url) {
    const anchor = document.createElement("a");
    anchor.href = url; anchor.hidden = true;
    document.body.append(anchor); anchor.click(); anchor.remove();
  }
  const appStatus = form.querySelector("[data-ai-app-status]"), appLink = form.querySelector("[data-ai-app-link]"), appSteps = form.querySelector("[data-ai-app-steps]");
  for (const button of apps.querySelectorAll("[data-ai-app]")) button.addEventListener("click", async () => {
    const app = APPS[button.dataset.aiApp], id = ++turn;
    press(apps, button);
    appLink.hidden = true;
    open("app");
    void copy();
    const text = message.app();
    appSteps.hidden = false;
    if (phone() && app.web) { window.open(app.web(text), "_blank", "noopener,noreferrer"); say(appStatus, `Continue in ${app.name}.`, `Continúa en ${app.name}.`); return; }
    say(appStatus, `Opening ${app.name}…`, `Abriendo ${app.name}…`);
    const left = leaves(3000), url = app.link(text);
    launch(url.length <= LINK_LIMIT ? url : app.link(spanish() ? "Pega aquí el mensaje de Agentizable" : "Paste the Agentizable message here"));
    const opened = await left;
    if (id !== turn) return;
    if (opened) { say(appStatus, `Continue in ${app.name}.`, `Continúa en ${app.name}.`); return; }
    say(appStatus, `We couldn’t open ${app.name} on this computer.`, `No pudimos abrir ${app.name} en este equipo.`);
    appLink.href = app.get;
    appLink.hidden = false;
  });
  again.addEventListener("click", async () => {
    const done = await copy(), status = kind === "app" ? appStatus : extensionStatus;
    if (done) say(status, "Message copied. Paste it in your AI.", "Mensaje copiado. Pégalo en tu IA.");
    else say(status, "Select the message below and copy it.", "Selecciona el mensaje de abajo y cópialo.");
  });
  // Another way to prepare it starts over with its own logos.
  for (const choice of form.querySelectorAll("[data-brief-mode-choice]")) choice.addEventListener("click", () => {
    turn++; kind = null;
    for (const node of [extensionStatus, appStatus]) node.textContent = "";
    for (const node of [storeLink, appLink, appSteps, again]) node.hidden = true;
    box.toggleAttribute("data-question-off", true); press(extensions, null); press(apps, null);
  });
  box.toggleAttribute("data-question-off", true);
  // Cursor and Antigravity open from a computer.
  if (phone()) for (const key of ["antigravity", "cursor"]) apps.querySelector(`[data-ai-app="${key}"]`).hidden = true;
  window.addEventListener("agent-bounties:language", () => { turn++; extensionStatus.textContent = appStatus.textContent = ""; if (kind) prompt.value = message[kind](); });
  window.AgentizableAIMessage = Object.freeze({ extension: message.extension, app: message.app, LINK_LIMIT });
})();
