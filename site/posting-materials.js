(() => {
  "use strict";

  const translations = {
    "Private Workspace materials": "Materiales privados de Workspace",
    "These are shared through Workspace after funding with a linked wallet. Keep wallet keys, seed phrases and personal passwords out of this form.": "Se comparten en Workspace después de fondear con una cartera vinculada. No incluyas claves de cartera, frases semilla ni contraseñas personales.",
    "Access note (optional)": "Nota de acceso (opcional)",
    "Save access note": "Guardar nota de acceso",
    "Remove saved note": "Eliminar nota guardada",
    "Access note saved": "Nota de acceso guardada",
    "Files (optional)": "Archivos (opcional)",
    "Up to 6 files (10 MB each) and 4 images (5 MB each).": "Hasta 6 archivos (10 MB cada uno) y 4 imágenes (5 MB cada una).",
    "Add files": "Agregar archivos",
    "Private materials saved.": "Se guardaron los materiales privados.",
    "Private material removed.": "Se eliminó el material privado.",
    "Use a wallet linked to your account to publish this bounty with private Workspace materials.": "Usa una cartera vinculada a tu cuenta para publicar esta recompensa con los materiales privados de Workspace.",
    "Save or clear the access note before funding.": "Guarda o borra la nota de acceso antes de fondear.",
    "Wait for the private material upload to finish.": "Espera a que termine la carga de los materiales privados.",
    "Save your bounty draft before adding private materials.": "Guarda el borrador antes de agregar materiales privados.",
  };
  (window.AgentBountiesI18nQueue ||= []).push({ entries: translations });

  function create(win, postingSession, api) {
    const doc = win.document;
    const panel = doc.querySelector("[data-private-materials]");
    if (!panel) return;
    const note = panel.querySelector("[data-private-access]");
    const saveNote = panel.querySelector("[data-save-private-access]");
    const deleteNote = panel.querySelector("[data-delete-private-access]");
    const savedNote = panel.querySelector("[data-saved-private-access]");
    const files = panel.querySelector("[data-private-file]");
    const addFile = panel.querySelector("[data-add-private-file]");
    const list = panel.querySelector("[data-private-file-list]");
    const status = panel.querySelector("[data-private-material-status]");
    let draftId = null;
    let account = null;
    let busy = false;
    let items = [];
    let reading = 0;
    const previews = new Map();

    function path(id) {
      return `${api}/v1/site-auth/posting-drafts/${encodeURIComponent(id)}/materials`;
    }

    function say(message, error = false) {
      status.textContent = message;
      status.dataset.tone = error ? "error" : "";
    }

    function currentId(snapshot = postingSession.snapshot()) {
      return account && snapshot.continuation_url && !snapshot.conflict ? snapshot.operation_id : null;
    }

    function reset(id) {
      draftId = id;
      panel.hidden = true;
      note.value = "";
      files.value = "";
      items = [];
      say("");
      for (const url of previews.values()) win.URL.revokeObjectURL(url);
      previews.clear();
      sync();
    }

    function sync() {
      const access = items.some((item) => item.kind === "access");
      savedNote.hidden = !access;
      deleteNote.hidden = !access;
      note.disabled = busy;
      saveNote.disabled = busy;
      deleteNote.disabled = busy;
      files.disabled = busy;
      addFile.disabled = busy;
      for (const button of list.querySelectorAll("button")) button.disabled = busy;
    }

    function render() {
      list.replaceChildren(...items.filter((item) => item.kind !== "access").map((item) => {
        const row = doc.createElement("li");
        row.className = "bounty-image-item";
        if (previews.has(item.id)) {
          const img = doc.createElement("img");
          img.src = previews.get(item.id);
          img.alt = "";
          img.width = 96;
          img.height = 54;
          row.append(img);
        }
        const label = doc.createElement("span");
        label.setAttribute("data-i18n-skip", "");
        label.textContent = `${item.filename} · ${new Intl.NumberFormat(doc.documentElement.lang).format(item.size)} B`;
        const remove = doc.createElement("button");
        remove.type = "button";
        remove.textContent = "Remove";
        remove.className = "button secondary";
        remove.addEventListener("click", () => update((id) => removeItem(id, item.id), "Private material removed."));
        row.append(label, remove);
        return row;
      }));
      sync();
    }

    async function request(url, options = {}) {
      return win.fetch(url, {
        ...options, credentials: "include", cache: "no-store", redirect: "error",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000),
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
      if (id !== draftId) reset(id);
      if (!id) return;
      try {
        const visible = await load(id);
        if (reading !== refreshId || currentId() !== id) return;
        items = visible || [];
        panel.hidden = !visible;
        render();
      } catch (error) {
        if (reading === refreshId && currentId() === id && !panel.hidden) say(error.message, true);
      }
    }

    async function update(action, success) {
      if (busy) return;
      const id = currentId();
      if (!id || id !== draftId) return say("Save your bounty draft before adding private materials.", true);
      busy = true;
      sync();
      try {
        await action(id);
        if (currentId() === id) say(success);
      } catch (error) {
        if (currentId() === id) say(error.message, true);
      } finally {
        busy = false;
        await refresh();
        sync();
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
      if (previews.has(itemId)) win.URL.revokeObjectURL(previews.get(itemId));
      previews.delete(itemId);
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
      if (!selected.length) return;
      void update(async (id) => {
        for (const file of selected) {
          if (currentId() !== id) return;
          const image = /\.(png|jpe?g|webp)$/i.test(file.name);
          const item = win.crypto.randomUUID();
          await upload(id, item, { kind: image ? "image" : "file", filename: file.name }, file);
          if (image && currentId() === id) previews.set(item, win.URL.createObjectURL(file));
        }
      }, "Private materials saved.");
    });

    win.addEventListener("agent-bounties:posting-state", (event) => {
      if (!busy) void refresh(event.detail);
      else if (draftId !== currentId(event.detail)) reset(currentId(event.detail));
    });
    void refresh();

    function checkUnsaved() {
      if (busy) throw new Error("Wait for the private material upload to finish.");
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
        checkUnsaved();
        const id = currentId();
        if (id && (await load(id))?.length) {
          throw new Error("Use a wallet linked to your account to publish this bounty with private Workspace materials.");
        }
      },
      async prepareForWallet(saved, create) {
        if (!account) return;
        checkUnsaved();
        if (!saved?.operation_id) return;
        const pending = await load(saved.operation_id);
        if (!pending?.length) return;
        checkUnsaved();
        const response = await request(`${path(saved.operation_id)}/bind`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approved_draft_hash: saved.approved_draft_hash, create }),
        });
        if (response.status === 404) {
          throw new Error("Use a wallet linked to your account to publish this bounty with private Workspace materials.");
        }
        checkStatus(response);
      },
    };
  }

  window.AgentBountiesPostingMaterials = { create };
})();
