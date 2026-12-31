"use strict";
// Phase 2c: shared sheets (assets/app.ui.js). The DOM behaviour is checked in a browser; here the pure parts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function loadPVUI(lang = "pl") {
  const context = { document: { documentElement: { lang } } };
  vm.runInNewContext(read("assets/app.ui.js"), context);
  return context.PVUI;
}

test("Tab and Shift+Tab wrap round inside the sheet", () => {
  const { nextFocus } = loadPVUI();
  assert.equal(nextFocus(0, 3, false), 1);
  assert.equal(nextFocus(2, 3, false), 0); // last → first
  assert.equal(nextFocus(0, 3, true), 2); // first → last
  assert.equal(nextFocus(-1, 3, false), 0); // focus outside → first
  assert.equal(nextFocus(-1, 3, true), 2);
  assert.equal(nextFocus(0, 0, false), -1);
});

test("a sheet is a labelled modal dialog with a close button and a focus trap marker", () => {
  const html = loadPVUI().sheetHtml({ id: "s1", title: "Koszty <podróży>", html: "<p>x</p>", size: "lg" });
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="s1-title"/);
  assert.match(html, /<h2 class="pv-sheet-title" id="s1-title">Koszty &lt;podróży&gt;<\/h2>/);
  assert.match(html, /class="pv-sheet pv-sheet-lg"/);
  assert.match(html, /data-pv-trap/);
  assert.match(html, /data-pv-close aria-label="Zamknij"/);
  assert.match(html, /<div class="pv-sheet-body"><p>x<\/p><\/div>/);
});

test("unknown sizes fall back to the standard sheet, and English labels follow the page language", () => {
  const html = loadPVUI("en").sheetHtml({ id: "s2", title: "Costs", size: "huge" });
  assert.match(html, /class="pv-sheet pv-sheet-md"/);
  assert.match(html, /aria-label="Close"/);
  assert.doesNotMatch(html, /pv-sheet-foot/);
});

test("the module loads before app.js so Back closes a sheet before the page router sees it", () => {
  const html = read("index.html");
  assert.ok(html.indexOf("/assets/app.ui.js") > 0 && html.indexOf("/assets/app.ui.js") < html.indexOf("/assets/app.js"));
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.ui\.js'/);
  const ui = read("assets/app.ui.js");
  assert.match(ui, /addEventListener\('popstate'[\s\S]*stopImmediatePropagation/);
});

test("the trip page sheets use the shared Back, scroll and focus behaviour", () => {
  const js = read("assets/app.js");
  assert.match(js, /class="tp-sheet tp-sheet-\$\{TRIPV\.sheet\}[^>]*data-pv-trap/);
  assert.match(js, /PVUI\.layer\.enter\('trip'/);
  assert.match(js, /PVUI\.layer\.leave\('trip'\)/);
});

test("the stepper marks done, current and later steps, and disables steps not reached yet", () => {
  const steps = [{ label: "Loty", info: "RZE 06:25" }, { label: "Dojazd na lotnisko", info: "Autobus 0A" }, { label: "Na miejscu" }, { label: "Plan podróży" }];
  const html = loadPVUI().stepper(steps, 2, { attr: "data-flight-step" });
  assert.match(html, /<nav class="pv-stepper" aria-label="Kroki planowania">/);
  assert.match(html, /--pv-steps:4/);
  assert.match(html, /class="pv-step done"><button type="button" data-flight-step="1" aria-current="false">/);
  assert.match(html, /class="pv-step on"><button type="button" data-flight-step="2" aria-current="step">/);
  assert.match(html, /data-flight-step="3" disabled/);
  assert.match(html, /<span class="pv-sr">Krok 1 z 4, gotowe: <\/span>/);
  assert.match(html, /<p class="pv-step-now" aria-hidden="true"><span>Krok 2 z 4<\/span> · <b>Dojazd na lotnisko<\/b> · Autobus 0A<\/p>/);
  assert.doesNotMatch(html, /Na miejscu<\/span><small>/); // no info for steps not reached
});

test("a later step can be enabled, labels are escaped and the current step is clamped", () => {
  const html = loadPVUI("en").stepper([{ label: "Connection" }, { label: "Save <trip>", enabled: true }], 9, { attr: "data-ground-step" });
  assert.match(html, /data-ground-step="2" aria-current="step"/);
  assert.match(html, /Save &lt;trip&gt;/);
  assert.match(html, /Step 2 of 2/);
});

test("phones show every step's name under its dot", () => {
  const css = read("assets/app.shell.css");
  const phone = css.match(/@media \(max-width:899px\)\{\s*\.pv-stepper\{[\s\S]*?\n\}/)?.[0];
  assert.ok(phone, "phone rules of the stepper");
  assert.match(phone, /\.pv-step-label\{[^}]*white-space:normal/);
  assert.doesNotMatch(phone, /clip:rect/); // the names are not hidden for screen readers only
});

test("planner icon tiles are not painted on the masked icon itself", () => {
  const css = read("assets/app.ref.css");
  for (const sel of [/\.rt-list li>i\{([^}]*)\}/, /\.xt-opt i\{([^}]*)\}/]) assert.doesNotMatch(css.match(sel)[1], /background/);
});

test("both planner step bars use the shared stepper", () => {
  const js = read("assets/app.js");
  assert.match(js, /function stepBar\(P, f\)\{[\s\S]*?PVUI\.stepper\(steps, cur, \{attr:'data-flight-step'/);
  assert.match(js, /function groundStepBar\(P\)\{[\s\S]*?PVUI\.stepper\(steps, cur, \{attr:'data-ground-step'\}/);
});

test("the planner's journey line keeps details out of the page and opens them in a sheet", () => {
  const js = read("assets/app.js");
  const fn = js.slice(js.indexOf("function journeyLine("), js.indexOf("function compareHtml("));
  assert.doesNotMatch(fn, /jl-details|jl-panel/); // no inline detail column any more
  assert.match(fn, /JL_DETAIL\.set\(k, \{title, sub, detail\}\)/);
  assert.match(fn, /aria-haspopup="dialog"/);
  assert.match(js, /function openJourneyDetail\(k\)\{[\s\S]*?PVUI\.sheet\.open\(/);
  assert.match(js, /closest\('\[data-jl\]'\); if\(jl\)\{ openJourneyDetail\(jl\.dataset\.jl\)/);
});

test("cost breakdowns, price assumptions, baggage and the route step by step open in a sheet", () => {
  const js = read("assets/app.js");
  const between = (a, b) => js.slice(js.indexOf(a), js.indexOf(b, js.indexOf(a)));
  // the shared button keeps its content ready and opens it in PVUI.sheet; the planner's click handler opens it
  assert.match(between("function infoButton(", "function openInfo("), /data-pv-info="\$\{k\}" aria-haspopup="dialog"/);
  assert.match(between("function openInfo(", "function journeyLine("), /PVUI\.sheet\.open\(/);
  assert.match(js, /closest\('\[data-pv-info\]'\); if\(inf\)\{ openInfo\(inf\.dataset\.pvInfo\)/);
  // a map or flight button inside a sheet closes it first, then opens the map or flight window
  assert.match(between("function wireSheet(", "const INFO="), /\[data-route\][\s\S]*h\.close\(\); openTripMap/);
  // step 2: fuel and ticket assumptions are no longer printed under the table; the route is behind a button
  const cmp = between("function compareHtml(", "const MODE_OF_ICON");
  assert.doesNotMatch(cmp, /<small>Samochód: koszt paliwa/);
  assert.match(cmp, /infoButton\('Jak liczymy koszt dojazdu'/);
  const acc = between("function accessDetails(", "/* ---------- Z lotniska");
  assert.doesNotMatch(acc, /\$\{o\.steps\?\.length\?stepsHtml\(o\.steps\):''\}\s*\$\{o\.back/); // no inline step list
  assert.match(acc, /infoButton\('Trasa krok po kroku'/);
  // step 4: the total and the per-person price stay; the rows go to "Szczegóły kosztów"
  assert.match(js, /<div class="plan-extra">\$\{costSummary\(tripCosts\(P,offer\)\)\}/);
  assert.match(between("function costSummary(", "/* ---------- Pogoda"), /infoButton\('Szczegóły kosztów'[\s\S]*costCard\(c,\{head:false\}\)/);
  // flight cards: no per-mode price list on the card, a "Rozbicie ceny" button with the baggage note instead
  assert.doesNotMatch(between("function flightPlanCard(", "function alertButton("), /priceSplit\(P,f\)/);
  assert.doesNotMatch(between("function planSummaryCard(", "function flightNote("), /priceSplit\(P,f\)/);
  assert.match(between("function priceInfo(", "function priceHeadline("), /priceSplit\(P,f\)[\s\S]*BAGGAGE_NOTE/);
});

test("the trip page's own cost sheet still shows every cost row", () => {
  const js = read("assets/app.js");
  assert.match(js, /if\(k==='cost'\) return costCard\(costs\);/);
});

test("the Booking.com link carries the chosen property type and rooms, never more rooms than adults", () => {
  const js = read("assets/app.js");
  const start = js.indexOf("const BOOKING_TYPES="), end = js.indexOf("function bookingSearchLink(");
  const ctx = { URL, localStorage: { getItem: () => JSON.stringify({ rooms: 3, type: "204" }) } };
  vm.runInNewContext(js.slice(start, end) + ";this.f=bookingWithOpts;this.o=BOOK_OPT;", ctx);
  const base = "https://www.booking.com/searchresults.html?ss=Rome&checkin=2027-04-08&checkout=2027-04-11&group_adults=2&no_rooms=1";
  const u = new URL(ctx.f(base));
  assert.equal(u.searchParams.get("no_rooms"), "2"); // 3 rooms asked, 2 adults
  assert.equal(u.searchParams.get("nflt"), "ht_id=204");
  assert.equal(u.searchParams.get("ss"), "Rome");
  ctx.o.type = ""; ctx.o.rooms = 1;
  const v = new URL(ctx.f(base + "&nflt=ht_id%3D201"));
  assert.equal(v.searchParams.get("nflt"), null);
  assert.equal(ctx.f("https://example.com/x?no_rooms=1"), "https://example.com/x?no_rooms=1"); // other sites untouched
  // both hotel boxes (planner and trip page) use it
  assert.equal((js.match(/\$\{search\}(?:\$\{[^}]*stay-or[^}]*\})?\$\{bookingSearchLink\(link\)\}/g) || []).length, 2);
});

test("a stay at a destination next to the airport is searched in the city, not at the airport", () => {
  const js = read("assets/app.js");
  assert.match(js, /const city=d\?\.target\?\.centre\?\(d\.target\.label\|\|d\.city\):\(H\.to\|\|d\?\.city\|\|''\);/);
});

test("touch screens pick the time from hour and minute lists, kept in sync with the time field", () => {
  const js = read("assets/app.js"), css = read("assets/app.shell.css");
  const fn = js.slice(js.indexOf("(function timeSelects(){"), js.indexOf("const MAX_VIAS="));
  assert.match(fn, /matchMedia\?\.\('\(pointer:coarse\)'\)/);
  assert.match(fn, /<option value="">Teraz<\/option>/); // empty hour = now, as before
  assert.match(fn, /Object\.defineProperty\(plTime,'value'/); // code that sets plTime.value updates the lists
  assert.match(fn, /dispatchEvent\(new Event\('change'/);
  assert.match(css, /\.pl-hm-on > input\[type="time"\]\{ display:none; \}/);
});

test("step 4 has one primary action, saving says it is not a booking, and purchase links name the site", () => {
  const js = read("assets/app.js");
  const card = js.slice(js.indexOf("function planSummaryCard("), js.indexOf("function flightNote("));
  assert.match(card, /<button class="btn-ghost ps-more" type="button" data-open-flight="plan"/);
  assert.doesNotMatch(card, /class="btn-grad"/);
  assert.match(card, /Kup bilet na ryanair\.com/);
  assert.match(card, /Otwiera stronę przewoźnika/);
  // every save bar (flight, ground, several places) carries the note, and "Zakończ" takes over as primary after saving
  assert.equal((js.match(/\$\{SAVE_NOTE\}/g) || []).length, 3);
  assert.match(js, /const saveCls=P=>savedNote\(P\)\?'btn-ghost':'btn-grad';/);
  assert.match(js, /class="\$\{done\?'btn-ghost':'btn-grad'\}" data-trip-save="booked"/);
  // a hotel is never required to save: the save buttons depend on the chosen transfer only
  const bar = js.slice(js.indexOf("function tripSaveBar("), js.indexOf("/* ---------- Mapa komunikacji miasta"));
  assert.match(bar, /const ready=!!chosen;/);
  assert.doesNotMatch(bar, /ready=[^;]*hotel/i);
});

test("9a/9b: the next trip card picks its actions by the trip's phase", () => {
  const app = fs.readFileSync(path.resolve(__dirname, "..", "assets/app.js"), "utf8");
  const src = app.slice(app.indexOf("function tripPhase("), app.indexOf("function nextTripExtras("));
  const ctx = {}; vm.runInNewContext(`${src}; this.tripPhase = tripPhase;`, ctx);
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(ctx.tripPhase("2026-12-04", "2026-12-07", "2026-11-28")), { phase: "before", days: 6 });
  assert.deepEqual(plain(ctx.tripPhase("2026-12-04", "2026-12-07", "2026-12-04")), { phase: "travel" });
  assert.deepEqual(plain(ctx.tripPhase("2026-12-04", "2026-12-07", "2026-12-05")), { phase: "during", dayN: 2, of: 4 });
  assert.deepEqual(plain(ctx.tripPhase("2026-12-04", "", "2026-12-05")), { phase: "after" });
  assert.deepEqual(plain(ctx.tripPhase("", "", "2026-12-05")), { phase: "undated" });
  // My Trips is now a collection of trip cards (app.trips.js); the nearest trip is one highlighted card, not a second card
  assert.match(app, /PVT\.cardHtml\(v,\{menu:MTV\.menu===v\.key, t:L2\}\)/);
  assert.doesNotMatch(app, /nextTripCard\(/);
  assert.match(app, /\$\{isNext\?MYT\.nextHtml:''\}/);
  // no duplicates of what the row already has (title opens the trip, chips show the sightseeing plan):
  // only a small "Dodaj nocleg" next to the weather when there is no stay yet
  const from = app.indexOf("function nextTripExtras(");
  const extras = app.slice(from, app.indexOf("return MYT.nextHtml;", from));
  assert.match(extras, /const stay=!hotel&&!f\.shared&&ph\.phase!=='during'\?`<button type="button" class="tl-next-stay"[^`]*data-next-sheet="hotel"/);
  assert.match(extras, /\$\{wx\?`<span class="nt-wx">\$\{wx\}<\/span>`:''\}\$\{stay\}<\/div>/);
  assert.doesNotMatch(extras, /Otwórz podróż|Plan zwiedzania|nt-acts/);
});
