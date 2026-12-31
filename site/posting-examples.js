/* "Example" buttons (owner, Dec 31): each opens a short guide with the format to use. */
(() => {
  "use strict";
  const dialog = document.querySelector("[data-example-dialog]"), title = document.querySelector("[data-example-title]"), body = document.querySelector("[data-example-body]");
  if (!dialog) return;
  const tr = (en, es) => document.documentElement.lang === "es" ? es : en;
  const TEST = `import assert from "node:assert";
import { readFileSync } from "node:fs";

const page = readFileSync("index.html", "utf8");

assert(page.includes("<form"), "The page needs a contact form");
assert(page.includes("viewport"), "The page must work on mobile");`;
  const SCHEMA = `{
  "type": "object",
  "required": ["link", "summary"],
  "properties": {
    "link": { "type": "string" },
    "summary": { "type": "string" }
  }
}`;
  const guides = {
    criteria: () => [tr("Success criteria", "Criterios de éxito"), [
      ["p", tr("Write one result per line. Each one should be something you can check with a yes or a no.", "Escribe un resultado por línea. Cada uno debe poder revisarse con un sí o un no.")],
      ["h", tr("Example", "Ejemplo")],
      ["code", tr("The page loads in less than 3 seconds on mobile\nIt includes a contact form that sends an email\nThe text is in English and Spanish\nIt is delivered as a public link", "La página carga en menos de 3 segundos en el celular\nIncluye un formulario de contacto que manda un correo\nEl texto está en inglés y en español\nSe entrega con un enlace público")],
      ["h", tr("Avoid", "Evita")],
      ["code", tr("Make it look nice", "Que se vea bonito")],
    ]],
    tests: () => [tr("Your test and evidence", "Tu prueba y la evidencia"), [
      ["h", tr("Upload your test", "Sube tu prueba")],
      ["p", tr("A file that checks the delivery and fails when something is wrong. For example, test.mjs:", "Un archivo que revisa la entrega y falla si algo está mal. Por ejemplo, test.mjs:")],
      ["code", TEST],
      ["p", tr("It must run on its own, without internet. JavaScript, Python or JSON, up to 20 KB.", "Debe correr solo, sin internet. JavaScript, Python o JSON, hasta 20 KB.")],
      ["h", tr("Evidence schema (optional)", "Esquema de evidencia (opcional)")],
      ["p", tr("A JSON file with the information each delivery must include. For example, schema.json:", "Un archivo JSON con los datos que debe traer cada entrega. Por ejemplo, schema.json:")],
      ["code", SCHEMA],
    ]],
  };
  title.toggleAttribute("data-i18n-skip", true); body.toggleAttribute("data-i18n-skip", true);
  for (const button of document.querySelectorAll("[data-example]")) button.addEventListener("click", () => {
    const [name, parts] = guides[button.dataset.example]();
    title.textContent = name;
    body.replaceChildren(...parts.map(([kind, value]) => {
      const node = document.createElement({ p: "p", h: "h3", code: "pre" }[kind]);
      node.textContent = value; if (kind === "code") node.tabIndex = 0; return node;
    }));
    dialog.showModal(); dialog.scrollTop = 0; title.focus();
  });
  document.querySelector("[data-example-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
})();
