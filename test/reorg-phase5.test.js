"use strict";

// Reorganization phase 5 (pages/Podroze, Alerty, Komunikacja, Zdjecia) and navigation (section 8).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const html = read("index.html"), app = read("assets/app.js"), css = read("assets/app.ref.css");

test("navigation: five items, Ulubione shown as Alerty (page title Alerty i ulubione); Moje zdjęcia in the profile menu", () => {
  assert.match(html, /id="favLink" href="\/favourites" title="Alerty i ulubione"><i class="oi oi-bell" aria-hidden="true"><\/i> <span>Alerty<\/span>/);
  assert.match(html, /data-proxy="favLink" href="\/favourites" title="Alerty i ulubione"><i class="oi oi-bell" aria-hidden="true"><\/i><span>Alerty<\/span>/);
  assert.match(app, /const FAV_TITLES=\{all:'Alerty i ulubione',/);
  assert.match(html, /<a class="dropdown-item" id="myPhotosLink" href="\/my-trips#photos">/);
  assert.match(css, /body\.mytrips-mode #myphotos-sec, body\.mytrips-mode #myPhotosPage\{display:none !important\}/);
});

test("Alerty: sorted by how close they are to the limit (met first), filters without items hidden, Nowy alert", () => {
  assert.match(app, /F\.status==='past'\?\[3,0\]:F\.current==null\?\[2,0\]:F\.status==='reached'\?\[0,F\.toTarget\?\?0\]:\[1,F\.toTarget\?\?0\]/);
  assert.match(app, /alertOrder\(ALERTS\.list\)\.map\(alertCard\)/);
  assert.match(app, /\.filter\(g=>g\.kind==='all'\|\|g\.kind===FAVF\.kind\|\|count\(g\.kind\)>0\)/);
  assert.match(app, /data-alert-new/);
  assert.match(app, /Jeszcze \$\{Math\.round\(gap\)\} zł do limitu/);
});

test("Komunikacja: city left, modes right, tab bar below, stats one line under the map, blue search button", () => {
  assert.match(css, /#transitTabs > \.tx-modes\{grid-column:2; justify-self:end;/);
  assert.match(css, /#transitTabs > \.tx-subs\{display:flex;/);
  assert.match(css, /section\.ctx > \.ctx-stats\{order:3; display:flex !important;/);
  assert.match(css, /\.cp-form \.cp-go\{background:var\(--rf-blue\) !important;/);
});
