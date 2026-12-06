"use strict";

// Local exploring stages 3–4: the day timeline (segments with mode, times, verification; ferries never on foot;
// breaks, bookings, the way back), the split layout, and sightseeing mode (current/next, visited, skip, +15 min,
// breaks, rest of the day from now) — with what the server keeps.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { normalizePlan } = require("../src/explore-plans");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const D = "2026-12-04";
function plan(PVP) {
  const p = PVP.newPlan("Dubrownik");
  p.places.push({ id: "aaaaaa1", name: "Stradun", day: D, order: 0, min: 30 }, { id: "aaaaaa2", name: "Lokrum", day: D, order: 1, min: 120 }, { id: "aaaaaa3", name: "Mury", day: D, order: 2, min: 60, fixed: { day: D, time: "15:00" } });
  p.days[D] = { start: "09:00", meal: true, mealMin: 45, returnHome: true };
  return p;
}
const LEGS = [{ km: 1.2, min: 20, routed: true }, { km: 1.8, min: 25, routed: true, ferry: { km: 1.5 } }, { km: 1.9, min: 28, routed: false }];

test("the timeline lists start, stretches and visits with times; a boat crossing is a boat, an estimate says so", () => {
  const { PVP } = load();
  const e = PVP.buildTimeline(plan(PVP), D, { legs: LEGS, startLabel: "Hotel Mlini", back: 30, backKm: 11, mode: "walk" });
  const kinds = e.map((x) => x.type + (x.mode ? ":" + x.mode : x.kind ? ":" + x.kind : ""));
  assert.deepEqual(JSON.parse(JSON.stringify(kinds)), ["start", "move:walk", "visit", "move:ferry", "visit", "break:meal", "move:walk", "wait", "visit", "move:transit", "end"]);
  const first = e.find((x) => x.type === "visit");
  assert.equal(first.arrive, "09:20");
  assert.equal(first.leave, "09:50");
  const boat = e.find((x) => x.mode === "ferry");
  assert.equal(boat.ferryKm, 1.5);
  assert.equal(e.find((x) => x.type === "move" && x.i === 2).verified, false);
  const mury = e.find((x) => x.id === "aaaaaa3");
  assert.equal(mury.arrive, "15:00", "waits for the booking");
  assert.equal(e.at(-1).type, "end");
  const html = PVP.timelineHtml(e, { t, gdir: () => "https://www.google.com/maps/dir/?api=1" });
  assert.match(html, /Łódź \/ prom/);
  assert.match(html, /Rejs: sprawdź godziny/);
  assert.doesNotMatch(html, /po chodnikach/, "a checked route needs no badge; only estimates and crossings are marked");
  assert.doesNotMatch(html, /Czasy przejścia są orientacyjne/, "mixed: estimates are marked one by one");
  assert.doesNotMatch(html, /tl-cam|xa-gdir/, "no camera or big directions buttons while planning");
  assert.match(html, /≈ szacunek/);
  assert.match(html, /data-xp-tl="0"/);
  assert.match(html, /Przerwa na posiłek/);
  assert.match(html, /Czekasz na rezerwację/);
});

test("a far stop is never a walk and the day's times do not wrap past midnight (Burgas: a coast's pin 70 km away)", () => {
  const { PVP, PVX } = load();
  const p = PVP.newPlan("Burgas");
  p.places.push({ id: "bbbbbb1", name: "Bulgarian Black Sea Coast", day: D, order: 0, min: 45, kind: "park" },
    { id: "bbbbbb2", name: "Złatna rybka", day: D, order: 1, min: 75, kind: "food" },
    { id: "bbbbbb3", name: "Church of Sts. Cyril and Methodius", day: D, order: 2, min: 30 },
    { id: "bbbbbb4", name: "Archaeological Museum", day: D, order: 3, min: 90 });
  p.days[D] = { start: "09:00", meal: false, returnHome: true };
  // What the screenshot showed: straight-line estimates on foot, 957 min for 70.9 km.
  const legs = [70.9, 71, 32.2, 0.36].map((k) => ({ km: k, min: PVX.walkMin(k), routed: false }));
  const e = PVP.buildTimeline(p, D, { legs, startLabel: "Solea Family Hotel", back: PVX.walkMin(23.6), backKm: 23.6, mode: "walk" });
  const moves = e.filter((x) => x.type === "move");
  assert.deepEqual(JSON.parse(JSON.stringify(moves.map((m) => m.mode))), ["transit", "transit", "transit", "walk", "transit"], "only the 360 m stretch is on foot");
  assert.ok(moves.filter((m) => m.far).length === 4);
  for (const m of moves) assert.ok(m.min < 240, `${m.to}: ${m.min} min is a ride, not a 16-hour walk`);
  const visits = e.filter((x) => x.type === "visit");
  for (let i = 1; i < visits.length; i++) assert.ok(visits[i].at > visits[i - 1].at, "times only move forward");
  assert.ok(visits.every((v) => v.at < 1440), "the whole plan fits in the day");
  const html = PVP.timelineHtml(e, { t });
  assert.match(html, /Za daleko na pieszo: Bulgarian Black Sea Coast/);
  assert.match(html, /Komunikacja/);
  assert.doesNotMatch(html, /957 min/);
  // The moveMin used for the totals agrees: a far stretch on foot is a ride.
  assert.equal(PVX.moveMin(70.9, "walk"), PVX.transitMin(70.9));
  assert.equal(PVX.moveMin(1, "walk"), PVX.walkMin(1));
});

test("a plan longer than the day is flagged, with +1 on times after midnight", () => {
  const { PVP } = load();
  const p = PVP.newPlan("X");
  p.places.push({ id: "cccccc1", name: "A", day: D, order: 0, min: 600 }, { id: "cccccc2", name: "B", day: D, order: 1, min: 480 });
  p.days[D] = { start: "09:00", meal: false, returnHome: false };
  const e = PVP.buildTimeline(p, D, { legs: [{ km: 0.5, min: 6 }, { km: 0.5, min: 6 }], mode: "walk" });
  const end = e.at(-1);
  assert.equal(end.over, true);
  assert.equal(end.at, 9 * 60 + 6 + 600 + 6 + 480);
  const html = PVP.timelineHtml(e, { t });
  assert.match(html, /nie mieści się w jednym dniu/);
  assert.match(html, /class="tl-next"[^>]*>\+1/);
  // runDelay counts past midnight instead of wrapping to an early hour.
  p.days[D].budget = 480;
  assert.equal(PVP.runDelay(p, D, e), end.at - (9 * 60 + 480));
});

test("sightseeing mode: the current and next place, visited/skip/extend, breaks, the rest of the day from now", () => {
  const { PVP } = load();
  const p = plan(PVP);
  p.places[0].visited = true; p.places[0].visitedAt = 1;
  p.days[D].run = { started: 1, breaks: [{ after: "aaaaaa1", min: 15 }] };
  const now = 11 * 60;
  const e = PVP.buildTimeline(p, D, { legs: LEGS, startLabel: "Hotel", mode: "walk", now });
  assert.ok(e.some((x) => x.type === "break" && x.kind === "rest" && x.min === 15));
  const lokrum = e.find((x) => x.id === "aaaaaa2");
  assert.ok(lokrum.arrive >= "11:00", "the rest of the day starts now");
  assert.equal(e.find((x) => x.id === "aaaaaa1").arrive, "09:20", "what was visited keeps its time");
  const cur = PVP.current(p, D);
  assert.equal(cur.cur.name, "Lokrum");
  assert.equal(cur.next.name, "Mury");
  const html = PVP.runHtml(p, D, e, { t, gdir: () => "https://www.google.com/maps/dir/?api=1" });
  for (const a of ["data-run-visited=\"aaaaaa2\"", "data-run-skip", "data-run-extend", "data-run-break=\"15\"", "data-run-stop", "data-xp-add-open", "Dalej", "1 z 3 miejsc"]) assert.ok(html.includes(a), a);
  p.places.forEach((x) => { x.visited = true; });
  assert.match(PVP.runHtml(p, D, [], { t }), /Dzień zwiedzania zakończony/);
  const stats = PVP.dayStats(plan(PVP), D, {});
  assert.equal(stats.runStarted, false);
  assert.match(PVP.dayHeadHtml(plan(PVP), D, stats, { t }), /title="Rozpocznij zwiedzanie"[^>]*>.*Rozpocznij<\/button>/);
});

test("the server keeps visit times and the day's sightseeing state, nothing else", () => {
  const doc = normalizePlan({ city: "X", places: [{ id: "aaaaaa1", name: "A", visited: true, visitedAt: 1764841200000 }], days: { [D]: { start: "09:00", run: { started: 1764838800000, breaks: [{ after: "aaaaaa1", min: 15 }, { after: "_start", min: 20 }, { after: "<x>", min: 5 }], done: true, evil: 1 } } } });
  assert.equal(doc.places[0].visitedAt, 1764841200000);
  assert.deepEqual(JSON.parse(JSON.stringify(doc.days[D].run)), { started: 1764838800000, breaks: [{ after: "aaaaaa1", min: 15 }, { after: "_start", min: 20 }], done: true });
});

test("Plan dni shows the timeline next to the map (split on desktop) and keeps editing one tap away", () => {
  const { PVX } = load();
  const items = [{ id: "aaaaaa1", name: "Stradun", lat: 42.64, lon: 18.11 }];
  const html = PVX.planHtml({ items, ctx: { home: { lat: 42.62, lon: 18.2, label: "Hotel" }, centre: null }, t, timeline: '<ol class="xp-tl"></ol>' });
  assert.match(html, /<div class="xp-split"><div class="xp-tlcol"><ol class="xp-tl">/);
  assert.match(html, /data-ed-open/, "the compact editor opens from the plan");
  assert.match(html, /<div class="xp-mapcol">/);
  const css = read("assets/app.explore.css");
  assert.match(css, /\.xp-split\{grid-template-columns:minmax\(0,1fr\) minmax\(0,1\.1fr\)/);
  const app = read("assets/app.js");
  assert.match(app, /m\.on\('click', \(\)=>xpTlSelect\(i, true\)\)/, "a marker selects its timeline item");
  assert.match(app, /if\(!fromMap\) xpMapPick\(`p\$\{i\}`\)/, "a timeline item shows its marker");
  assert.match(app, /data-run-start/);
});
