"use strict";

// Reorganization phase 2: the trip page. Tabs Przegląd · Plan · Budżet · Dokumenty i pakowanie (· Wspomnienia),
// Co zostało, a vertical journey list, one card per item on the right, Plan with Dni/Miejsca and the map beside it.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
function load() { const ctx = {}; ctx.window = ctx; for (const f of ["assets/app.trips.js", "assets/app.dashboard.js", "assets/app.tripdash.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const app = read("assets/app.js");
const ws = app.slice(app.indexOf("function twWorkspace("), app.indexOf("const TP_SHEETS="));

test("Co zostało: required items count, only the first missing one gets the filled button, optional items apart", () => {
  const { PVT, PVW } = load();
  const R = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: false, nights: 2, hotel: false, roundTrip: true, ret: true, docs: { done: 0, total: 0 }, tasks: { done: 0, total: 6 } }, t);
  const html = PVW.remainingHtml(R, [{ icon: "suitcase", label: "Lista pakowania", attrs: 'data-dash-tab="docs" data-tw-sub="pack"' }], t);
  assert.match(html, /Co zostało/);
  assert.match(html, new RegExp(`${R.ready} z ${R.of} gotowe`));
  assert.equal((html.match(/class="tw-primary sm"/g) || []).length, 1, "one filled button");
  assert.match(html, /<button type="button" class="tw-primary sm" data-tp-step="xfer">Uzupełnij<\/button>/, "the first missing item");
  assert.match(html, /Opcjonalnie:[\s\S]*Lista pakowania/);
  assert.doesNotMatch(html, /Pakowanie<\/b>[\s\S]*tw-primary/, "packing does not count toward progress");
  const done = PVT.readiness({ plane: true, transport: "planned", nights: 0, roundTrip: false, docs: { done: 1, total: 1 } }, t);
  assert.match(PVW.remainingHtml(done, [], t), /tw-left done[\s\S]*Wszystko gotowe/);
  assert.doesNotMatch(PVW.remainingHtml(done, [], t), /<li/, "all done collapses to one line");
});

test("Przebieg podróży: a vertical list in sections, rows open their details, calculated times without a value read --:--", () => {
  const { PVW } = load();
  const html = PVW.routeHtml([{ label: "Tam · śr., 13 stycznia", rows: [{ time: "11:44", title: "Wyjście z domu", status: "estimated", statusText: "Szacunek", attrs: 'data-tp-step="go"' }] },
    { label: "Na miejscu · 2 noce", rows: [{ title: "Hilton London Metropole", attrs: 'data-tp-sheet="hotel"' }] },
    { label: "Powrót · pt., 15 stycznia", rows: [{ time: "", calc: true, title: "W domu", status: "estimated", statusText: "Szacunek" }] }], { more: 'data-dash-tab="plan" data-tw-sub="days"' }, t);
  assert.match(html, /<ol class="tw-route-list"><li><button class="tw-route-row" type="button" data-tp-step="go">/);
  assert.match(html, /<span class="tw-route-time">--:--<\/span><span class="tw-rtx"><b>W domu/);
  assert.match(html, /Cały plan/);
  assert.equal((html.match(/tw-route-sec/g) || []).length, 3);
  assert.match(PVW.routeHtml([], {}, t), /Edytuj w planerze/, "empty state");
});

test("Przegląd: one home per item; the old blocks are gone; mobile order follows the brief", () => {
  assert.doesNotMatch(ws, /PVW\.contextHtml|PVW\.toolsHtml|PVW\.readinessHtml|W skrócie|Narzędzia podróży/);
  for (const k of ["'Nocleg','Stay'", "'Budżet','Budget'", "'Uczestnicy','Participants'", "'Alert cenowy','Price alert'"]) assert.equal(ws.split(`title:L2(${k})`).length - 1, 1, k);
  assert.match(ws, /<div class="tw-col tw-col-main"><div class="tw-o1">\$\{left\}<\/div><div class="tw-o2">\$\{route\}<\/div>\$\{sights\?`<div class="tw-o4">/);
  assert.match(ws, /<div class="tw-col tw-col-side"><div class="tw-o3">\$\{side\}<\/div><\/div>/);
  const css = read("assets/app.tripdash.css");
  assert.match(css, /\.tw-col\{display:contents\}/);
  assert.match(css, /\.tw-col-main\{flex:2 1 0\} \.tw-col-side\{flex:1 1 0;/);
  assert.match(css, /\.tw-head\{max-height:none; height:160px\}/);
});

test("menu ⋮: planner, rename, share, photos before the trip, delete last and red (with confirmation)", () => {
  const menu = ws.slice(ws.indexOf("const menu="), ws.indexOf("const art="));
  const order = ["Edytuj w planerze", "Zmień nazwę", "Udostępnij", "Zdjęcia i wspomnienia", "Usuń podróż"].map((l) => menu.indexOf(`'${l}'`));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(menu, /\{icon:'trash-can', label:L2\('Usuń podróż','Delete the trip'\), attrs:'data-tp-remove', danger:true\}\];$/m);
  assert.match(app, /if\(e\.target\.closest\('\[data-tp-remove\]'\)\)\{ askConfirm\(/);
});

test("Plan: Dni and Miejsca; empty day is one line with + Dodaj miejsce; map beside the days from 1024 px, Mapa button below", () => {
  const { PVW } = load();
  assert.match(PVW.planSwitchHtml("days", 3, t), /data-tw-sub="days">Dni<\/button>.*data-tw-sub="places">Miejsca 3</s);
  assert.match(ws, /x\.title=L2\('Czas wolny','Free time'\); x\.place=''; x\.time=''; x\.compact=true; x\.quick=locked\|\|f\.shared\?null:\{icon:'plus', label:L2\('Dodaj miejsce','Add a place'\)/);
  assert.match(ws, /twWide\(\)\?`<aside class="tw-planaside"[\s\S]*<div class="tp-map-slot"><\/div>/);
  assert.match(ws, /data-tp-sheet="map" aria-haspopup="dialog"><i class="fa-solid fa-map" aria-hidden="true"><\/i> \$\{esc\(L2\('Mapa','Map'\)\)\}/);
  assert.match(ws, /data-tp-sheet="transit"[\s\S]*Transport i okolica[\s\S]*data-tp-about[\s\S]*Informacje o miejscu/);
  assert.doesNotMatch(ws, /journeyAsideHtml/, "no Statusy panel");
  assert.match(app, /page\.querySelector\('\.dash-flow-map, \.tw-planmap'\)/, "the inline map is mounted");
});

test("old windows and tabs land in the new places", () => {
  assert.match(app, /const TW_SHEET_TAB=\{prep:\['docs'\], cost:\['budget'\], photos:\['memories'\], city:\['plan','places'\]\};/);
  assert.match(app, /function twSetTab\(f, tab, sub\)\{ const id=tidOf\(f\), s2=sub\|\|PVW\.subOf\?\.\(tab\)\|\|'';/);
  assert.match(app, /TW\.tab\.set\(k, window\.PVW\?PVW\.tabOf\(v\):v\)/, "a saved old tab (Podróż, Zwiedzanie, Więcej) still opens");
});

test("Budżet, Dokumenty i pakowanie and Wspomnienia have content and empty states", () => {
  assert.match(ws, /tab==='budget'\)\{\s*body=costs\?\.rows\?\.length\?`<div class="tw-budget">\$\{costCard\(costs\)\}<\/div>`:`<section class="tw-card">/);
  assert.match(ws, /PVD\.prepHtml\(prepOf\(f,T\), \{tab:DASH\.prepTab\|\|'docs', edit:!f\.shared&&!locked/);
  assert.match(ws, /<section class="tp-photos" id="tripPhotos" aria-live="polite"><\/section>/);
  assert.match(ws, /data-tw-photobook/);
  assert.match(ws, /const started=locked \|\| \['DEPARTURE_DAY','IN_PROGRESS','RETURN_DAY','COMPLETED'\]\.includes\(st\)/);
});
