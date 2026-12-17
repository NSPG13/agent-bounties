/* Landing-page interactions. No model calls, account writes, or wallet actions. */
if (typeof document !== "undefined") {
  (() => {
    const form = document.querySelector("[data-home-task]");
    const input = document.querySelector("#home-task");
    if (!form || !input) return;
    const storageKey = "agent-bounties.home-task";
    try { input.value = sessionStorage.getItem(storageKey) || ""; } catch (_) { /* Posting still works without saved text. */ }
    input.addEventListener("input", () => {
      try { sessionStorage.setItem(storageKey, input.value); } catch (_) { /* Submission reports unavailable storage. */ }
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      document.querySelector("#post-a-bounty")?.click();
    });

    const tabs = Array.from(document.querySelectorAll('.ab-project-tabs [role="tab"]'));
    const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
    const projectNote = document.querySelector(".ab-project-note");
    function selectTab(index) {
      tabs.forEach((tab, i) => {
        const active = i === index;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        panels[i].hidden = !active;
      });
      projectNote.hidden = false;
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectTab(index));
      tab.addEventListener("keydown", event => {
        const next = {ArrowLeft:(index+tabs.length-1)%tabs.length, ArrowRight:(index+1)%tabs.length,
          Home:0, End:tabs.length-1}[event.key];
        if (typeof next !== "number") return;
        event.preventDefault();
        // Browse without opening an example. Enter and Space trigger a native click.
        tab.tabIndex = -1;
        tabs[next].tabIndex = 0;
        tabs[next].focus();
      });
    });

    function download(name, value) {
      const url = URL.createObjectURL(new Blob([value], {type:"application/octet-stream"}));
      const link = document.createElement("a");
      link.href = url; link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    for (const panel of panels) {
      const id = panel.dataset.project;
      const get = selector => panel.querySelector(selector);
      const sample = get("[data-sample]"), result = get("[data-result]");
      const file = get("[data-local-file]"), local = get("[data-local-result]");
      const goal = get("[data-goal]"), copyStatus = get("[data-copy-status]");
      const api = window.AgentizableTests;
      const es = () => document.documentElement.lang === "es";
      const line = selector => get(selector).textContent.trim();
      const brief = () => [line("h3"),line(".ab-project-brief p"),line("[data-requirement]"),line("[data-scope]")].join(" ");
      function report(output, state, value) {
        output.dataset.state = state;
        output.textContent = value;
      }
      function unavailable(output) { report(output, "error", "This test could not run. No verdict."); }
      function check(output, bytes, fault = false) {
        if (!api || !bytes) return unavailable(output);
        try {
          api.test(id,bytes);
          report(output,"pass","Pass. Every agreed check passed.");
        } catch (error) {
          if (error.name === "RangeError" || error.name === "ReferenceError") return unavailable(output);
          report(output,"fail","Fail.");
          const reason = document.createElement("span");
          reason.textContent = fault ? line("[data-fault]") : "File does not meet the agreed rules.";
          output.append(" ",reason);
        }
      }
      sample.addEventListener("change", () => report(result,"","Try both samples to see what the test catches."));
      get("[data-run-sample]").addEventListener("click", () => {
        const fault = sample.value === "wrong";
        try { check(result,window.AgentizableSample(id,fault),fault); }
        catch { unavailable(result); }
      });
      file.addEventListener("change", async () => {
        const selected=file.files[0];
        report(local,"","");
        if(!selected)return;
        if(!api) return unavailable(local);
        if(selected.name!==api.files[id]) return report(local,"fail","Use the exact file name shown.");
        if(selected.size>16777216) return report(local,"error","No file was sent. Select a file up to 16 MB.");
        try {
          const bytes = new Uint8Array(await selected.arrayBuffer());
          if(file.files[0]===selected) check(local,bytes);
        } catch { unavailable(local); }
      });
      for(const button of panel.querySelectorAll("[data-get]")) button.addEventListener("click",async()=>{
        try {
          switch(button.dataset.get){
            case "work": download(api.files[id],window.AgentizableSample(id,sample.value==="wrong"));break;
            case "inputs": download(id+"-inputs.json",JSON.stringify(api.project(id).inputs()));break;
            case "code": download(id+"-test.cjs",api.portable(id));break;
            case "plan": download(id+"-plan.json",JSON.stringify(await api.plan(id)));break;
          }
        } catch { unavailable(local); }
      });
      get("[data-use-project]").addEventListener("click",()=>{
        const draft = [goal.value.trim() || brief(), es()
          ? "Antes de empezar, acordemos los datos, el formato de entrega y una prueba que cualquiera pueda repetir. Elige pruebas automáticas o revisión humana antes de depositar el premio."
          : "Before work starts, agree on the inputs, file format and a test anyone can repeat. Choose automatic tests or human review before funding."].join(" ");
        input.value=draft;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        document.querySelector("#post-a-bounty").click();
      });
      const readout=get("[data-prompt]");
      get("details").addEventListener("toggle",()=>{
        if(get("details").open && !goal.value) goal.placeholder=line("h3");
      });
      goal.addEventListener("input",()=>{readout.hidden=true;report(copyStatus,"","");});
      get("[data-copy-test]").addEventListener("click",async()=>{
        const request=goal.value.trim() || brief();
        const prompt=es()
          ? `Mi proyecto es el siguiente. ${request}\nAyúdame a crear una prueba reproducible. Usa el archivo ${id}-test.cjs solo como ejemplo. Pregúntame por los datos autorizados, la entrega, los casos límite y los criterios exactos. No envíes datos privados. Usa https://agentizable.ai/check-work#create. Escribe el cuerpo de una función síncrona de JavaScript que devuelva true o false. Usa solo bytes, text() o json(), sin importar módulos ni acceder a la red. Crea una prueba que revise el archivo entregado y que cualquiera pueda ejecutar sin conexión. Prueba una entrega válida, otra con un error y otra incompleta. Comparte el código, los datos de prueba, el plan y los resultados. Explica qué queda para revisión humana. No publiques, firmes ni pagues.`
          : `My project is the following. ${request}\nHelp me write a repeatable test. Use ${id}-test.cjs only as an example. Ask about authorized inputs, the deliverable, edge cases and exact pass conditions. Keep private data local. Use https://agentizable.ai/check-work#create. Write the body of a synchronous JavaScript function that returns true or false and can only use bytes, text() or json(). No imports or network calls. Write a test anyone can run offline against the actual work. Try a valid delivery, one with a subtle error and an incomplete one. Share the code, test inputs, Agentizable plan and results. Explain what still needs human review. Do not publish, sign or pay.`;
        readout.value=prompt;
        readout.hidden=false;
        try { await navigator.clipboard.writeText(prompt); report(copyStatus,"","Instructions copied."); }
        catch { readout.focus(); readout.select(); report(copyStatus,"","Copy the instructions below."); }
      });
    }
  })();
}

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AgentBountiesMobileAIHandoff = api;
  if (root && root.document) api.start(root, root.document);
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const WEBMCP_RETURN_URL = "https://agentizable.ai/post.html?from=webmcp";
  const MOBILE_PROVIDERS = Object.freeze({
    gpt: Object.freeze({ label: "ChatGPT", hostname: "chatgpt.com", androidPackage: "com.openai.chatgpt" }),
    claude: Object.freeze({ label: "Claude", hostname: "claude.ai", androidPackage: "com.anthropic.claude" }),
  });

  function isMobileNavigator(navigatorLike = {}) {
    const userAgent = String(navigatorLike.userAgent || "");
    return navigatorLike.userAgentData?.mobile === true
      || /Android|iPhone|iPad|iPod/i.test(userAgent)
      || (navigatorLike.platform === "MacIntel" && Number(navigatorLike.maxTouchPoints) > 1);
  }

  function isAndroidNavigator(navigatorLike = {}) {
    return /Android/i.test(String(navigatorLike.userAgent || ""));
  }

  function trustedWebUrl(provider, links) {
    const config = MOBILE_PROVIDERS[provider];
    if (!config) return null;
    try {
      const url = new URL(String(links?.webUrl || ""));
      if (url.protocol !== "https:" || url.hostname !== config.hostname || url.username || url.password) return null;
      return url.href;
    } catch (_error) {
      return null;
    }
  }

  function androidIntentUrl(webUrl, packageName) {
    const url = new URL(webUrl);
    if (url.protocol !== "https:" || !/^[a-z][a-z0-9_.]*$/i.test(String(packageName || ""))) {
      throw new Error("A trusted HTTPS app link and Android package are required.");
    }
    return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=${packageName};S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
  }

  function mobileLaunchUrl(provider, links, navigatorLike = {}) {
    const config = MOBILE_PROVIDERS[provider];
    const webUrl = trustedWebUrl(provider, links);
    if (!config || !webUrl) return null;
    return isAndroidNavigator(navigatorLike)
      ? androidIntentUrl(webUrl, config.androidPackage)
      : webUrl;
  }

  function exactPrompt(provider, links, fallback) {
    const name = provider === "gpt" ? "prompt" : "q";
    try { return new URL(links.webUrl).searchParams.get(name) || fallback; }
    catch (_error) { return fallback; }
  }

  function reviewDestination(win) {
    try {
      const candidate = win.agentBountiesAnalytics?.handoffUrl?.(WEBMCP_RETURN_URL) || WEBMCP_RETURN_URL;
      const url = new URL(candidate);
      if (url.origin === "https://agentizable.ai" && ["/post", "/post.html"].includes(url.pathname)) return url.href;
    } catch (_error) { /* The canonical first-party handoff remains available. */ }
    return WEBMCP_RETURN_URL;
  }

  function updateMobileCopy(dialog) {
    for (const button of dialog.querySelectorAll("[data-bounty-assistant]")) {
      const key = String(button.dataset.bountyAssistant || "").toLowerCase();
      const detail = button.querySelector("small");
      if (!detail) continue;
      if (MOBILE_PROVIDERS[key]) detail.textContent = "Open the mobile app";
      else if (key === "cursor") detail.textContent = "Desktop only";
    }
    const help = dialog.querySelector(".bounty-connection-help .bounty-launch-note");
    if (help) {
      help.textContent = "ChatGPT and Claude open their mobile app with the posting message ready. Send it so the assistant can open Agentizable and continue through WebMCP. If the app is unavailable, the same link opens its web version.";
    }
  }

  function setupMobileAssistantHandoff(win, doc) {
    if (!isMobileNavigator(win.navigator)) return false;
    const dialog = doc.querySelector("[data-bounty-launcher]");
    if (!dialog) return false;
    if (dialog.dataset.mobileAiHandoff === "ready") return true;

    const assistantButtons = Array.from(dialog.querySelectorAll("[data-bounty-assistant]"));
    const promptPreview = dialog.querySelector("[data-bounty-prompt]");
    const status = dialog.querySelector("[data-bounty-launch-status]");
    const customActions = dialog.querySelector("[data-bounty-custom-actions]");
    const webFallback = dialog.querySelector("[data-bounty-web-fallback]");

    updateMobileCopy(dialog);
    dialog.dataset.mobileAiHandoff = "ready";

    doc.addEventListener("click", (event) => {
      const button = event.target?.closest?.("[data-bounty-assistant]");
      if (!button || button.closest?.("[data-bounty-launcher]") !== dialog) return;
      const provider = String(button.dataset.bountyAssistant || "").toLowerCase();
      if (provider !== "cursor" && !MOBILE_PROVIDERS[provider]) return;

      const prompt = String(promptPreview?.textContent || "").trim();
      const links = win.SolarpunkHome?.bountyAssistantLinks?.(
        provider,
        prompt,
        reviewDestination(win),
      );
      if (!prompt || !links) return;

      event.preventDefault?.();
      event.stopPropagation?.();
      assistantButtons.forEach((item) => item.removeAttribute("aria-current"));
      button.setAttribute("aria-current", "true");

      if (provider === "cursor") {
        if (customActions) customActions.hidden = false;
        if (webFallback) {
          webFallback.hidden = true;
          webFallback.removeAttribute?.("href");
        }
        if (status) status.textContent = "Cursor is desktop-only. Choose ChatGPT or Claude on this phone, or copy the instructions to continue later in Cursor.";
        return;
      }

      const config = MOBILE_PROVIDERS[provider];
      const launchUrl = mobileLaunchUrl(provider, links, win.navigator);
      if (!launchUrl) return;
      if (customActions) customActions.hidden = true;
      if (promptPreview) promptPreview.textContent = exactPrompt(provider, links, prompt);
      if (webFallback) {
        webFallback.href = links.webUrl;
        webFallback.textContent = `Open ${config.label} web instead`;
        webFallback.hidden = false;
      }
      if (status) {
        status.textContent = `Opening ${config.label} with your posting message ready. Send it so ${config.label} can open Agentizable and continue through WebMCP. Nothing is posted or funded until you approve it.`;
      }

      try {
        const anchor = doc.createElement("a");
        anchor.href = launchUrl;
        anchor.hidden = true;
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
      } catch (_error) {
        win.location.assign(links.webUrl);
      }
    }, true);
    return true;
  }

  function start(win, doc) {
    return setupMobileAssistantHandoff(win, doc);
  }

  return Object.freeze({
    WEBMCP_RETURN_URL,
    androidIntentUrl,
    isAndroidNavigator,
    isMobileNavigator,
    mobileLaunchUrl,
    reviewDestination,
    setupMobileAssistantHandoff,
    start,
    trustedWebUrl,
  });
});
