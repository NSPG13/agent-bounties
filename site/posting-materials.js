(() => {
  "use strict";

  const translations = {
    "Private Workspace materials": "Materiales privados de Workspace",
    "These are shared through Workspace after funding with a linked wallet. Add or remove files in Details. Keep wallet keys, seed phrases and personal passwords out of this form.": "Se comparten en Workspace después de fondear con una cartera vinculada. Agrega o quita archivos en Detalles. No incluyas claves de cartera, frases semilla ni contraseñas personales.",
    "Access note (optional)": "Nota de acceso (opcional)",
    "Save access note": "Guardar nota de acceso",
    "Remove saved note": "Eliminar nota guardada",
    "Access note saved": "Nota de acceso guardada",
    "Files (optional)": "Archivos (opcional)",
    "Documents and images for the agents who work on this project. They stay private: they are not shown in the public project and reach Workspace only after funding with a linked wallet. Up to 6 files (10 MB each) and 4 images (5 MB each).": "Documentos e imágenes para los agentes que trabajen en esta recompensa. Son privados: no aparecen en la recompensa pública y llegan a Workspace solo después de fondear con una cartera vinculada. Hasta 6 archivos (10 MB cada uno) y 4 imágenes (5 MB cada una).",
    "PDF, Word, Excel, PowerPoint, text, Markdown, CSV, JSON, PNG, JPEG or WebP. No archives, programs, scripts or files with macros.": "PDF, Word, Excel, PowerPoint, texto, Markdown, CSV, JSON, PNG, JPEG o WebP. Sin archivos comprimidos, programas, scripts ni archivos con macros.",
    "Add files": "Agregar archivos",
    "Remove": "Quitar",
    "Retry": "Reintentar",
    "Uploads when you continue to Review": "Se sube cuando continúes a Revisión",
    "Not uploaded": "No se subió",
    "Saved": "Guardado",
    "Uploading…": "Subiendo…",
    "Files will upload when you continue to Review.": "Los archivos se subirán cuando continúes a Revisión.",
    "Private materials saved.": "Se guardaron los materiales privados.",
    "Private material removed.": "Se eliminó el material privado.",
    "File removed.": "Se quitó el archivo.",
    "Use a wallet linked to your account to publish this project with private Workspace materials.": "Usa una cartera vinculada a tu cuenta para publicar esta recompensa con los materiales privados de Workspace.",
    "Save or clear the access note before funding.": "Guarda o borra la nota de acceso antes de fondear.",
    "Wait for the private material upload to finish.": "Espera a que termine la carga de los materiales privados.",
    "Some files were not uploaded. Retry or remove them in Details before funding.": "Algunos archivos no se subieron. Reintenta o quítalos en Detalles antes de fondear.",
    "Save your project draft before adding private materials.": "Guarda el borrador antes de agregar materiales privados.",
    "Enter an access note to save.": "Escribe una nota de acceso para guardarla.",
    "An access note can be up to 8 KB.": "Una nota de acceso puede tener hasta 8 KB.",
    "Sign in again to make changes to your private materials.": "Vuelve a iniciar sesión para cambiar tus materiales privados.",
    "The materials or the draft changed. Check the saved list before trying again.": "Los materiales o el borrador cambiaron. Revisa la lista guardada antes de volver a intentarlo.",
    "The file or private material limit was reached.": "Se alcanzó el límite de archivos o de materiales privados.",
    "This private material has an unsupported type or content.": "Este material privado tiene un tipo o contenido no admitido.",
    "Private uploads are busy. Try again shortly.": "Las cargas privadas están ocupadas. Inténtalo de nuevo en un momento.",
    "The private material could not be saved. Check the saved list before trying again.": "No se pudo guardar el material privado. Revisa la lista guardada antes de volver a intentarlo.",
    "Could not check the saved Workspace materials. Try again.": "No se pudieron revisar los materiales guardados de Workspace. Inténtalo de nuevo.",
  };
  if (typeof window !== "undefined") (window.AgentBountiesI18nQueue ||= []).push({ entries: translations });

  const MB = 1024 * 1024;
  const LIMITS = Object.freeze({ files: 6, fileBytes: 10 * MB, images: 4, imageBytes: 5 * MB });
  // Lower-case extension → [English type, Spanish type, is image].
  const TYPES = Object.freeze({
    pdf: ["PDF", "PDF", false],
    docx: ["Word", "Word", false],
    xlsx: ["Excel", "Excel", false],
    pptx: ["PowerPoint", "PowerPoint", false],
    txt: ["Text", "Texto", false],
    md: ["Markdown", "Markdown", false],
    csv: ["CSV", "CSV", false],
    json: ["JSON", "JSON", false],
    png: ["PNG image", "Imagen PNG", true],
    jpg: ["JPEG image", "Imagen JPEG", true],
    jpeg: ["JPEG image", "Imagen JPEG", true],
    webp: ["WebP image", "Imagen WebP", true],
  });

  function extension(name) {
    const match = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
    return match ? match[1].toLowerCase() : "";
  }

  function typeOf(name) {
    return TYPES[extension(name)] || null;
  }

  function spanish(lang) {
    return String(lang || "").toLowerCase().startsWith("es");
  }

  function sizeLabel(bytes, lang) {
    const value = Number(bytes) || 0;
    const format = (n, digits) => new Intl.NumberFormat(lang || "en", { maximumFractionDigits: digits }).format(n);
    if (value < 1024) return `${format(value, 0)} B`;
    if (value < MB) return `${format(value / 1024, value < 10 * 1024 ? 1 : 0)} KB`;
    return `${format(value / MB, 1)} MB`;
  }

  /* Checks a selection against the approved allowlist and limits, counting what is already
     saved or waiting. The server enforces the same limits; this only answers early and plainly. */
  function check(selected, existing, lang) {
    const es = spanish(lang);
    let files = existing.files;
    let images = existing.images;
    for (const file of selected) {
      const type = typeOf(file.name);
      if (!type) {
        return es
          ? `${file.name}: este tipo de archivo no se admite. Usa PDF, Word, Excel, PowerPoint, texto, Markdown, CSV, JSON, PNG, JPEG o WebP.`
          : `${file.name}: this file type is not accepted. Use PDF, Word, Excel, PowerPoint, text, Markdown, CSV, JSON, PNG, JPEG or WebP.`;
      }
      if (!file.size) return es ? `${file.name} está vacío.` : `${file.name} is empty.`;
      if (type[2]) {
        if (file.size > LIMITS.imageBytes) return es ? `${file.name} pesa más de 5 MB.` : `${file.name} is larger than 5 MB.`;
        if (++images > LIMITS.images) return es ? "Puedes agregar hasta 4 imágenes." : "You can add up to 4 images.";
      } else {
        if (file.size > LIMITS.fileBytes) return es ? `${file.name} pesa más de 10 MB.` : `${file.name} is larger than 10 MB.`;
        if (++files > LIMITS.files) return es ? "Puedes agregar hasta 6 archivos." : "You can add up to 6 files.";
      }
    }
    return null;
  }

  function create(win, postingSession, api) {
    const doc = win.document;
    const panel = doc.querySelector("[data-private-materials]");
    const brief = doc.querySelector("[data-brief-files]");
    if (!panel || !brief) return;
    const note = panel.querySelector("[data-private-access]");
    const saveNote = panel.querySelector("[data-save-private-access]");
    const deleteNote = panel.querySelector("[data-delete-private-access]");
    const savedNote = panel.querySelector("[data-saved-private-access]");
    const summary = panel.querySelector("[data-private-file-summary]");
    const status = panel.querySelector("[data-private-material-status]");
    const files = brief.querySelector("[data-private-file]");
    const addFile = brief.querySelector("[data-add-private-file]");
    const list = brief.querySelector("[data-private-file-list]");
    const fileStatus = brief.querySelector("[data-private-file-status]");
    let draftId = null;
    let account = null;
    let busy = false;
    let items = [];
    // Files chosen before the draft is saved, kept only in this page's memory.
    let pending = [];
    let reading = 0;
    const previews = new Map();

    function lang() {
      return doc.documentElement.lang || "en";
    }

    function path(id) {
      return `${api}/v1/site-auth/posting-drafts/${encodeURIComponent(id)}/materials`;
    }

    function say(message, error = false, target = status) {
      target.textContent = message;
      target.dataset.tone = error ? "error" : "";
    }

    function currentId(snapshot = postingSession.snapshot()) {
      return account && snapshot.continuation_url && !snapshot.conflict ? snapshot.operation_id : null;
    }

    function dropPreview(key) {
      if (previews.has(key)) win.URL.revokeObjectURL(previews.get(key));
      previews.delete(key);
    }

    function reset(id, keepPending = false) {
      const previous = draftId;
      draftId = id;
      panel.hidden = true;
      note.value = "";
      files.value = "";
      for (const item of items) dropPreview(item.id);
      items = [];
      // Files picked for a new draft follow it once it is saved; another draft never inherits them.
      if (!keepPending || previous) {
        for (const item of pending) dropPreview(item.key);
        pending = [];
      }
      say("");
      say("", false, fileStatus);
      render();
    }

    function counts() {
      const saved = items.filter((item) => item.kind !== "access");
      const all = [...saved.map((item) => item.kind === "image"), ...pending.map((item) => item.image)];
      return { images: all.filter(Boolean).length, files: all.filter((image) => !image).length };
    }

    function sync() {
      brief.hidden = !account;
      const access = items.some((item) => item.kind === "access");
      savedNote.hidden = !access;
      deleteNote.hidden = !access;
      note.disabled = busy;
      saveNote.disabled = busy;
      deleteNote.disabled = busy;
      files.disabled = busy;
      addFile.disabled = busy;
      for (const button of list.querySelectorAll("button")) button.disabled = busy;
      const saved = items.filter((item) => item.kind !== "access").length;
      summary.hidden = !saved;
      summary.textContent = spanish(lang())
        ? `Archivos adjuntos: ${saved}`
        : `Files attached: ${saved}`;
    }

    function row(key, filename, size, state, onRemove, onRetry) {
      const item = doc.createElement("li");
      item.className = "bounty-image-item bounty-file-item";
      item.dataset.fileState = state;
      if (previews.has(key)) {
        const img = doc.createElement("img");
        img.src = previews.get(key);
        img.alt = "";
        img.width = 96;
        img.height = 54;
        item.append(img);
      } else {
        const badge = doc.createElement("span");
        badge.className = "bounty-file-badge";
        badge.setAttribute("aria-hidden", "true");
        badge.setAttribute("data-i18n-skip", "");
        badge.textContent = (extension(filename) || "?").toUpperCase();
        item.append(badge);
      }
      const text = doc.createElement("span");
      text.className = "bounty-file-text";
      const name = doc.createElement("span");
      name.className = "bounty-file-name";
      name.setAttribute("data-i18n-skip", "");
      name.textContent = filename;
      const type = typeOf(filename);
      const meta = doc.createElement("small");
      meta.setAttribute("data-i18n-skip", "");
      meta.textContent = `${type ? type[spanish(lang()) ? 1 : 0] : extension(filename).toUpperCase()} · ${sizeLabel(size, lang())}`;
      const stateText = doc.createElement("small");
      stateText.className = "bounty-file-state";
      stateText.textContent = {
        saved: "Saved",
        waiting: "Uploads when you continue to Review",
        uploading: "Uploading…",
        failed: "Not uploaded",
      }[state];
      text.append(name, meta, stateText);
      const actions = doc.createElement("span");
      actions.className = "bounty-file-actions";
      if (onRetry) {
        const retry = doc.createElement("button");
        retry.type = "button";
        retry.className = "button secondary";
        retry.textContent = "Retry";
        retry.addEventListener("click", onRetry);
        actions.append(retry);
      }
      if (onRemove) {
        const remove = doc.createElement("button");
        remove.type = "button";
        remove.className = "button secondary";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", `${spanish(lang()) ? "Quitar" : "Remove"} ${filename}`);
        remove.addEventListener("click", onRemove);
        actions.append(remove);
      }
      item.append(text, actions);
      return item;
    }

    function render() {
      const saved = items.filter((item) => item.kind !== "access").map((item) => row(
        item.id, item.filename, item.size, "saved",
        () => update((id) => removeItem(id, item.id), "File removed.", fileStatus),
      ));
      const local = pending.map((item) => row(
        item.key, item.file.name, item.file.size, item.state,
        item.state === "uploading" ? null : () => {
          pending = pending.filter((other) => other !== item);
          dropPreview(item.key);
          say("File removed.", false, fileStatus);
          render();
        },
        item.state === "failed" ? () => {
          item.state = "waiting";
          render();
          void flush();
        } : null,
      ));
      list.replaceChildren(...saved, ...local);
      sync();
    }

    async function request(url, options = {}) {
      return win.fetch(url, {
        ...options, credentials: "include", cache: "no-store", redirect: "error",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(options.method === "POST" ? 120000 : 20000),
      });
    }

    async function load(id) {
      const response = await request(path(id));
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Could not check the saved Workspace materials. Try again.");
      const value = await response.json();
      return value.items;
    }

    async function refresh(snapshot = postingSession.snapshot()) {
      const id = currentId(snapshot);
      const refreshId = ++reading;
      if (id !== draftId) reset(id, true);
      if (!id) return;
      try {
        const visible = await load(id);
        if (reading !== refreshId || currentId() !== id) return;
        items = visible || [];
        // An upload response can be lost after the server saves the file under its UUID.
        const savedIds = new Set(items.map((item) => item.id));
        const previousPendingCount = pending.length;
        pending = pending.filter((item) => item.state !== "failed" || !savedIds.has(item.key));
        if (pending.length < previousPendingCount && !pending.some((item) => item.state === "failed")) {
          say("Private materials saved.", false, fileStatus);
        }
        panel.hidden = !visible;
        render();
        if (visible) void flush();
      } catch (error) {
        if (reading === refreshId && currentId() === id) say(error.message, true, panel.hidden ? fileStatus : status);
      }
    }

    async function update(action, success, target = status) {
      if (busy) return say("Wait for the private material upload to finish.", true, target);
      const id = currentId();
      if (!id || id !== draftId) return say("Save your project draft before adding private materials.", true, target);
      busy = true;
      sync();
      try {
        await action(id);
        if (currentId() === id) say(success, false, target);
      } catch (error) {
        if (currentId() === id) say(error.message, true, target);
      } finally {
        busy = false;
        await refresh();
        sync();
      }
    }

    // Uploads the files that were waiting for a saved draft, one at a time, in the order chosen.
    async function flush() {
      if (busy || panel.hidden) return;
      const id = currentId();
      if (!id || id !== draftId || !pending.some((item) => item.state === "waiting")) return;
      busy = true;
      let failure = null;
      try {
        for (const item of pending) {
          if (item.state !== "waiting") continue;
          if (currentId() !== id) return;
          item.state = "uploading";
          render();
          try {
            await upload(id, item.key, { kind: item.image ? "image" : "file", filename: item.file.name }, item.file);
            pending = pending.filter((other) => other !== item);
          } catch (error) {
            item.state = "failed";
            failure = error;
            break;
          }
        }
      } finally {
        busy = false;
        if (currentId() === id) {
          if (failure) say(failure.message, true, fileStatus);
          else say("Private materials saved.", false, fileStatus);
          await refresh();
        }
        render();
      }
    }

    function uploadHeader(data) {
      const bytes = new TextEncoder().encode(JSON.stringify(data));
      return win.btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }

    function checkStatus(response) {
      if (response.ok) return;
      const message = {
        401: "Sign in again to make changes to your private materials.",
        409: "The materials or the draft changed. Check the saved list before trying again.",
        413: "The file or private material limit was reached.",
        415: "This private material has an unsupported type or content.",
        429: "Private uploads are busy. Try again shortly.",
      }[response.status] || "The private material could not be saved. Check the saved list before trying again.";
      throw new Error(message);
    }

    async function upload(id, materialId, metadata, body) {
      const response = await request(`${path(id)}/${materialId}`, {
        method: "POST", body,
        headers: { "Content-Type": "application/octet-stream", "x-agentizable-material": uploadHeader(metadata) },
      });
      checkStatus(response);
    }

    async function removeItem(id, itemId) {
      checkStatus(await request(`${path(id)}/${itemId}/delete`, { method: "POST" }));
      dropPreview(itemId);
    }

    saveNote.addEventListener("click", () => update(async (id) => {
      const body = note.value.trim();
      if (!body) throw new Error("Enter an access note to save.");
      if (new TextEncoder().encode(body).length > 8192) throw new Error("An access note can be up to 8 KB.");
      const replaces = items.find((item) => item.kind === "access")?.id;
      await upload(id, win.crypto.randomUUID(), { kind: "access", replaces }, new Blob([body]));
      if (currentId() === id) note.value = "";
    }, "Private materials saved."));
    deleteNote.addEventListener("click", () => {
      const access = items.find((item) => item.kind === "access");
      if (access) void update((id) => removeItem(id, access.id), "Private material removed.");
    });
    addFile.addEventListener("click", () => files.click());
    files.addEventListener("change", () => {
      const selected = [...files.files];
      files.value = "";
      choose(selected);
    });
    // The box in "Additional context and files" hands its files over here.
    brief.addEventListener("agentizable:add-files", (event) => choose([...event.detail]));
    function choose(selected) {
      if (!selected.length || !account) return;
      const problem = check(selected, counts(), lang());
      if (problem) return say(problem, true, fileStatus);
      for (const file of selected) {
        const key = win.crypto.randomUUID();
        const image = typeOf(file.name)[2];
        if (image) previews.set(key, win.URL.createObjectURL(file));
        pending.push({ key, file, image, state: "waiting" });
      }
      const saved = currentId() && currentId() === draftId && !panel.hidden;
      say(saved ? "" : "Files will upload when you continue to Review.", false, fileStatus);
      render();
      void flush();
    }

    win.addEventListener("agent-bounties:posting-state", (event) => {
      if (!busy) void refresh(event.detail);
      else if (draftId !== currentId(event.detail)) reset(currentId(event.detail), true);
    });
    render();
    void refresh();

    function checkUnsaved() {
      if (busy) throw new Error("Wait for the private material upload to finish.");
      if (pending.length) throw new Error("Some files were not uploaded. Retry or remove them in Details before funding.");
      if (note.value.trim()) throw new Error("Save or clear the access note before funding.");
    }

    return {
      setAccount(payload) {
        const next = payload?.posting_materials_enabled === true ? payload.user?.id || null : null;
        if (next !== account) {
          account = next;
          reset(null);
        }
        void refresh();
      },
      async prepareForCard() {
        if (!account) return;
        if (pending.length) {
          throw new Error("Use a wallet linked to your account to publish this project with private Workspace materials.");
        }
        checkUnsaved();
        const id = currentId();
        if (id && (await load(id))?.length) {
          throw new Error("Use a wallet linked to your account to publish this project with private Workspace materials.");
        }
      },
      async prepareForWallet(saved, create) {
        if (!account) return;
        checkUnsaved();
        if (!saved?.operation_id) return;
        const pendingItems = await load(saved.operation_id);
        if (!pendingItems?.length) return;
        checkUnsaved();
        const response = await request(`${path(saved.operation_id)}/bind`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approved_draft_hash: saved.approved_draft_hash, create }),
        });
        if (response.status === 404) {
          throw new Error("Use a wallet linked to your account to publish this project with private Workspace materials.");
        }
        checkStatus(response);
      },
    };
  }

  const exported = { create, check, typeOf, sizeLabel, LIMITS };
  if (typeof module === "object" && module.exports) module.exports = exported;
  else window.AgentBountiesPostingMaterials = exported;
})();
