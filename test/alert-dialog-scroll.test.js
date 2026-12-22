"use strict";

// Price alert on a phone: the form scrolls inside the dialog, so "Zapisz" can be reached; the hint is translated.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("dialogs scroll inside on phones", () => {
  assert.match(read("index.html"), /id="alertModal"[^>]*>\n  <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">/);
  const css = read("assets/app.ref.css");
  assert.match(css, /#alertModal \.modal-body\{flex:1 1 auto; min-height:0; overflow-y:auto;/);
  assert.match(css, /\.modal \.modal-content>\.modal-body\{flex:1 1 auto; min-height:0; overflow-y:auto;/);
  assert.match(read("assets/app.js"), /L2\('Proponujemy limit o 10% niższy od dzisiejszej ceny\.','We suggest a limit 10% below today’s price\.'\)/);
});

test("phones: dialogs cover the whole screen, also on the trip page", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /\.modal\{top:0 !important; bottom:var\(--kb-overlap,0px\) !important; z-index:1075 !important\}/);
  assert.match(css, /html body\.pv-trip-dash \.modal\.show:not\(\.ask-layer\)\{top:0 !important;/);
});

test("phones: sheets, the Zapytaj layer and app windows also cover the top bars", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /html body :is\(\.tp-sheet-layer,\.pv-sheet-layer\),html body\.pv-trip-dash :is\(\.tp-sheet-layer,\.pv-sheet-layer\)\{top:0 !important;/);
  assert.match(css, /html body \.ask-layer\{top:0 !important;/);
  assert.match(css, /html body :is\(\.ag-modal,\.xp-set-modal\)\{padding:0 0 env\(safe-area-inset-bottom,0px\) !important\}/);
});
