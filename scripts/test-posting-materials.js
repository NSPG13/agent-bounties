"use strict";
// Files (optional): the approved allowlist and limits answer early and plainly in the browser.
// The API enforces the same rules; these checks only stop a file before it is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const materials = require("../site/posting-materials.js");

const MB = 1024 * 1024;
const file = (name, size = 10) => ({ name, size });
const none = { files: 0, images: 0 };

test("the approved document and image types are accepted", () => {
  const names = ["brief.pdf", "plan.docx", "costs.xlsx", "deck.pptx", "notes.txt", "README.md", "rows.csv", "data.json", "a.png", "b.JPG", "c.jpeg", "d.webp"];
  assert.equal(materials.check(names.slice(0, 4).map((n) => file(n)), none, "en"), null);
  assert.equal(materials.check(names.slice(4, 8).map((n) => file(n)), none, "en"), null);
  assert.equal(materials.check(names.slice(8).map((n) => file(n)), none, "en"), null);
});

test("archives, programs, scripts, active content and macro files are refused", () => {
  for (const name of ["a.zip", "a.7z", "a.rar", "setup.exe", "run.sh", "x.js", "page.html", "logo.svg", "old.doc", "macro.docm", "sheet.xlsm", "noext"]) {
    assert.match(materials.check([file(name)], none, "en"), /not accepted/, name);
  }
  assert.match(materials.check([file("a.zip")], none, "es"), /no se admite/);
});

test("sizes and counts follow the approved limits, counting what is already attached", () => {
  assert.equal(materials.check([file("a.pdf", 10 * MB)], none, "en"), null);
  assert.match(materials.check([file("a.pdf", 10 * MB + 1)], none, "en"), /larger than 10 MB/);
  assert.equal(materials.check([file("a.png", 5 * MB)], none, "en"), null);
  assert.match(materials.check([file("a.png", 5 * MB + 1)], none, "en"), /larger than 5 MB/);
  assert.match(materials.check([file("a.pdf", 0)], none, "en"), /empty/);
  assert.equal(materials.check([file("a.pdf")], { files: 5, images: 4 }, "en"), null);
  assert.match(materials.check([file("a.pdf")], { files: 6, images: 0 }, "en"), /up to 6 files/);
  assert.match(materials.check([file("a.png")], { files: 0, images: 4 }, "en"), /up to 4 images/);
  assert.match(materials.check(["1", "2", "3", "4", "5"].map((n) => file(`${n}.webp`)), none, "es"), /hasta 4 imágenes/);
  assert.deepEqual(materials.LIMITS, { files: 6, fileBytes: 10 * MB, images: 4, imageBytes: 5 * MB });
});

test("each file shows its type and a readable size", () => {
  assert.deepEqual(materials.typeOf("Plan.DOCX"), ["Word", "Word", false]);
  assert.deepEqual(materials.typeOf("photo.jpeg"), ["JPEG image", "Imagen JPEG", true]);
  assert.equal(materials.typeOf("setup.exe"), null);
  assert.equal(materials.sizeLabel(25, "en"), "25 B");
  assert.equal(materials.sizeLabel(1536, "en"), "1.5 KB");
  assert.equal(materials.sizeLabel(10 * MB, "en"), "10 MB");
  assert.equal(materials.sizeLabel(1536, "es"), "1,5 KB");
});
