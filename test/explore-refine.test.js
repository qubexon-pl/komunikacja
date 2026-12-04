"use strict";

// Targeted Local Exploring refinement: the compact "Edytuj plan dnia" editor, the stretch sheet (estimate vs timetable),
// a public-transport connection attached to the day plan, the "Transport i okolica" panel and the nearby categories
// with their own cache lifetimes.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { normalizePlan } = require("../src/explore-plans");
const { kindOf, overpassQuery } = require("../src/nearby");
const { createDiscoverPlaces } = require("../src/discover-places");
const { createProviderGuard } = require("../src/provider-guard");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const D = "2026-12-04";
function plan(PVP) {
  const p = PVP.newPlan("Dubrownik");
  p.places.push({ id: "aaaaaa1", name: "Stradun", day: D, order: 0, min: 30 }, { id: "aaaaaa2", name: "Lokrum", day: D, order: 1, min: 120, fixed: { day: D, time: "11:00" } });
  p.days[D] = { start: "09:00" };
  return p;
}

test("the editor shows one config section, numbered cards with times, stretch rows and a sticky save bar", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const entries = PVP.buildTimeline(p, D, { legs: [{ km: 1.2, min: 15, routed: true }, { km: 1.9, min: 28, routed: false }] });
  const html = PVP.editorHtml({ dayLabel: "Dzień 2 · pt 4 grudnia", start: "09:00", startFrom: "home", starts: [{ value: "home", label: "Nocleg" }, { value: "custom", label: "Własny punkt" }], places: p.places, entries, menu: "aaaaaa2", days: [{ value: D, label: "Dzień 2" }, { value: "2026-12-05", label: "Dzień 3" }], day: D, dirty: false, t });
  assert.equal((html.match(/class="ed-cfg"/g) || []).length, 1);
  assert.equal((html.match(/data-ed-handle/g) || []).length, 2, "every card has a drag handle");
  assert.match(html, /<span class="ed-num">1<\/span>[\s\S]*Stradun/);
  assert.match(html, /09:15–09:45/, "arrival–departure on the card");
  assert.equal((html.match(/data-ed-seg="/g) || []).length, 2, "a compact row for each stretch");
  for (const act of ["up", "down", "time", "from", "mode", "day", "remove"]) assert.match(html, new RegExp(`data-ed-act="${act}"`), act);
  assert.match(html, /data-ed-act="down"[^>]*disabled/, "the last place cannot move down");
  assert.match(html, /data-ed-save disabled/, "nothing to save yet");
  assert.match(html, /Anuluj/);
  assert.match(html, /<i class="fa-solid fa-lock"[^>]*><\/i> 11:00/, "a locked arrival time is visible");
  assert.doesNotMatch(html, /Zmień kolejność, start i czas/);
});

test("the stretch sheet says whether the time is an estimate, a street route or a timetable and offers navigation", () => {
  const { PVP } = load();
  const est = PVP.segmentSheetHtml({ type: "move", from: "Stradun", to: "Lokrum", dep: "09:45", arr: "10:13", min: 28, km: 1.9, mode: "walk", verified: false }, { links: { go: "https://www.google.com/maps/dir/?api=1&destination=1,2" }, t });
  assert.match(est, /Stradun → Lokrum/);
  assert.match(est, /Szacunek/);
  assert.match(est, /google\.com\/maps\/dir/);
  const ferry = PVP.segmentSheetHtml({ type: "move", from: "Stradun", to: "Lokrum", dep: "09:45", arr: "10:13", min: 28, km: 1.9, mode: "ferry", ferryKm: 1.5, verified: true }, { t });
  assert.match(ferry, /promem/, "a boat crossing warns about departure times");
  const ride = PVP.segmentSheetHtml({ type: "move", from: "Hotel", to: "Stradun", dep: "09:05", arr: "09:30", min: 25, mode: "transit", scheduled: true, source: "GTFS Libertas", stages: [{ kind: "walk", from: "Hotel", to: "Pile" }, { kind: "bus", line: "6", from: "Pile", to: "Ploče", dep: "09:10", arr: "09:25" }] }, { t });
  assert.match(ride, /Rozkład · GTFS Libertas/);
  assert.match(ride, /<b>6<\/b> Pile → Ploče · 09:10–09:25/);
});

test("a connection attached to the plan keeps its stages, times and source and drives the timeline", () => {
  const { PVP } = load();
  const p = plan(PVP);
  p.places[0].ride = { dep: "09:10", arr: "09:30", minutes: 20, source: "GTFS Libertas", steps: [{ kind: "bus", line: "6", from: "Pile", to: "Ploče", dep: "09:10", arr: "09:25" }] };
  p.places[1].legMode = "car";
  const saved = normalizePlan(JSON.parse(JSON.stringify(p)));
  const s = saved.places.find((x) => x.id === "aaaaaa1");
  assert.equal(s.ride.source, "GTFS Libertas");
  assert.equal(s.ride.steps[0].line, "6");
  assert.equal(saved.places.find((x) => x.id === "aaaaaa2").legMode, "car");
  const e = PVP.buildTimeline(saved, D, { legs: [{ km: 3, min: 12, routed: true }, { km: 1.9, min: 28, routed: false }] });
  const first = e.find((x) => x.type === "move" && x.i === 0);
  assert.equal(first.mode, "transit");
  assert.equal(first.scheduled, true);
  assert.equal(e.find((x) => x.type === "visit" && x.id === "aaaaaa1").arrive, "09:30", "arrival follows the timetable");
  assert.equal(e.find((x) => x.type === "move" && x.i === 1).mode, "car");
  assert.match(PVP.timelineHtml(e, { t, gdir: () => "" }), /wg rozkładu · GTFS Libertas/);
  const bad = normalizePlan({ city: "X", places: [{ id: "bbbbbb1", name: "Y", legMode: "rocket", ride: { dep: "25:99", steps: "nope" } }] });
  assert.equal(bad.places[0].legMode, undefined);
});

test("nearby knows pharmacies and transport stops; each category has its own cache lifetime", async () => {
  assert.equal(kindOf({ amenity: "pharmacy", name: "Ljekarna" }), "pharmacy");
  assert.equal(kindOf({ highway: "bus_stop", name: "Pile" }), "stop");
  assert.match(overpassQuery({ lat: 42.64, lon: 18.11, radius: 800, cats: ["pharmacy", "stop"] }), /pharmacy[\s\S]*bus_stop/);
  const day = 86400000, now = Date.parse("2026-11-30T12:00:00Z");
  const old = (cat, days) => Array.from({ length: 5 }, (_, i) => ({ key: `osm:${cat}${i}`, name: `${cat}${i}`, category: cat, lat: 42.64, lon: 18.11, source: "osm", fetchedAt: new Date(now - days * day).toISOString(), km: 0.1 }));
  let asked = 0;
  const make = (stored) => createDiscoverPlaces({ now: () => now, catalog: { near: async () => stored, upsert: async () => 0 }, nearby: async () => { asked += 1; return { places: [] }; }, guard: createProviderGuard("osm", { retries: 0 }) });
  await make([...old("stop", 20), ...old("history", 3)]).discover({ lat: 42.64, lon: 18.11, cats: ["stop", "history"] });
  assert.equal(asked, 0, "stops keep 30 days");
  await make([...old("food", 10), ...old("history", 3)]).discover({ lat: 42.64, lon: 18.11, cats: ["food", "history"] });
  assert.equal(asked, 1, "restaurants are refreshed after 7 days");
});

test("the day plan offers the editor and 'Transport i okolica' with a compact back arrow", () => {
  const app = read("assets/app.js"), explore = read("assets/app.explore.js");
  assert.match(explore, /data-ed-open/);
  assert.match(explore, /Edytuj plan dnia/);
  assert.doesNotMatch(explore, /Zmień kolejność, start i czas/);
  assert.match(app, /Transport i okolica/);
  assert.match(app, /class="trx-back" data-xa-tab="plan"/);
  assert.doesNotMatch(app, /Wróć do planu dni<\/button>/);
  for (const c of ["attr", "food", "shop", "stop", "beach", "pharm"]) assert.match(app, new RegExp(`\\['${c}'`), c);
  assert.match(app, /Nie udało się odświeżyć miejsc\. Spróbuj ponownie\./);
  assert.match(read("assets/app.explore.css"), /\.ed-bar\{[^}]*position:sticky/);
});

test("a saved photo has no save button again; the loading curtain is shown only on the first start", () => {
  const photos = read("assets/app.photos.js"), app = read("assets/app.js");
  assert.match(photos, /function markSaved\(id\)/);
  // A saved photo only says so (no per-photo save button at all).
  assert.match(photos, /!isNative\(\) && saved\.has\(p\.id\) \? `<span class="tp-photo-saved"/);
  assert.doesNotMatch(photos, /data-photo-save=/);
  assert.match(app, /function showOverlay\(t\)\{ if\(store\(BOOTED_KEY\)\) return;/);
  assert.match(app, /if\(norm\(settingsFrom\(shared\)\)===norm\(CFG\)\) return;/);
});

test("on phones dialogs fill the space between the bars with square corners (no dark corners above the menu)", () => {
  const css = read("assets/app.mobile.css");
  assert.match(css, /\.modal-content\{min-height:100%; border-radius:0 !important; box-shadow:none\}/);
  assert.doesNotMatch(css, /border-radius:0 0 22px 22px/);
});
