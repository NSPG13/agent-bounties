/* Bounty images (optional): up to four images with required alt text, uploaded through the
   signed-in POST /v1/site-auth/bounty-images. An uploaded image is only stored; it becomes part of
   a bounty when its digest is in the published terms (`images`), so the review card and the
   funding steps carry exactly what this box shows. A bounty uses either these uploads or the
   single image approved in an AI conversation, never both.
   Step 0 of private bounty materials (Dec 2026): images are OFF. The box stays hidden and no image
   reaches the terms unless a page sets `window.AgentBountiesImagesEnabled = true` before this
   script runs; the API upload and read routes are off by default too (AB_BOUNTY_IMAGES). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) api.start(root, root.document);
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const API = "https://api.agentizable.ai";
  const MAX_IMAGES = 4, MAX_BYTES = 5 * 1024 * 1024, MAX_ALT = 500;
  const TYPES = ["image/png", "image/jpeg", "image/webp"];
  const SHA = /^[0-9a-f]{64}$/;
  /** Images are off unless explicitly turned on; read on each call so tests can toggle it. */
  const enabled = () => globalThis.AgentBountiesImagesEnabled === true;

  function utf8Length(text) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  /** Validates image references for the terms. Returns [] when absent; throws on anything the
   * domain would reject, so a draft never reaches review with an unusable image. */
  function normalize(value) {
    if (value == null) return [];
    // With images off, a draft saved earlier with images keeps everything else and drops them.
    if (!enabled()) return [];
    if (!Array.isArray(value)) throw new Error("images must be a list of uploaded images.");
    if (value.length > MAX_IMAGES) throw new Error(`Add at most ${MAX_IMAGES} images.`);
    const seen = new Set();
    return value.map((entry, index) => {
      const n = index + 1;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`Image ${n} is not a valid uploaded image.`);
      if (entry.source !== "creator_upload") throw new Error(`Image ${n} must be an image uploaded on Agentizable.`);
      const alt = String(entry.alt_text ?? "").trim();
      if (!alt) throw new Error(`Add alt text to image ${n}: describe what it shows.`);
      // The terms count UTF-8 bytes, so accented letters use two of the 500.
      if (utf8Length(alt) > MAX_ALT) throw new Error(`The alt text of image ${n} is too long: keep it under ${MAX_ALT} bytes (accented letters count as two).`);
      const sha256 = String(entry.sha256 ?? "");
      if (!SHA.test(sha256)) throw new Error(`Image ${n} has an invalid digest.`);
      if (!TYPES.includes(entry.mime_type)) throw new Error(`Image ${n} must be PNG, JPEG or WebP.`);
      let url;
      try { url = new URL(String(entry.asset_url ?? "")); } catch (_) { url = null; }
      if (!url || url.protocol !== "https:" || !url.pathname.endsWith(`/v1/public/bounty-images/${sha256}`) || url.search || url.hash) {
        throw new Error(`Image ${n} must point to its uploaded copy on Agentizable.`);
      }
      if (seen.has(sha256)) throw new Error(`Image ${n} is already in the list.`);
      seen.add(sha256);
      return { source: "creator_upload", alt_text: alt, asset_url: url.toString(), sha256, mime_type: entry.mime_type };
    });
  }

  /** A plain-language reason for a failed upload; nothing about the bounty changes. */
  function uploadError(status, code) {
    if (status === 401) return "Sign in to add images. Your brief is saved.";
    if (status === 413 || code === "image_too_large") return "That image is larger than 5 MB. Choose a smaller one.";
    if (status === 415) return "Use a PNG, JPEG or WebP image.";
    if (status === 429) return "You've reached the upload limit for this hour. Try again later.";
    if (status === 503 && code === "posting_drafts_not_enabled") return "Image uploads aren't available for your account yet.";
    return "The image couldn't be uploaded. Nothing was added; try again.";
  }

  function start(win, doc) {
    const ready = () => {
      const box = doc.querySelector("[data-bounty-images]");
      if (!box) return;
      // Off: the box stays hidden and current/set/lock stay undefined, so nothing is attached.
      if (!enabled()) { box.hidden = true; return; }
      box.hidden = false;
      const file = box.querySelector("[data-bounty-image-file]");
      const add = box.querySelector("[data-bounty-image-add]");
      const list = box.querySelector("[data-bounty-image-list]");
      const status = box.querySelector("[data-bounty-image-status]");
      const note = box.querySelector("[data-bounty-image-locked]");
      let items = [], busy = false, locked = false;

      const say = (text, tone = "") => { status.textContent = text; status.dataset.tone = tone; };
      const changed = () => win.dispatchEvent(new win.CustomEvent("agent-bounties:images-changed", { detail: current() }));
      const sync = () => {
        add.disabled = busy || locked || items.length >= MAX_IMAGES;
        file.disabled = add.disabled;
        note.hidden = !locked;
      };
      function render() {
        list.replaceChildren(...items.map((item, index) => {
          const row = doc.createElement("li");
          row.className = "bounty-image-item";
          const preview = doc.createElement("img");
          preview.src = item.asset_url;
          preview.alt = item.alt_text;
          preview.loading = "lazy";
          preview.width = 96; preview.height = 54;
          const label = doc.createElement("label");
          const id = `bounty-image-alt-${index + 1}`;
          label.htmlFor = id;
          label.textContent = `Alt text for image ${index + 1}`;
          const alt = doc.createElement("input");
          alt.id = id; alt.maxLength = MAX_ALT; alt.required = true; alt.value = item.alt_text;
          alt.placeholder = "Describe what the image shows";
          alt.dataset.bountyImageAlt = "";
          alt.disabled = locked;
          alt.addEventListener("input", () => { item.alt_text = alt.value; preview.alt = alt.value; changed(); });
          const remove = doc.createElement("button");
          remove.type = "button"; remove.className = "button secondary";
          remove.textContent = "Remove";
          remove.setAttribute("aria-label", `Remove image ${index + 1}`);
          remove.disabled = locked;
          remove.addEventListener("click", () => {
            items = items.filter((other) => other !== item);
            render(); changed(); say("Image removed.");
            add.focus();
          });
          const fields = doc.createElement("div");
          fields.className = "bounty-image-fields";
          fields.append(label, alt);
          row.append(preview, fields, remove);
          return row;
        }));
        sync();
      }
      async function upload(chosen) {
        const room = MAX_IMAGES - items.length;
        busy = true; sync();
        let added = 0;
        try {
          for (const picked of chosen.slice(0, room)) {
            if (!TYPES.includes(picked.type)) { say("Use a PNG, JPEG or WebP image.", "error"); continue; }
            if (picked.size > MAX_BYTES) { say("That image is larger than 5 MB. Choose a smaller one.", "error"); continue; }
            say("Uploading image…", "pending");
            let response;
            try {
              response = await win.fetch(`${API}/v1/site-auth/bounty-images`, {
                method: "POST", credentials: "include", cache: "no-store", redirect: "error",
                headers: { Accept: "application/json", "Content-Type": picked.type }, body: picked,
              });
            } catch (_) { say(uploadError(0), "error"); continue; }
            const body = await response.json().catch(() => ({}));
            if (response.status !== 201) { say(uploadError(response.status, body?.error), "error"); continue; }
            const entry = { source: body.source, alt_text: "", asset_url: body.asset_url, sha256: body.sha256, mime_type: body.mime_type };
            try { normalize([{ ...entry, alt_text: "-" }]); } catch (_) { say(uploadError(0), "error"); continue; }
            if (items.some((item) => item.sha256 === entry.sha256)) { say("That image is already in the list."); continue; }
            items.push(entry); added += 1;
          }
        } finally {
          busy = false; render();
        }
        if (added) {
          changed();
          if (chosen.length > room) say(`Only ${MAX_IMAGES} images fit. The first ${room} were added.`, "error");
          else say(added === 1 ? "Image added. Add its alt text." : `${added} images added. Add their alt text.`, "success");
          list.querySelectorAll("[data-bounty-image-alt]")[items.length - added]?.focus();
        }
      }
      add.addEventListener("click", () => file.click());
      file.addEventListener("change", () => {
        const chosen = Array.from(file.files || []);
        file.value = "";
        if (chosen.length) upload(chosen);
      });
      /** The images to attach, alt text as typed; the composer validates them on review. */
      function current() { return items.map((item) => ({ ...item })); }
      function set(value) {
        const next = Array.isArray(value) ? value.slice(0, MAX_IMAGES).filter((item) => item && SHA.test(String(item.sha256 || ""))).map((item) => ({
          source: "creator_upload", alt_text: String(item.alt_text || ""), asset_url: String(item.asset_url || ""), sha256: item.sha256, mime_type: item.mime_type,
        })) : [];
        // Restoring the brief this box just saved must not rebuild the inputs someone is typing in.
        if (JSON.stringify(next) === JSON.stringify(items)) return;
        items = next;
        render();
      }
      /** A bounty with an image approved in an AI conversation cannot add uploads. */
      function lock(value) { locked = Boolean(value); render(); }
      Object.assign(win.AgentBountiesImages, { current, set, lock });
      render();
    };
    // post.html loads this script after the box, and the workspace restores the saved brief right
    // after it: set up now when the box exists, so that restoration finds set().
    if (doc.readyState !== "loading" || doc.querySelector("[data-bounty-images]")) ready();
    else doc.addEventListener("DOMContentLoaded", ready, { once: true });
  }

  const api = { normalize, uploadError, start, utf8Length, enabled, MAX_IMAGES, MAX_BYTES, MAX_ALT, TYPES };
  if (typeof window !== "undefined") window.AgentBountiesImages = api;
  return api;
});
