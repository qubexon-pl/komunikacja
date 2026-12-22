"use strict";

// Sightseeing: "Gotowe" next to each place (asks for a photo when there is none), "Edytuj" once done,
// "Pełny ekran" instead of the assistant, the selected place without a border.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("timeline: Gotowe / Edytuj next to the place", () => {
  const pl = read("assets/app.places.js");
  assert.match(pl, /data-pl-done="\$\{esc\(e\.id\)\}" data-pl-name=/);
  assert.match(pl, /data-pl-edit="\$\{esc\(e\.id\)\}" data-pl-name=/);
});

test("sightseeing mode: full screen instead of the assistant", () => {
  const pl = read("assets/app.places.js");
  assert.doesNotMatch(pl, /t\('Asystent','Assistant'\)/);
  assert.match(pl, /data-run-full aria-pressed="\$\{full\}"/);
  assert.match(pl, /<section class="run act\$\{full\?' act-full':''\}"/);
});

test("Gotowe checks the photos of the place; the question offers a photo, done without one, or undo when editing", () => {
  const app = read("assets/app.js");
  assert.match(app, /TripPhotos\.placeCounts\(f\.tid\)[\s\S]{0,200}if\(m && !\(m\.get\(id\)>0\)\)\{ XP\.doneAsk=\{id, name, mode:'photo'\}/);
  assert.match(app, /if\(act==='photo'\)\{ mark\(true\); xpTakePhoto\(f, A\.id, A\.name\); \}/);
  assert.match(app, /else if\(act==='undo'\)\{ mark\(false\);/);
  assert.match(read("assets/app.ref.css"), /\.tl-visit\.sel \.tl-pick,\.tl-compact li\.tl-visit\.sel \.tl-pick\{box-shadow:none !important; border:0 !important\}/);
});
