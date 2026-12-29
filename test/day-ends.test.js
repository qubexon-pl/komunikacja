"use strict";

// "Planuj dni": every day has a start and an end place (by default the stay). Both are shown, changeable and used in
// the times, the shortest order, the Google Maps route and what Pod.AI receives.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const agent = require("../src/plan-agent");
const { cleanInput } = require("../src/day-planner");

const D = "2027-01-14", t = (pl) => pl;
function load() { const c = { URLSearchParams }; vm.runInNewContext(read("assets/app.explore.js"), c); vm.runInNewContext(read("assets/app.places.js"), c); return c; }
const HOTEL = { lat: 51.52, lon: -0.17, label: "Hilton" };
function plan(PVP, day = {}) {
  const p = PVP.newPlan("Londyn"); p.days[D] = { start: "09:00", meal: false, ...day };
  [["a", 51.51, -0.16], ["b", 51.50, -0.12]].forEach(([id, lat, lon], order) => p.places.push({ id, name: id.toUpperCase(), lat, lon, min: 60, day: D, order }));
  return p;
}

test("the end place is the stay by default; the old 'no way back' setting still means the last place", () => {
  const { PVP } = load(), kind = (d) => PVP.endKind(PVP.settingsFor(plan(PVP, d), D));
  assert.equal(kind({}), "home");
  assert.equal(kind({ returnHome: false }), "none");
  assert.equal(kind({ endAt: "custom" }), "home", "a custom end without a position is not used");
  assert.equal(kind({ endAt: "custom", endLat: 51.9, endLon: 0.2 }), "custom");
  const s = PVP.setEnds({ start: "10:00" }, "end", "custom", { lat: 51.88, lon: 0.24, label: "Lotnisko" });
  assert.equal(JSON.stringify(s), JSON.stringify({ start: "10:00", returnHome: true, endAt: "custom", endLat: 51.88, endLon: 0.24, endName: "Lotnisko" }));
  assert.equal(JSON.stringify(PVP.setEnds(s, "end", "none")), JSON.stringify({ start: "10:00", returnHome: false }));
});

test("the end place survives the copy in the trip and back", () => {
  const { PVP } = load();
  for (const [day, want] of [[{ endAt: "custom", endLat: 51.88, endLon: 0.24, endName: "Lotnisko" }, "custom"], [{ endAt: "centre" }, "centre"], [{ returnHome: false }, "none"]]) {
    const back = PVP.fromGroups(PVP.toGroups(plan(PVP, day), []), "Londyn", D);
    assert.equal(PVP.endKind(PVP.settingsFor(back, D)), want);
  }
});

test("the timeline ends at the end place, with the way there", () => {
  const { PVP } = load();
  const tl = PVP.buildTimeline(plan(PVP), D, { legs: [{ km: 1, min: 15 }, { km: 3, min: 40 }], startLabel: "Hilton", endLabel: "Ibis", endKind: "home", back: 30, backKm: 2, backRouted: true });
  const way = tl.find((e) => e.back), end = tl.at(-1);
  assert.equal(way.to, "Ibis"); assert.equal(way.verified, true);
  assert.equal(end.label, "Ibis"); assert.equal(end.time, "12:25");
  assert.match(PVP.timelineHtml(tl, { t }), /Koniec dnia<\/b><small>Ibis/);
  const none = PVP.buildTimeline(plan(PVP, { returnHome: false }), D, { legs: [], endLabel: "Ibis", back: 30 });
  assert.ok(!none.some((e) => e.back)); assert.equal(none.at(-1).label, "");
});

test("Planuj dni shows both places with a button to change each, and as the first and last row of the plan", () => {
  const { PVP } = load(), p = plan(PVP);
  const entries = PVP.buildTimeline(p, D, { legs: [{ km: 1, min: 15 }, { km: 3, min: 40 }], startLabel: "Hilton", endLabel: "Lotnisko", endKind: "custom", back: 30, backKm: 2 });
  const html = PVP.dayPickHtml(p, D, { entries, ends: { start: { label: "Hilton", kind: "home" }, end: { label: "Lotnisko", kind: "custom" } }, t });
  assert.match(html, /data-dp-end="start"[\s\S]*Skąd zaczynasz[\s\S]*Hilton[\s\S]*data-dp-end="end"[\s\S]*Dokąd po zwiedzaniu[\s\S]*Lotnisko/);
  const list = html.slice(html.indexOf('id="dpIn"'));
  assert.match(list, /dp-pt[\s\S]*Hilton[\s\S]*09:00 · start[\s\S]*data-dp-off="a"[\s\S]*data-dp-off="b"[\s\S]*dp-pt[\s\S]*Lotnisko[\s\S]*12:25 · koniec, pieszo ≈ 30 min/);
  const pick = PVP.endPickHtml({ which: "end", opts: [{ kind: "home", label: "Hilton" }, { kind: "custom", label: "Inne" }], cur: "home", ask: "custom" }, t);
  assert.match(pick, /data-dp-end-set="home" aria-pressed="true"/); assert.match(pick, /data-dp-end-form="custom"/);
});

test("the shortest order counts the way to the end place", () => {
  const { PVP } = load(), at = (id, lon) => ({ id, lat: 51.5, lon }), list = [at("near", -0.16), at("far", -0.10)], start = { lat: 51.5, lon: -0.13 };
  assert.equal(PVP.optimise(list, start, { lat: 51.5, lon: -0.05 }).join(), "near,far");
  assert.equal(PVP.optimise(list, start, { lat: 51.5, lon: -0.20 }).join(), "far,near");
  assert.ok(PVP.routeLen(list, start, HOTEL) > PVP.routeLen(list, start));
});

test("fitting a day to its hours leaves time for the way to the end place", () => {
  const { PVP } = load(), spare = (end) => PVP.fitDay(plan(PVP, { end: "18:00" }), D, { start: HOTEL, end }).spare;
  assert.ok(spare(HOTEL) < spare(null));
});

test("Google Maps gets the whole day: start, places, end", () => {
  const { PVX } = load(), items = [{ id: "a", lat: 51.51, lon: -0.16 }];
  const q = new URL(PVX.mapsUrl(items, { home: HOTEL, centre: null, first: { ...HOTEL, kind: "home" }, last: { lat: 51.88, lon: 0.24 } })).searchParams;
  assert.equal(q.get("origin"), "51.52000,-0.17000"); assert.equal(q.get("destination"), "51.88000,0.24000"); assert.equal(q.get("waypoints"), "51.51000,-0.16000");
});

test("Pod.AI receives the start and end: for the order of a day and for each planned day", () => {
  assert.deepEqual(cleanInput({ from: HOTEL, to: { name: "Ibis", lat: 51.5, lon: -0.1 } }).to, { name: "Ibis", lat: 51.5, lon: -0.1 });
  assert.equal(cleanInput({ from: HOTEL }).to, undefined);
  const body = { city: "Londyn", centre: { lat: 51.507, lon: -0.128 }, home: HOTEL, days: [D], form: { start: "09:00", end: "12:00" }, keep: [{ id: "a", name: "A", lat: 51.519, lon: -0.169, min: 60 }] };
  const day = (ends) => { const input = agent.cleanInput({ ...body, ...(ends ? { ends: [{ day: D, ...ends }] } : {}) }), reg = new Map(); agent.tools(input, reg, {}); return agent.sanitize({ days: [{ day: D, stops: [{ ref: "k:a", minutes: 60 }] }] }, input, reg).days[0]; };
  const spot = { name: "Hilton", lat: HOTEL.lat, lon: HOTEL.lon }, air = { name: "Lotnisko", lat: 51.886, lon: 0.239 };
  assert.ok(day({ start: spot, end: spot }).ends > day().ends, "the way back counts");
  assert.equal(day({ start: spot, end: air }).fits, false, "the ride to the airport does not fit before 12:00");
  const from = day({ start: air, end: null });
  assert.ok(from.stops[0].rideMin > 60 && !from.stops[0].walkMin, "from the airport it is a ride, not a walk");
  assert.ok(from.walkKm < 1);
});

test("app wiring: hotel change day, airport, and the way back on the real route", () => {
  const app = read("assets/app.js");
  assert.match(app, /if\(cur && ctx\.last\)\{ cur\.pts\.push\(ctx\.last\); cur\.idx\.push\(items\.length\); \}/);
  assert.match(app, /to:end\?\{name:end\.label\|\|'', lat:end\.lat, lon:end\.lon\}:null/);
  assert.match(app, /ends:F\.days\.map\(day=>\{ const e=xpEnds\(f,c,day\)/);
  assert.match(app, /T\.ret\.from!==a\.iata/, "the airport is offered as an end only when the flight home leaves from it");
});
