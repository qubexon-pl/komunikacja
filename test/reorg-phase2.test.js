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

test("Co zostało: one segment per required item, the first missing one as a callout with the only filled button, optional rows apart", () => {
  const { PVT, PVW } = load();
  const R = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: false, nights: 2, hotel: false, roundTrip: true, ret: true, docs: { done: 0, total: 0 }, tasks: { done: 0, total: 6 } }, t);
  const html = PVW.remainingHtml(R, [{ label: "Przygotuj listę pakowania", attrs: 'data-dash-tab="docs" data-tw-sub="pack"' }], t, { hint: { xfer: "Wybierz, jak dojedziesz z lotniska do noclegu." } });
  assert.match(html, /<h2 class="tw-ch">Co zostało<\/h2>/);
  assert.match(html, new RegExp(`${R.ready} z ${R.of} gotowe`));
  assert.equal((html.match(/<span class="on">/g) || []).length, R.ready);
  assert.equal((html.match(/<span(?: class="")?><\/span>/g) || []).length, R.of - R.ready);
  assert.equal((html.match(/class="tw-btn primary"/g) || []).length, 1, "one filled button");
  assert.match(html, /<div class="tw-callout"><div class="tw-callout-tx"><b>Brakuje: transfer z lotniska<\/b><small>Wybierz, jak dojedziesz z lotniska do noclegu\.<\/small><\/div><button type="button" class="tw-btn primary" data-tp-step="xfer">Uzupełnij<\/button>/);
  assert.match(html, /Brakuje: nocleg/, "further missing items as rows");
  assert.match(html, /Opcjonalnie<\/p>[\s\S]*Przygotuj listę pakowania/);
  const done = PVT.readiness({ plane: true, transport: "planned", nights: 0, roundTrip: false, docs: { done: 1, total: 1 } }, t);
  const one = PVW.remainingHtml(done, [], t, { soon: "wyjazd za 3 dni" });
  assert.match(one, /tw-left done[\s\S]*Wszystko gotowe[\s\S]*2 z 2 · wyjazd za 3 dni/);
  assert.doesNotMatch(one, /tw-optrow/, "all done collapses to one line");
});

test("Przebieg podróży: sections with a band (label and date), rows time | icon | title and line | estimate chip, --:-- for a missing calculated time", () => {
  const { PVW } = load();
  const html = PVW.routeHtml([{ label: "Tam", right: "środa, 13 stycznia", rows: [{ time: "11:44", icon: "house", title: "Wyjście z domu", sub: "Rzeszów · samochód", status: "estimated", statusText: "Szacunek", attrs: 'data-tp-step="go"' }] },
    { label: "Na miejscu", right: "2 noce", rows: [{ icon: "bed", title: "Hilton London Metropole", sub: "Wymeldowanie: piątek, 15 stycznia", attrs: 'data-tp-sheet="hotel"' }] },
    { label: "Powrót", right: "piątek, 15 stycznia", rows: [{ time: "", calc: true, icon: "house", title: "W domu", status: "estimated", statusText: "Szacunek" }] }], { more: 'data-dash-tab="plan" data-tw-sub="days"' }, t);
  assert.match(html, /<h3 class="tw-band"><span>Tam<\/span><span class="tw-band-r">środa, 13 stycznia<\/span><\/h3>/);
  assert.match(html, /<button class="tw-step-row" type="button" data-tp-step="go"><span class="tw-step-time">11:44<\/span>[\s\S]*<b>Wyjście z domu<\/b><small>Rzeszów · samochód<\/small>[\s\S]*<span class="tw-chip st-estimated">Szacunek<\/span>/);
  assert.match(html, /<span class="tw-step-time">--:--<\/span>/);
  assert.match(html, /Zobacz cały plan/);
  assert.match(PVW.routeHtml([], {}, t), /Edytuj w planerze/, "empty state");
});

test("Przegląd: one home per item; the old blocks are gone; Plan zwiedzania is the last card on the right", () => {
  assert.doesNotMatch(ws, /PVW\.contextHtml|PVW\.toolsHtml|PVW\.readinessHtml|W skrócie|Narzędzia podróży/);
  const ov = ws.slice(ws.indexOf("if(tab==='overview'){"), ws.indexOf("} else if(tab==='plan'){"));
  for (const k of ["'Budżet','Budget'", "'Uczestnicy','Participants'", "'Alert cenowy','Price alert'"]) assert.equal(ov.split(`title:L2(${k})`).length - 1, 1, k);
  assert.doesNotMatch(ov, /sideCardHtml\(\{title:L2\('Nocleg'/, "the stay is in Przebieg and in the Plan, not in a card of its own");
  assert.match(ov, /label:L2\('Na miejscu','On site'\)/);
  assert.match(ov, /action:\{label:alertSet\?L2\('Zmień','Change'\):L2\('Włącz','Turn on'\)/);
  assert.match(ov, /action:f\.tid&&FAV\.user&&!f\.shared&&!locked\?\{label:L2\('Zaproś','Invite'\)/);
  assert.match(ov, /\s+sights\]\.join\(''\);/, "Plan zwiedzania last in the right column");
  assert.match(ov, /<div class="tw-col tw-col-side"><div class="tw-o3">\$\{side\}<\/div><\/div>/);
  const css = read("assets/app.ref.css");
  assert.match(css, /\.tw-head \.tw-art-wrap\{position:absolute; top:0; right:0; bottom:0; left:auto; width:min\(50%, calc\(100% - 400px\)\)/);
  assert.match(read("index.html"), /<link rel="stylesheet" href="\/assets\/app\.ref\.css">/);
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.ref\.css'/);
});

test("menu ⋮: planner, rename, share, photos before the trip, delete last and red (with confirmation)", () => {
  const menu = ws.slice(ws.indexOf("const menu="), ws.indexOf("const art="));
  const order = ["Edytuj w planerze", "Zmień nazwę", "Udostępnij", "Zdjęcia i wspomnienia", "Usuń podróż"].map((l) => menu.indexOf(`'${l}'`));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(menu, /\{icon:'trash-can', label:L2\('Usuń podróż','Delete the trip'\), attrs:'data-tp-remove', danger:true\}\];$/m);
  assert.match(app, /if\(e\.target\.closest\('\[data-tp-remove\]'\)\)\{ askConfirm\(/);
});

test("Plan: Dni and Miejsca; each day a band with 'dzień N z M', + Dodaj miejsce on days on site, empty day one line; map card with links", () => {
  const { PVW } = load();
  assert.match(PVW.planSwitchHtml("days", 3, t), /data-tw-sub="days">Dni<\/button>.*data-tw-sub="places">Miejsca · 3</s);
  const html = PVW.dayPlanHtml([{ label: "Czwartek, 14 stycznia", right: "dzień 2 z 3", rows: [], add: 'data-tw-day="2027-01-14"' }], t);
  assert.match(html, /<span class="tw-band-r">dzień 2 z 3<\/span>[\s\S]*<p class="tw-free">Czas wolny - nic nie zaplanowano<\/p>[\s\S]*<button type="button" class="tw-addplace" data-tw-day="2027-01-14">/);
  assert.match(ws, /twWide\(\)\?`<aside class="tw-card tw-planaside"[\s\S]*<div class="tp-map-slot"><\/div>/);
  assert.match(ws, /link\('data-tp-sheet="transit"','bus',L2\('Transport i okolica','Transport and nearby'\),L2\('Dojazdy w mieście','Getting around the city'\)\)/);
  assert.match(ws, /link\('data-tp-about','location-dot',L2\('Informacje o miejscu','About the place'\)/);
  assert.match(ws, /data-tp-sheet="map" aria-haspopup="dialog"><i class="fa-solid fa-map" aria-hidden="true"><\/i> \$\{esc\(L2\('Mapa','Map'\)\)\}/);
  assert.doesNotMatch(ws, /journeyAsideHtml/, "no Statusy panel");
  assert.match(app, /page\.querySelector\('\.dash-flow-map, \.tw-planmap'\)/, "the inline map is mounted");
});

test("old windows and tabs land in the new places", () => {
  assert.match(app, /const TW_SHEET_TAB=\{prep:\['docs'\], cost:\['budget'\], photos:\['memories'\], city:\['plan','places'\]\};/);
  assert.match(app, /function twSetTab\(f, tab, sub\)\{ const id=tidOf\(f\), s2=sub\|\|PVW\.subOf\?\.\(tab\)\|\|'';/);
  assert.match(app, /TW\.tab\.set\(k, window\.PVW\?PVW\.tabOf\(v\):v\)/, "a saved old tab (Podróż, Zwiedzanie, Więcej) still opens");
});

test("Budżet: split by group from the saved costs; Dokumenty i pakowanie: two columns on the same checklist; Wspomnienia: photos, visited places, photo book", () => {
  const { PVW } = load();
  const costs = { total: 3290, people: 1, rows: [{ group: "Nocleg", icon: "bed", label: "Hilton", value: 1760 }, { group: "Loty", icon: "plane", label: "KRK → STN", value: 640 }, { group: "Loty", icon: "plane", label: "STN → KRK", value: null }] };
  const b = PVW.budgetHtml(costs, { people: 1, fmt: String }, t);
  assert.match(b, /<p class="tw-bigsum">ok\. 3290 zł<\/p>/);
  assert.match(b, /za całą podróż, 1 osoba/);
  assert.equal((b.match(/<li>/g) || []).length, 2, "one row per group");
  const withActs = PVW.budgetHtml(costs, { people: 1, fmt: String, actions: { Loty: [{ icon: "ticket", label: "Kup bilety", href: "https://www.ryanair.com/x" }], Nocleg: [{ icon: "rotate", label: "Zmień hotel", attrs: 'data-tp-sheet="hotel"' }] } }, t);
  assert.match(withActs, /640 zł<\/b><div class="tw-bacts"><a class="tw-bact" href="https:\/\/www\.ryanair\.com\/x" target="_blank" rel="noopener">/);
  assert.match(withActs, /<button type="button" class="tw-bact" data-tp-sheet="hotel">/);
  assert.match(b, /<b>Loty<\/b><small>KRK → STN, STN → KRK<\/small><\/span><b class="tw-bval">640 zł<\/b>/);
  const prep = { docs: [{ t: "Paszport", d: true }, { t: "ETA", x: "Elektroniczna zgoda", d: false }], pack: [{ n: "Ubrania", i: [{ t: "Kurtka", d: false }, { t: "Strój", d: true }] }] };
  const d = PVW.docsPackHtml(prep, { edit: true }, t);
  assert.match(d, /<div class="tw-2col">/);
  assert.match(d, /Brakuje 1/);
  assert.match(d, /<div class="tw-callout"><div class="tw-callout-tx"><b>ETA<\/b><small>Elektroniczna zgoda<\/small><\/div><button type="button" class="tw-btn primary" data-prep-toggle="d:1">Mam<\/button>/);
  assert.match(d, /data-prep-toggle="d:0" checked/);
  assert.match(d, /Lista pakowania[\s\S]*1 z 2[\s\S]*Opcjonalna, nie wpływa na gotowość podróży\./);
  assert.match(d, /data-prep-add="p:0"/); assert.match(d, /data-prep-add="docs"/); assert.match(d, /data-prep-suggest/);
  assert.match(ws, /PVW\.docsPackHtml\(prepOf\(f,T\), \{edit:!f\.shared&&!locked\}, L2\)/);
  assert.match(ws, /<section class="tp-photos" id="tripPhotos" aria-live="polite"><\/section>/);
  assert.match(ws, /data-tw-photobook>\$\{esc\(L2\('Wybierz zdjęcia','Choose photos'\)\)\}/);
  assert.match(ws, /const started=locked \|\| \['DEPARTURE_DAY','IN_PROGRESS','RETURN_DAY','COMPLETED'\]\.includes\(st\)/);
});
