/* "Use a browser extension" and "Use my AI app" on the posting page (owner, Dec 29).
 * A web page cannot list a person's extensions or apps. This checks what the browser does allow:
 * the public file an extension exposes, and whether the app takes the focus after its own link opens.
 * Nothing is checked before the person picks a logo, and nothing is sent or stored. */
(() => {
  "use strict";
  const form = document.getElementById("bounty-composer-form");
  const extensions = form?.querySelector("[data-ai-extensions]"), apps = form?.querySelector("[data-ai-apps]");
  if (!extensions || !apps) return;
  const STORE = "https://chromewebstore.google.com/detail/";
  const EXTENSIONS = {
    chatgpt: { name: "ChatGPT", id: "hehggadaopoacecdllhhajmbjkdcmajg", store: STORE + "chatgpt/hehggadaopoacecdllhhajmbjkdcmajg", files: [] },
    claude: { name: "Claude", id: "fcoeoabgfenejglbffodgkkbkcdhcgfn", store: STORE + "claude/fcoeoabgfenejglbffodgkkbkcdhcgfn",
      files: ["assets/accessibility-tree.js-D39zjmMD.js"] },
  };
  const encoded = (base, name, text) => base + (base.includes("?") ? "&" : "?") + name + "=" + encodeURIComponent(text);
  // Each app's documented link for a new chat with the text ready. The person reviews and sends it.
  const APPS = {
    chatgpt: { name: "ChatGPT", get: "https://chatgpt.com/download", web: text => encoded("https://chatgpt.com/", "prompt", text),
      link: text => encoded(encoded("codex://threads/new", "prompt", text), "browserUrl", "https://agentizable.ai/post.html?from=webmcp") },
    claude: { name: "Claude", get: "https://claude.com/download", web: text => encoded("https://claude.ai/new", "q", text),
      link: text => encoded("claude://claude.ai/new", "q", text) },
    antigravity: { name: "Antigravity", get: "https://antigravity.google/download", link: text => encoded("antigravity://open", "prompt", text) },
    cursor: { name: "Cursor", get: "https://cursor.com/download", link: text => encoded("cursor://anysphere.cursor-deeplink/prompt", "text", text) },
  };
  const LINK_LIMIT = 2000; // Windows drops longer app links without a message.
  const phone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
  const spanish = () => document.documentElement.lang === "es";
  const say = (node, en, es) => { node.textContent = spanish() ? es : en; };
  const press = (group, chosen) => { for (const button of group.querySelectorAll(".ai-choice")) button.setAttribute("aria-pressed", String(button === chosen)); };
  let turn = 0;

  async function installed(extension) {
    if (document.querySelector(`[src*="${extension.id}"], [href*="chrome-extension://${extension.id}"]`)) return true;
    for (const file of extension.files) {
      try { if ((await fetch(`chrome-extension://${extension.id}/${file}`)).ok) return true; } catch (_) { /* Not visible to this page. */ }
    }
    return false;
  }

  const extensionStatus = form.querySelector("[data-ai-extension-status]"), storeLink = form.querySelector("[data-ai-extension-link]");
  for (const button of extensions.querySelectorAll("[data-ai-extension]")) button.addEventListener("click", async () => {
    const extension = EXTENSIONS[button.dataset.aiExtension], id = ++turn;
    press(extensions, button);
    storeLink.hidden = true;
    if (phone()) { say(extensionStatus, "Extensions work on a computer.", "Las extensiones funcionan en computadora."); return; }
    say(extensionStatus, "Checking…", "Comprobando…");
    const found = await installed(extension);
    if (id !== turn) return;
    if (found) { say(extensionStatus, `${extension.name} is installed. Open it and select Continue.`, `${extension.name} está instalada. Ábrela y elige Continuar.`); return; }
    say(extensionStatus, `We couldn’t confirm ${extension.name}. If you have it, open it and select Continue.`,
      `No pudimos confirmar ${extension.name}. Si ya la tienes, ábrela y elige Continuar.`);
    storeLink.href = extension.store;
    storeLink.hidden = false;
  });

  function shortPrompt(link) {
    const start = "Help me post a project on https://agentizable.ai/post.html. Read https://agentizable.ai/llms.txt first. "
      + "Ask me one question at a time and fill in the form or give me the draft. Do not publish or pay without my approval.";
    let idea = [...(form.querySelector("#bounty-composer-input")?.value || "").trim()];
    for (;;) {
      const text = idea.length ? `${start} My idea: ${idea.join("")}` : start;
      if (link(text).length <= LINK_LIMIT || !idea.length) return text;
      idea = idea.slice(0, Math.floor(idea.length * .8));
    }
  }
  // The window loses the focus when the app, or the browser's "Open app?" question, comes up.
  function leaves(milliseconds) {
    return new Promise(resolve => {
      const finish = value => { clearTimeout(timer); removeEventListener("blur", yes); document.removeEventListener("visibilitychange", hidden); resolve(value); };
      const yes = () => finish(true), hidden = () => { if (document.hidden) finish(true); };
      const timer = setTimeout(() => finish(false), milliseconds);
      addEventListener("blur", yes); document.addEventListener("visibilitychange", hidden);
    });
  }
  function open(url) {
    const anchor = document.createElement("a");
    anchor.href = url; anchor.hidden = true;
    document.body.append(anchor); anchor.click(); anchor.remove();
  }
  const appStatus = form.querySelector("[data-ai-app-status]"), appLink = form.querySelector("[data-ai-app-link]");
  for (const button of apps.querySelectorAll("[data-ai-app]")) button.addEventListener("click", async () => {
    const app = APPS[button.dataset.aiApp], id = ++turn;
    press(apps, button);
    appLink.hidden = true;
    // The full instructions go to the clipboard, because an app link only holds a short text.
    navigator.clipboard?.writeText(form.querySelector("[data-ai-prompt]")?.value || "").catch(() => { /* The prompt stays below to copy. */ });
    if (phone() && app.web) { window.open(app.web(shortPrompt(app.web)), "_blank", "noopener,noreferrer"); appStatus.textContent = ""; return; }
    say(appStatus, `Opening ${app.name}…`, `Abriendo ${app.name}…`);
    const left = leaves(3000);
    open(app.link(shortPrompt(app.link)));
    const opened = await left;
    if (id !== turn) return;
    if (opened) { say(appStatus, `Continue in ${app.name}.`, `Continúa en ${app.name}.`); return; }
    say(appStatus, `We couldn’t find ${app.name} on this computer.`, `No encontramos ${app.name} en este equipo.`);
    appLink.href = app.get;
    appLink.hidden = false;
  });
  // Cursor and Antigravity open from a computer.
  if (phone()) for (const key of ["antigravity", "cursor"]) apps.querySelector(`[data-ai-app="${key}"]`).hidden = true;
  window.addEventListener("agent-bounties:language", () => { turn++; extensionStatus.textContent = appStatus.textContent = ""; storeLink.hidden = appLink.hidden = true; });
})();
