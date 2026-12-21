"use strict";

// Reorganization phase 3 (Planuj, pages/Planuj): page header as a rounded card, Osoby in the search row, departure
// time, preferred airport, airport radius and reset under "Więcej opcji" with a count of changed options.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const html = read("index.html"), app = read("assets/app.js"), css = read("assets/app.ref.css");

test("search row: Skąd, swap, Dokąd, Termin, Osoby, Szukaj; options under Więcej opcji", () => {
  const form = html.slice(html.indexOf('<form id="planForm"'), html.indexOf("</form>", html.indexOf('<form id="planForm"')));
  assert.ok(form.indexOf('id="plPeople"') > 0 && form.indexOf('id="plPeople"') < form.indexOf('class="btn-grad pl-go"'), "Osoby before Szukaj");
  assert.match(html, /<button type="button" class="pl-more" id="plMore" aria-expanded="false" aria-controls="plMorePanel">Więcej opcji <span class="pl-more-n" id="plMoreN" hidden><\/span>/);
  const panel = html.slice(html.indexOf('id="plMorePanel"'), html.indexOf('id="plLimit"'));
  for (const id of ['id="plTimeSlot"', 'id="plPrefer"', 'id="plRadius"', 'id="plDefaults"', 'id="plReset"']) assert.ok(panel.includes(id), id);
  assert.doesNotMatch(html.slice(html.indexOf('class="trip-tabs'), html.indexOf('id="multiForm"')), /plReset/, "reset left the trip-type row");
});

test("the time field moves into Więcej opcji on Planuj and back into the form for city transport; the count tracks changed options", () => {
  assert.match(app, /if\(S\.agency==='podroz'\)\{ if\(f\.parentElement!==slot\) slot\.appendChild\(f\); \}/);
  assert.match(app, /const n=\(plTime\.value\|\|plWhen\.value!=='dep'\?1:0\)\+\(document\.getElementById\('plPrefer'\)\?\.value\?1:0\)\+\(\(document\.getElementById\('plRadius'\)\?\.value\|\|'300'\)!=='300'\?1:0\);/);
  assert.match(app, /if\(typeof placeTimeField==='function'\) try\{ placeTimeField\(\); \}catch\(e\)\{\}/);
  assert.match(app, /data-home-all-dest[\s\S]*n\.value='2'/, "Wszystkie kierunki from Weekend keeps the 2-night stay");
});

test("page header is a rounded navy card with the page art on the right; the first card no longer overlaps it", () => {
  assert.match(css, /body:not\(\.pv-trip-dash\) > \.hero > \.hero-inner\{[^}]*border-radius:22px; background:var\(--rf-navy\)\}/);
  assert.match(css, /var\(--banner, url\(\/assets\/onward\/page-banners\/search-results\.svg\)\) right center \/ cover no-repeat/);
  assert.match(css, /margin-top:20px !important;/);
});
