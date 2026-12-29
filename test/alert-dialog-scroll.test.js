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

test("phones: dialogs are sheets from the bottom, below the status bar and above the navigation buttons", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /--sheet-gap:calc\(env\(safe-area-inset-top,0px\) \+ 24px\)/);
  assert.match(css, /html body \.modal,html body\.pv-trip-dash \.modal\.show:not\(\.ask-layer\)\{top:0 !important; bottom:var\(--kb-overlap,0px\) !important;/);
  assert.match(css, /html body \.modal \.modal-dialog\{[^}]*padding-top:var\(--sheet-gap\); align-items:flex-end !important\}/);
  assert.match(css, /html body \.modal \.modal-content\{height:auto;[^}]*padding-bottom:env\(safe-area-inset-bottom,0px\); border-radius:20px 20px 0 0 !important\}/);
  assert.doesNotMatch(read("assets/app.mobile.css"), /\.modal-content\{min-height:100%/, "a short dialog does not fill the screen");
});

test("phones: the trip page's sheets and the app's own windows keep the same gap", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /html body :is\(\.tp-sheet-layer,\.pv-sheet-layer\),html body\.pv-trip-dash :is\(\.tp-sheet-layer,\.pv-sheet-layer\)\{top:0 !important;[^}]*padding:var\(--sheet-gap\) 0 0;/);
  assert.match(css, /html body \.ask-layer\{top:0 !important;/);
  assert.match(css, /html body \.xp-modal \.xp-modal-box\{[^}]*max-height:calc\(100dvh - var\(--sheet-gap\) - env\(safe-area-inset-bottom,0px\) - var\(--kb-overlap,0px\)\) !important;/);
});
