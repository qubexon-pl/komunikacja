"use strict";

// Trip page → Plan → Dni: a day with sightseeing lists its places, each with a camera (the photo is stored with
// that place), and has "Rozpocznij zwiedzanie" that opens the day's sightseeing mode. Phones: round "+" to pick places.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("day places with a camera and a start button", () => {
  const app = read("assets/app.js"), td = read("assets/app.tripdash.js");
  assert.match(app, /quick:\{icon:'camera', label:L2\('Zdjęcie','Photo'\), attrs:`data-xp-photo="\$\{esc\(p\.id\)\}" data-xp-photo-name=/);
  assert.match(app, /run:`data-tw-run="\$\{esc\(g\.day\)\}"`, runLabel:going\?L2\('Kontynuuj zwiedzanie'/);
  assert.match(app, /const twr=e\.target\.closest\('\[data-tw-run\]'\);[^\n]*\n    XP\.days\.set\(`\$\{TRIPV\.id\}\|\$\{key\}`, day\); XP\.tab='plan'; twSetTab\(f,'sights'\);/);
  assert.match(app, /const twph=e\.target\.closest\('#tripPage \.tw-days \[data-xp-photo\]'\); if\(twph && f\.trip\)\{ if\(xpPhotosOn\(f\)\) xpTakePhoto\(f, twph\.dataset\.xpPhoto/);
  assert.match(td, /const runBtn=d=>d\.run\?`<button type="button" class="tw-runbtn" \$\{d\.run\}>/);
});

test("phones: Wybierz is a round + button, the name stays for screen readers", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /\.xa-row \.xa-add\{width:44px; height:44px;/);
  assert.match(css, /\.xa-row \.xa-add>span\{display:none\}/);
  assert.match(read("assets/app.explore.js"), /data-xp-add="\$\{esc\(a\.id\)\}" aria-label=/);
});
