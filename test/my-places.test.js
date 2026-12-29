"use strict";

// Moje miejsca (redesign): compact rows grouped by day, Wszystkie / Nieprzypisane / Filtry, bulk selection,
// a ⋯ menu per place instead of a day dropdown, day sheet, undo toast, compact header, tabs that always fit.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const D1 = "2026-12-03", D2 = "2026-12-04";
const days = [{ value: D1, label: "czw., 3 grudnia" }, { value: D2, label: "pt., 4 grudnia" }];
function plan(PVP) {
  const p = PVP.newPlan("Dubrownik");
  p.places.push(
    { id: "aaaaaa1", name: "Katedra Wniebowzięcia Najświętszej Maryi Panny w Dubrowniku", kind: "church", min: 45, lat: 42.64, lon: 18.11, day: D1, order: 0, added: 1 },
    { id: "aaaaaa2", name: "Mury miejskie", kind: "castle", min: 120, day: D1, order: 1, added: 2 },
    { id: "aaaaaa3", name: "Plaża Banje", kind: "beach", min: 90, day: D2, order: 0, added: 3 },
    { id: "aaaaaa4", name: "Lokrum", kind: "nature", min: 150, day: "", added: 4 },
    { id: "aaaaaa5", name: "Stradun", min: 30, day: "", added: 5 });
  return p;
}

test("Moje miejsca is one list without day groups, days or AI planning; each planned place says its day", () => {
  const { PVP } = load();
  const html = PVP.collectionHtml(plan(PVP), { days, t });
  assert.doesNotMatch(html, /mp-group|mp-gt/, "no day groups in step 1");
  assert.doesNotMatch(html, /data-xp-distribute|Rozplanuj|data-xp-ai|Zaplanuj dni z AI/, "no spreading over days and no AI planning here");
  assert.doesNotMatch(html, /<aside class="mp-over"/, "no days overview");
  assert.doesNotMatch(html, /<select/);
  assert.match(html, /mp-dayref">Dzień 1</, "a place already in a day plan says which day");
  assert.match(html, /Katedra Wniebowzięcia Najświętszej Maryi Panny w Dubrowniku<\/b>/, "full name, never shortened");
  assert.equal((html.match(/data-mp-menu="/g) || []).length, 5, "a ⋯ menu on every row");
  assert.match(html, /fa-church/); assert.match(html, /fa-umbrella-beach/); assert.match(html, /fa-landmark/, "Stradun (no kind) gets an icon from its name");
  assert.match(html, /data-xa-tab="plan"[^>]*>Dalej: Plan dni/);
  assert.match(PVP.collectionHtml(plan(PVP), { days, t, add: "<button data-xp-add-open>" }), /class="mp-own"[\s\S]*data-xp-add-open/, "own place and day trip live here");
  assert.doesNotMatch(html, /Zapisano/);
});

test("Wszystkie / Nieprzypisane / Filtry; filters and sorting give a flat list with the day on each row", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const none = PVP.collectionHtml(p, { days, filter: "none", t });
  assert.match(none, /Lokrum/); assert.doesNotMatch(none, /Plaża Banje/);
  assert.match(none, /data-mp-filters/);
  const sorted = PVP.collectionHtml(p, { days, f: { day: "", cat: "", dur: "", sort: "name" }, t });
  assert.match(sorted, /mp-dayref/);
  assert.deepEqual(JSON.parse(JSON.stringify(PVP.mpList(p, "all", { sort: "dur" }).map((x) => x.id).slice(0, 2))), ["aaaaaa4", "aaaaaa2"]);
  assert.deepEqual(JSON.parse(JSON.stringify(PVP.mpList(p, "all", { cat: "beach" }).map((x) => x.id))), ["aaaaaa3"]);
  assert.deepEqual(JSON.parse(JSON.stringify(PVP.mpList(p, "all", { dur: "short" }).map((x) => x.id))), ["aaaaaa5"]);
  assert.deepEqual(JSON.parse(JSON.stringify(PVP.mpList(p, "all", { day: "none", sort: "added" }).map((x) => x.id))), ["aaaaaa5", "aaaaaa4"]);
  assert.match(PVP.collectionHtml(p, { days, f: { cat: "beach", sort: "day" }, t }), /fa-sliders" aria-hidden="true"><\/i> <span class="xa-count">1<\/span>/);
  const sheet = PVP.filtersSheetHtml(p, PVP.MP_DEFAULT, { days, t });
  for (const k of ["day", "cat", "dur", "sort"]) assert.match(sheet, new RegExp(`data-mp-f="${k}"`), k);
  for (const l of ["Nazwa", "Czas zwiedzania", "Data dodania"]) assert.match(sheet, new RegExp(l));
});

test("bulk selection: checkboxes, select all shown, count and remove (no day actions)", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const html = PVP.collectionHtml(p, { days, t, selecting: true, sel: new Set(["aaaaaa1", "aaaaaa4"]) });
  assert.equal((html.match(/data-mp-pick="/g) || []).length, 5);
  assert.match(html, /data-mp-pickall/);
  assert.match(html, /<b>2<\/b><small>zazn\.<\/small>/);
  assert.match(html, /data-mp-bulk="remove"/);
  assert.doesNotMatch(html, /data-mp-bulk="(assign|unassign)"/);
  assert.doesNotMatch(html, /draggable="true"/);
  PVP.assignMany(p, ["aaaaaa4", "aaaaaa5"], D2);
  assert.deepEqual(JSON.parse(JSON.stringify(PVP.dayPlaces(p, D2).map((x) => x.id))), ["aaaaaa3", "aaaaaa4", "aaaaaa5"], "appended to the day in order");
  assert.match(PVP.confirmSheetHtml(3, t), /Tego nie można cofnąć/);
});

test("the place menu has no day actions in step 1", () => {
  const { PVP } = load();
  const p = plan(PVP).places[0];
  const html = PVP.placeSheetHtml(p, { days, t });
  for (const a of ["min", "info", "map", "remove"]) assert.match(html, new RegExp(`data-mp-act="${a}"`), a);
  for (const a of ["day", "unassign"]) assert.doesNotMatch(html, new RegExp(`data-mp-act="${a}"`), a);
  assert.match(html, /Usuń z moich miejsc/);
  assert.match(PVP.minSheetHtml(p, t), /data-mp-min="45"[^>]*aria-pressed="true"/);
});

test("tabs fit in one row; compact header with an info icon; undo toast; drag and drop with a menu fallback", () => {
  const { PVP } = load();
  const tabs = PVP.tabsHtml("mine", { saved: 5, planned: 3, ask: true }, t);
  assert.doesNotMatch(tabs, /role="tablist"|data-xa-tab/, "Miejsca has no tabs of its own: days are in Dni");
  assert.match(read("assets/app.explore.css"), /\.xa-tabs\.mp-tabs\{display:grid; grid-template-columns:repeat\(var\(--n,3\), minmax\(0,1fr\)\)/);
  const app = read("assets/app.js");
  assert.match(app, /function cityHeadHtml/);
  assert.match(app, /data-xa-about aria-label/);
  assert.doesNotMatch(app, /\$\{PVX\.headHtml\(xpCityName\(c\), XP\.info\.get\(key\), L2\)\}\$\{trip\}/, "the big header with “O mieście” is gone");
  assert.match(app, /function toast\(text, undo=null\)/);
  assert.match(app, /L2\('Cofnij','Undo'\)/);
  assert.match(app, /document\.addEventListener\('drop'/);
  assert.match(app, /mpSaveHtml/);
  assert.match(app, /mp:\{f:\{day:'', cat:'', dur:'', sort:'day'\}/, "filters live in the shared state, so they survive switching sections");
});

test("short labels: Do zaplanowania, icon buttons for Filtry/Zaznacz", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const html = PVP.collectionHtml(p, { days, t, selecting: true, sel: new Set(["aaaaaa4"]) });
  assert.match(html, />Do zaplanowania/);
  assert.match(html, /data-mp-filters aria-haspopup="dialog" aria-label="Filtry i sortowanie"/);
  assert.match(html, /data-mp-select aria-pressed="true" aria-label="Zakończ zaznaczanie"/);
  assert.doesNotMatch(PVP.tabsHtml("mine", {}, t), />Moje miejsca</, "no My places tab");
  const icons = PVP.collectionHtml({ ...PVP.newPlan("X"), places: [{ id: "c1", name: "Dubrovnik Cathedral" }, { id: "c2", name: "Mury miejskie" }, { id: "c3", name: "Rector's Palace" }] }, { days, t });
  assert.match(icons, /fa-church/); assert.match(icons, /fa-chess-rook/); assert.match(icons, /fa-monument/);
});

test("the map in „Miejsca do zobaczenia” shows only the selected places, not the whole trip", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.tripdash.js"), ctx);
  assert.match(ctx.PVW.planRowHtml(t, { places: true }), /data-tp-sheet="places"[^>]*aria-label="Mapa wybranych miejsc"/);
  assert.match(ctx.PVW.mapBtnHtml(t), /data-tp-sheet="map"[^>]*aria-label="Mapa podróży"/, "a shared trip keeps the trip map");
  const app = read("assets/app.js"), fn = app.slice(app.indexOf("function placesOnMap("), app.indexOf("function tripMapBox("));
  assert.match(fn, /expPlan\(f, localKey\(c\)\)\.places/);
  assert.doesNotMatch(fn, /T\.home|T\.out|airport|polyline/, "no route, home or airports");
});

test("questions are asked in Podavo's own dialog, never the browser's confirm()", () => {
  const app = read("assets/app.js");
  assert.doesNotMatch(app, /(^|[^.\w])confirm\(/m);
  assert.match(app, /askForget\(p\)\.then\(ok=>\{ if\(ok\) drop\(\); \}\)/);
});
