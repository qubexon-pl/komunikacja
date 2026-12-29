"use strict";

// Reorganization phase 2: the trip page. Tabs Przegląd · Plan · Budżet · Dokumenty i pakowanie (· Wspomnienia),
// Przegląd with only the essentials, Plan with Dni/Miejsca and the map beside it.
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

// twEssentials from app.js with the helpers it uses, on a saved trip.
function essentials(f, opts) {
  const ctx = load(), { PVW, PVD } = ctx;
  const validDay = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d || "") ? String(d).slice(0, 10) : "");
  Object.assign(ctx, { L2: t, isEn: () => false, validDay, longDay: (d) => d, fmtClock: () => "11:44", dayOfTs: () => "2027-01-13", landDayOf: (x) => x.arrDay || x.day,
    tripDestName: (l) => PVD.cityName(l), tripStays: (T) => (T.hotel ? [{ key: "dest", h: T.hotel, from: T.hotel.checkin, to: T.hotel.checkout }] : []),
    tripReturnPlan: () => ({ home: { day: "2027-01-16", clock: "00:16" } }), groundView: () => null });
  vm.runInNewContext(app.slice(app.indexOf("function twEssentials("), app.indexOf("// Okno otwarte z menu ⋮")) + ";this.fn=twEssentials;", ctx);
  return { rows: JSON.parse(JSON.stringify(ctx.fn(f, f.trip, opts))), PVW };
}
const london = { from: "Lwowska 12, Rzeszów", to: "Londyn", trip: { home: { label: "Lwowska 12, Rzeszów" }, dest: { label: "Londyn, Wielka Brytania" }, access: { leave: 1800000000 },
  out: { from: "KRK", to: "STN", fromLabel: "Kraków (KRK)", toLabel: "Londyn Stansted (STN)", day: "2027-01-13", dep: "16:05", arr: "17:35", airlineName: "Ryanair" },
  ret: { from: "STN", to: "KRK", fromLabel: "Londyn Stansted (STN)", toLabel: "Kraków (KRK)", day: "2027-01-15", dep: "18:00", arr: "21:25", airlineName: "Ryanair" },
  hotel: { name: "Hilton London Metropole", checkin: "2027-01-13", checkout: "2027-01-15" } } };

test("Przegląd: home, flight, destination, stay, return flight and home, in order with dates", () => {
  const { rows, PVW } = essentials(london, { nights: 2 });
  assert.deepEqual(rows.map((r) => [r.icon, r.label, r.value, r.date, r.time]), [
    ["house", "Dom", "Rzeszów", "2027-01-13", "ok. 11:44"], ["plane-departure", "Lot z", "Kraków", "2027-01-13", "16:05"],
    ["location-dot", "Cel", "Londyn Stansted", "2027-01-13", "17:35"], ["bed", "Londyn", "Hilton London Metropole", "13-15 sty", "2 noce"],
    ["plane-departure", "Lot powrotny", "Londyn Stansted → Kraków", "2027-01-15", "18:00"], ["house", "Powrót do domu", "Rzeszów", "2027-01-16", "ok. 00:16"]]);
  const html = PVW.essentialsHtml(rows, t);
  assert.equal((html.match(/<li>/g) || []).length, 6);
  assert.match(html, /data-tp-step="out"[\s\S]*data-tp-sheet="hotel"[\s\S]*data-tp-step="ret"/, "a row opens its window");
  assert.deepEqual([...html.matchAll(/<h2 class="tw-ch tw-ess-h"><span class="tw-ess-hic">.*?<\/span>([^<]+)<\/h2><ol>(.*?)<\/ol>/g)].map((m) => [m[1], (m[2].match(/<li>/g) || []).length]), [["Dojazd", 3], ["Nocleg", 1], ["Powrót", 2]], "categories with their rows");
  assert.deepEqual([...(html + PVW.overviewSummaryHtml({}, t)).matchAll(/tw-ess cat-(\w+).*?tw-ess-hic"><i class="fa-solid fa-([\w-]+)/g)].map((m) => [m[1], m[2]]), [["go", "suitcase-rolling"], ["stay", "moon"], ["back", "rotate-left"], ["prep", "list-check"]], "each category has its own colour and icon");
  const noStay = PVW.essentialsHtml(rows.filter((r) => r.cat !== "stay"), t);
  assert.doesNotMatch(noStay, /Nocleg/, "no empty category");
  assert.match(PVW.essentialsHtml([...rows, rows[3]], t), />Noclegi</, "several stays");
  assert.match(PVW.overviewSummaryHtml({}, t), />Przygotowania</);
  assert.match(PVW.overviewSummaryHtml({ done: true }, t), />Podsumowanie</, "a finished trip has nothing left to prepare");
  assert.match(PVW.essentialsHtml([], t), /Edytuj w planerze/, "empty state");
});

test("Przegląd: a missing stay offers to add one; a finished trip has no links or prompts", () => {
  const { hotel, ...trip } = london.trip;
  const gap = essentials({ ...london, trip }, { nights: 2 }).rows.find((r) => r.gap);
  assert.equal(gap.value, "Dodaj nocleg");
  const old = essentials({ ...london, trip }, { nights: 2, locked: true }).rows;
  assert.equal(old.length, 5);
  assert.ok(old.every((r) => !r.attrs && !r.gap));
});

test("placeCity takes the town out of an address or a city with its country", () => {
  const { PVW } = load();
  for (const [label, city] of [["Lwowska 12, Rzeszów", "Rzeszów"], ["Lwowska, 35-301 Rzeszów, Polska", "Rzeszów"], ["Zurych, Szwajcaria", "Zurych"], ["Rzeszów", "Rzeszów"], ["", ""]]) assert.equal(PVW.placeCity(label), city, label);
});

test("Przegląd: the other blocks live in the tabs and in the menu; the price alert moved to ⋮", () => {
  const ov = ws.slice(ws.indexOf("if(tab==='overview'){"), ws.indexOf("} else if(tab==='plan'){"));
  assert.doesNotMatch(ov, /sideCardHtml|tasksHtml|primaryHtml/);
  assert.match(ws.slice(ws.indexOf("const menu="), ws.indexOf("const art=")), /alertOk&&!locked\?\[\{icon:'bell'[\s\S]*attrs:facts\.alertAttrs/);
  const css = read("assets/app.ref.css");
  assert.match(css, /\.tw-head \.tw-art-wrap\{position:absolute; top:0; right:0; bottom:0; left:auto; width:min\(50%, calc\(100% - 400px\)\)/);
  assert.match(read("index.html"), /<link rel="stylesheet" href="\/assets\/app\.ref\.css">/);
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.ref\.css'/);
});

test("menu ⋮: edit, rename, share, photos before the trip, delete last and red (with confirmation)", () => {
  const menu = ws.slice(ws.indexOf("const menu="), ws.indexOf("const art="));
  const order = ["Edytuj podróż", "Zmień nazwę", "Udostępnij", "Zdjęcia i wspomnienia", "Usuń podróż"].map((l) => menu.indexOf(`'${l}'`));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(menu, /\{icon:'trash-can', label:L2\('Usuń podróż','Delete the trip'\), attrs:'data-tp-remove', danger:true\}\];$/m);
  assert.match(app, /if\(e\.target\.closest\('\[data-tp-remove\]'\)\)\{ twCloseMenu\(\); askConfirm\(/);
});

test("Plan: one page with four numbered sections; each day a band with 'dzień N z M', + Dodaj miejsce on days on site, empty day one line; the map beside it", () => {
  const { PVW } = load();
  const row = PVW.planRow({ icon: "bus", label: "x", attrs: "" }), sec = (list) => [...PVW.planSectionsHtml(list).matchAll(/<h2[^>]*>([^<]*)</g)].map((m) => m[1]);
  const all = [{ id: "places", title: "Miejsca", rows: [row] }, { id: "days", title: "Planuj dni", rows: [row] }, { id: "see", title: "Zwiedzanie", body: "<p>dni</p>" }, { id: "other", title: "Inne", rows: [row] }];
  assert.deepEqual(sec(all), ["1. Miejsca", "2. Planuj dni", "3. Zwiedzanie", "4. Inne"]);
  assert.deepEqual(sec(all.map((s) => (s.id === "days" ? { ...s, rows: [] } : s))), ["1. Miejsca", "2. Zwiedzanie", "3. Inne"], "an empty section is left out and the numbers stay in order");
  assert.deepEqual([...ws.matchAll(/\{id:'(places|days|see|other)', title:/g)].map((m) => m[1]), ["places", "days", "see", "other"]);
  const html = PVW.dayPlanHtml([{ label: "Czwartek, 14 stycznia", right: "dzień 2 z 3", rows: [], add: 'data-tw-day="2027-01-14"' }], t);
  assert.match(html, /<span class="tw-band-r">dzień 2 z 3<\/span>[\s\S]*<p class="tw-free">Czas wolny - nic nie zaplanowano<\/p>[\s\S]*<button type="button" class="tw-addplace" data-tw-day="2027-01-14">/);
  assert.match(ws, /wide\?`<aside class="tw-card tw-planaside"[\s\S]*<div class="tp-map-slot"><\/div>/);
  assert.match(ws, /link\('data-tp-sheet="transit"','bus',L2\('Transport i okolica','Transport and nearby'\),L2\('Dojazdy w mieście','Getting around the city'\)\)/);
  assert.match(ws, /link\('data-tp-about','circle-info',L2\('Informacje o miejscu','About the place'\)/);
  assert.match(ws, /side:wide\?'':PVW\.mapBtnHtml\(L2, \{places:!f\.shared\}\)/, "without the map beside it, a map button in the header of Zwiedzanie");
  assert.match(ws, /:placesMapHtml\(f, 'tw-planmap'\)\}<\/aside>/, "beside the days: the places to visit, not the whole trip");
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
  assert.equal((b.match(/<li class="tw-bsec"/g) || []).length, 2, "one block per group");
  const withActs = PVW.budgetHtml(costs, { people: 1, fmt: String, actions: { Loty: [{ icon: "ticket", label: "Kup bilety", href: "https://www.ryanair.com/x" }], Nocleg: [{ icon: "rotate", label: "Zmień hotel", attrs: 'data-tp-sheet="hotel"' }] } }, t);
  assert.match(withActs, /640 zł<\/b><\/div><div class="tw-bbody"><p>KRK → STN<\/p><p>STN → KRK<\/p><div class="tw-bacts"><a class="tw-bact" href="https:\/\/www\.ryanair\.com\/x" target="_blank" rel="noopener">/);
  assert.match(withActs, /<button type="button" class="tw-bact" data-tp-sheet="hotel">/);
  assert.match(b, /<h3>Loty<\/h3><b class="tw-bval">640 zł<\/b><\/div><div class="tw-bbody"><p>KRK → STN<\/p><p>STN → KRK<\/p>/);
  const prep = { docs: [{ t: "Paszport", d: true }, { t: "ETA", x: "Elektroniczna zgoda", d: false }], pack: [{ n: "Ubrania", i: [{ t: "Kurtka", d: false }, { t: "Strój", d: true }] }] };
  const d = PVW.docsPackHtml(prep, { edit: true }, t);
  assert.match(d, /<div class="tw-2col">/);
  assert.match(d, /Brakuje 1/);
  assert.match(d, /<div class="tw-callout"><div class="tw-callout-tx"><b>ETA<\/b><small>Elektroniczna zgoda<\/small><\/div><button type="button" class="tw-btn primary" data-prep-toggle="d:1">Mam<\/button>/);
  assert.match(d, /data-prep-toggle="d:0" checked/);
  assert.match(d, /Lista pakowania[\s\S]*1 z 2[\s\S]*Opcjonalna, nie wpływa na gotowość podróży\./);
  assert.match(d, /data-prep-add="p:0"/); assert.match(d, /data-prep-add="docs"/); assert.match(d, /data-prep-suggest/);
  assert.match(ws, /PVW\.docsPackHtml\(prepOf\(f,T\), \{edit:!f\.shared&&!locked\}, L2\)/);
  assert.match(app, /<section class="tp-photos" id="tripPhotos" aria-live="polite"><\/section>/);
  assert.match(app, /data-tw-photobook>\$\{esc\(L2\('Wybierz zdjęcia','Choose photos'\)\)\}/);
  assert.match(ws, /const started=locked \|\| \['DEPARTURE_DAY','IN_PROGRESS','RETURN_DAY','COMPLETED'\]\.includes\(st\)/);
});

test("trip stylesheets: every rule is closed, no selector list is cut off", () => {
  for (const file of ["assets/app.ref.css", "assets/app.tripdash.css"]) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(css.split("{").length, css.split("}").length, file);
    assert.doesNotMatch(css, /,\s*\n\s*\n|,\s*[{}]/, file);
  }
});
