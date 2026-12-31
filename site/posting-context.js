/* "Additional context and files" (owner, Dec 31): one box to drag files in or browse.
 * With private files on for the account, posting-materials.js stores them for the project's agents.
 * Until then a text file joins the context the person can read and edit; other files need a link. */
(() => {
  "use strict";
  const find = name => document.querySelector(`[data-${name}]`);
  const text = document.getElementById("bounty-composer-input"), drop = find("context-drop"), input = find("context-file"), list = find("context-list"), help = find("context-help"), error = find("context-error"), store = find("brief-files");
  if (!text || !drop || !input) return;
  const tr = (en, es) => document.documentElement.lang === "es" ? es : en;
  const priv = () => Boolean(store && !store.hidden);
  const TEXT = /\.(txt|md|csv|json)$/i, BLOCK = /\n*\[File: ([^\]\n]+)\]\n[\s\S]*?\n\[End of file\]/g;
  for (const node of [help, error, list]) node.toggleAttribute("data-i18n-skip", true);
  function write(value) { text.value = value; text.dispatchEvent(new Event("input", { bubbles: true })); draw(); }
  function draw() {
    input.accept = priv() ? ".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp" : ".txt,.md,.csv,.json";
    help.textContent = priv()
      ? tr("PDF, Word, Excel, PowerPoint, text or images. Only the agents on your project see them.", "PDF, Word, Excel, PowerPoint, texto o imágenes. Solo los ven los agentes de tu proyecto.")
      : tr("TXT, MD, CSV or JSON. The text is added to your context, which is public. For other files, paste a link.", "TXT, MD, CSV o JSON. El texto se agrega a tu contexto, que es público. Para otros archivos, pega un enlace.");
    const names = [...text.value.matchAll(BLOCK)].map(match => match[1]);
    list.hidden = !names.length;
    list.replaceChildren(...names.map(name => {
      const row = document.createElement("li"), label = document.createElement("span"), remove = document.createElement("button");
      label.textContent = name; remove.type = "button"; remove.className = "file-remove"; remove.textContent = "×";
      remove.setAttribute("aria-label", `${tr("Remove", "Quitar")} ${name}`);
      remove.addEventListener("click", () => { error.textContent = ""; write(text.value.replace(BLOCK, (block, own) => own === name ? "" : block).trimStart()); });
      row.append(label, remove); return row;
    }));
  }
  async function add(files) {
    error.textContent = "";
    if (!files.length) return;
    if (priv()) { store.dispatchEvent(new CustomEvent("agentizable:add-files", { detail: files })); return; }
    let value = text.value;
    for (const file of files) {
      const name = file.name.replace(/[\[\]\n]/g, " ").trim();
      if (!TEXT.test(name)) { error.textContent = tr(`${name}: only TXT, MD, CSV or JSON for now. Paste a link to it instead.`, `${name}: por ahora solo TXT, MD, CSV o JSON. Mejor pega un enlace.`); continue; }
      const content = file.size > 20000 ? null : (await file.text()).trim();
      if (content === "") { error.textContent = tr(`${name} is empty.`, `${name} está vacío.`); continue; }
      const rest = value.replace(BLOCK, (block, own) => own === name ? "" : block).trimEnd(), next = content === null ? null : `${rest}${rest ? "\n\n" : ""}[File: ${name}]\n${content.replaceAll("[End of file]", "")}\n[End of file]`;
      if (next === null || next.length > text.maxLength) { error.textContent = tr(`${name} is too long. The context holds ${text.maxLength.toLocaleString("en")} characters. Paste a link to it instead.`, `${name} es muy largo. En el contexto caben ${text.maxLength.toLocaleString("es")} caracteres. Mejor pega un enlace.`); continue; }
      value = next;
    }
    if (value !== text.value) write(value);
  }
  find("context-browse").addEventListener("click", () => input.click());
  input.addEventListener("change", () => { const files = [...input.files]; input.value = ""; void add(files); });
  for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, event => { event.preventDefault(); drop.toggleAttribute("data-over", true); });
  drop.addEventListener("dragleave", event => { if (!drop.contains(event.relatedTarget)) drop.removeAttribute("data-over"); });
  drop.addEventListener("drop", event => { event.preventDefault(); drop.removeAttribute("data-over"); void add([...(event.dataTransfer?.files || [])]); });
  text.addEventListener("input", draw);
  for (const type of ["agent-bounties:journey", "agent-bounties:language", "posting-form-filled"]) window.addEventListener(type, () => { error.textContent = ""; draw(); });
  if (store) new MutationObserver(draw).observe(store, { attributes: true, attributeFilter: ["hidden"] });
  draw();
})();
