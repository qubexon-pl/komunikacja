"use strict";
// Fotoksiążka (Phase 5c): desktop photo book editor with a print-ready PDF (trim + bleed, safe margin, resolution).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
function load() { const ctx = {}; vm.runInNewContext(read("assets/app.photobook.js"), ctx); return ctx.PVBook; }

test("print settings are checked: known formats, custom size, bleed, safe margin and resolution within limits", () => {
  const { settings } = load();
  assert.deepEqual({ ...settings({ format: "a4l" }) }, { format: "a4l", w: 297, h: 210, bleed: 3, safe: 10, dpi: 300, minDpi: 200 });
  const c = settings({ format: "custom", w: 1000, h: 50, bleed: 40, safe: -3, dpi: 72, minDpi: 999 });
  assert.equal(c.format, "custom"); assert.equal(c.w, 500); assert.equal(c.h, 90); assert.equal(c.bleed, 10); assert.equal(c.safe, 0); assert.equal(c.dpi, 150); assert.equal(c.minDpi, 400);
});

test("frames stay inside the safe margin and leave room for a caption", () => {
  const { settings, frames } = load(), s = settings({ format: "a4l", safe: 10 });
  for (const l of ["one", "two", "three", "four", "text"]) {
    for (const f of frames(l, s, true)) {
      assert.ok(f.x >= 10 && f.y >= 10, l); assert.ok(f.x + f.w <= 287.01 && f.y + f.h <= 200.01, l);
    }
  }
  assert.equal(frames("four", s, false).length, 4);
  assert.ok(frames("one", s, true)[0].h < frames("one", s, false)[0].h, "a caption takes a strip at the bottom");
  const portrait = frames("two", settings({ format: "a4p" }), false);
  assert.equal(portrait[0].x, portrait[1].x, "two photos stack on a portrait page");
});

test("photos are cropped to fill their frame and their print resolution is measured", () => {
  const { cover, effDpi } = load();
  assert.deepEqual({ ...cover(4000, 3000, 100, 100) }, { sx: 500, sy: 0, sw: 3000, sh: 3000 });
  assert.deepEqual({ ...cover(3000, 4000, 200, 100) }, { sx: 0, sy: 1250, sw: 3000, sh: 1500 });
  assert.equal(effDpi(4000, 3000, 100, 100), 762);
  assert.ok(effDpi(400, 300, 277, 190) < 200, "a small preview on a full page is flagged");
});

test("a new book: cover, illustration, photos four to a page, visited places and the map; spreads pair pages after the cover", () => {
  const { newBook, spreads } = load(), ph = "abcdefg".split("").map(k => ({ key: k }));
  const b = newBook(ph, { title: "Rzym", art: true, places: 3, map: true });
  assert.deepEqual([...b.pages.map(p => p.kind)], ["cover", "art", "photos", "photos", "places", "map"]);
  assert.deepEqual([...b.pages[0].slots], ["a"]); assert.equal(b.pages[0].caption, "Rzym");
  assert.deepEqual([...b.pages[2].slots], ["b", "c", "d", "e"]); assert.equal(b.pages[3].layout, "two");
  assert.deepEqual([...newBook([], {}).pages.map(p => p.kind)], ["cover"]);
  assert.deepEqual(JSON.parse(JSON.stringify(spreads(6))), [[0], [1, 2], [3, 4], [5]]);
});

test("the PDF has one page per book page, MediaBox = BleedBox (trim + bleed), TrimBox inset by the bleed and a correct xref", () => {
  const { pdfParts } = load();
  const jpeg = new Uint8Array([255, 216, 255, 217]);
  const parts = pdfParts([{ jpeg, px: [100, 70], trim: [297, 210], bleed: 3 }, { jpeg, px: [100, 70], trim: [297, 210], bleed: 3 }]);
  const buf = Buffer.concat(parts.map(p => Buffer.from(p))), txt = buf.toString("latin1");
  assert.ok(txt.startsWith("%PDF-1.4"));
  assert.equal((txt.match(/\/Type \/Page /g) || []).length, 2);
  assert.match(txt, /\/MediaBox \[0 0 858\.9 612\.28\] \/BleedBox \[0 0 858\.9 612\.28\] \/TrimBox \[8\.5 8\.5 850\.39 603\.78\]/);
  assert.match(txt, /\/Filter \/DCTDecode \/Length 4 >>/);
  const xref = +/startxref\n(\d+)/.exec(txt)[1];
  assert.equal(txt.slice(xref, xref + 4), "xref");
  for (const m of txt.matchAll(/^(\d{10}) 00000 n $/gm)) assert.match(txt.slice(+m[1]), /^\d+ 0 obj\n/);
});

test("the editor opens from the trip on a computer only; phones keep the gallery; the files are loaded and cached", () => {
  const app = read("assets/app.js"), html = read("index.html"), sw = read("assets/app.sw.js"), js = read("assets/app.photobook.js");
  assert.match(app, /if\(e\.target\.closest\('\[data-tw-photobook\]'\) && window\.PVBook && matchMedia\('\(min-width:1024px\)'\)\.matches && f\.tid && !f\.shared\)\{ PVBook\.open\(photoBookCtx\(f\)\); return; \}/);
  assert.match(app, /function photoBookCtx\(f\)/);
  assert.match(html, /<script src="\/assets\/app\.photobook\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/assets\/app\.photobook\.css">/);
  assert.match(sw, /'\/assets\/app\.photobook\.js', '\/assets\/app\.photobook\.css'/);
  assert.match(js, /draggable="true" data-pb-photo=/, "photos can be dragged into frames");
  assert.match(js, /B\.slot >= 0\) put\(B\.page, B\.slot, x\.dataset\.pbPhoto\)/, "keyboard: choose a frame, then a photo");
  assert.match(js, /Opisy: Wikipedia \(CC BY-SA 4\.0\)/, "place descriptions keep their attribution in print");
  assert.doesNotMatch(js, /\bimport\b|require\(/, "no new dependencies");
});
