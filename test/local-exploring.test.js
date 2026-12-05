"use strict";

// Local exploring, stage 1 (docs/LOCAL_EXPLORING.md): the plan document (collected places, days, settings), its
// migration from the old day groups, day maths, ordering and spreading over days, the server store and the screens.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { normalizePlan, settingsOf, MAX_PLACES } = require("../src/explore-plans");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams }; vm.runInNewContext(read("assets/app.explore.js"), ctx); vm.runInNewContext(read("assets/app.places.js"), ctx); return ctx; }
const t = (pl) => pl;
const j = (x) => JSON.parse(JSON.stringify(x));
const D1 = "2026-12-03", D2 = "2026-12-04";
const GROUPS = [
  { city: "Dubrownik", day: D1, start: "10:00", budget: 300, mode: "walk", items: [{ id: "aaaaaa1", name: "Stradun", lat: 42.6413, lon: 18.1086, min: 30 }, { id: "aaaaaa2", name: "Mury", lat: 42.642, lon: 18.1075, from: "prev", min: 60 }] },
  { city: "Dubrownik", day: D2, items: [{ id: "aaaaaa3", name: "Lokrum", lat: 42.625, lon: 18.122 }] },
  { city: "Kotor", trip: true, day: D2, items: [] },
];

test("old day plans become one plan per city without losing a place or a setting, and map back to the same groups", () => {
  const { PVP } = load();
  const plan = PVP.fromGroups(GROUPS, "Dubrownik", D1);
  assert.equal(plan.places.length, 3);
  assert.deepEqual(j(plan.places.map((p) => [p.name, p.day, p.order])), [["Stradun", D1, 0], ["Mury", D1, 1], ["Lokrum", D2, 0]]);
  assert.equal(plan.days[D1].start, "10:00");
  assert.equal(plan.migrated, true);
  const groups = PVP.toGroups(plan, GROUPS);
  assert.ok(groups.some((g) => g.city === "Kotor" && g.trip), "day trips are left alone");
  const d1 = groups.find((g) => g.day === D1 && g.city === "Dubrownik");
  assert.deepEqual(j(d1.items.map((x) => x.name)), ["Stradun", "Mury"]);
  assert.equal(d1.budget, 300);
});

test("places are collected without a day, assigned, moved between days and reordered; taking one off a day keeps it", () => {
  const { PVP } = load();
  const plan = PVP.fromGroups(GROUPS, "Dubrownik", D1);
  plan.places.push({ id: "bbbbbb1", name: "Muzeum", lat: 42.64, lon: 18.11, day: "", priority: "must" });
  assert.equal(PVP.unassigned(plan).length, 1);
  PVP.assign(plan, "bbbbbb1", D2);
  assert.deepEqual(j(PVP.dayPlaces(plan, D2).map((p) => p.name)), ["Lokrum", "Muzeum"]);
  PVP.move(plan, "bbbbbb1", -1);
  assert.deepEqual(j(PVP.dayPlaces(plan, D2).map((p) => p.name)), ["Muzeum", "Lokrum"]);
  PVP.assign(plan, "aaaaaa3", D1);
  assert.deepEqual(j(PVP.dayPlaces(plan, D1).map((p) => p.name)), ["Stradun", "Mury", "Lokrum"]);
  // The day view saved a new order without "Mury": it goes back to My places, it is not deleted.
  PVP.syncDay(plan, D1, [{ id: "aaaaaa3", name: "Lokrum" }, { id: "aaaaaa1", name: "Stradun" }], { start: "08:30" });
  assert.deepEqual(j(PVP.dayPlaces(plan, D1).map((p) => p.name)), ["Lokrum", "Stradun"]);
  assert.ok(plan.places.find((p) => p.name === "Mury" && p.day === ""));
  assert.equal(plan.days[D1].start, "08:30");
});

test("a day adds up visits, travel, a meal break and the way back, and names its conflicts", () => {
  const { PVP } = load();
  const plan = PVP.fromGroups(GROUPS, "Dubrownik", D1);
  plan.places[1].fixed = { day: D1, time: "09:30" };
  plan.days[D1] = { start: "10:00", budget: 180, meal: true };
  const s = PVP.dayStats(plan, D1, { mins: [20, 5], back: 25 });
  assert.equal(s.visit, 30 + 60);
  assert.equal(s.travel, 25);
  assert.equal(s.meal, 60);
  assert.equal(s.ret, 25);
  assert.equal(s.total, 30 + 60 + 25 + 60 + 25);
  assert.ok(s.conflicts.some((c) => c.kind === "time"));
  assert.ok(s.conflicts.some((c) => c.kind === "late" && c.name === "Mury"));
  plan.days[D1].pace = "easy";
  assert.ok(PVP.dayStats(plan, D1, {}).visit > s.visit, "a relaxed pace takes longer");
});

test("the shortest order and spreading over days are proposals that never drop a place", () => {
  const { PVP } = load();
  const start = { lat: 42.64, lon: 18.10 };
  const list = [{ id: "c", lat: 42.70, lon: 18.20 }, { id: "a", lat: 42.641, lon: 18.101 }, { id: "b", lat: 42.66, lon: 18.15 }, { id: "f", lat: 42.65, lon: 18.12, fixed: { day: D1, time: "17:00" } }];
  const ids = PVP.optimise(list, start);
  assert.equal(ids.length, 4);
  assert.deepEqual(j(ids.filter((x) => x !== "f")), ["a", "b", "c"]);
  const plan = PVP.newPlan("Dubrownik");
  for (const [i, p] of [[0, [42.64, 18.11]], [1, [42.641, 18.112]], [2, [42.62, 18.12]], [3, [42.621, 18.121]]]) plan.places.push({ id: `p${i}`, name: `P${i}`, lat: p[0], lon: p[1], day: "", min: 60 });
  plan.places.push({ id: "nolocation", name: "?", day: "" });
  const r = PVP.distribute(plan, [D1, D2]);
  const all = [...Object.values(r.assign).flat(), ...r.left];
  assert.equal(all.length, 5, "every place is either on a day or left unassigned");
  assert.ok(r.left.includes("nolocation"));
  const sameDay = (a, b) => Object.values(r.assign).some((ids2) => ids2.includes(a) && ids2.includes(b));
  assert.ok(sameDay("p0", "p1") && sameDay("p2", "p3"), "nearby places share a day");
});

test("the server keeps only known fields, bounded, and refuses a stale version", () => {
  const doc = normalizePlan({ city: "Dubrownik", places: [{ id: "aaaaaa1", name: "Stradun", lat: 42.64, lon: 18.1, priority: "must", day: D1, order: 0, fixed: { day: D1, time: "10:00" }, hack: "<x>", url: "javascript:alert(1)" }, { id: "bad", name: "x" }], days: { [D1]: { start: "10:00", budget: 300, evil: 1 }, nope: {} }, defaults: { pace: "fast", modes: ["walk", "rocket"] } });
  assert.equal(doc.places.length, 1);
  assert.equal(doc.places[0].hack, undefined);
  assert.equal(doc.places[0].url, undefined);
  assert.deepEqual(j(doc.places[0].fixed), { day: D1, time: "10:00" });
  assert.deepEqual(j(doc.days), { [D1]: { start: "10:00", budget: 300 } });
  assert.deepEqual(j(doc.defaults.modes), ["walk"]);
  assert.deepEqual(j(settingsOf({ end: "25:00", returnHome: false })), { returnHome: false });
  const many = normalizePlan({ city: "X", places: Array.from({ length: 200 }, (_, i) => ({ id: `id${String(i).padStart(4, "0")}`, name: `P${i}` })) });
  assert.equal(many.places.length, MAX_PLACES);
  const src = read("src/explore-plans.js");
  assert.match(src, /ELSE IF @current <> @version SELECT -1 AS version;/);
  assert.match(src, /code: "not-migrated"/);
  const schema = read("database/schema.sql");
  assert.match(schema, /CREATE TABLE dbo\.ExplorePlan/);
  assert.match(read("src/server.js"), /segments\[1\] === "explore-plans"/);
  assert.match(read("src/auth.js"), /DELETE FROM dbo\.ExplorePlan WHERE user_id = @userId/);
});

test("screens: three tabs, compact place cards with details, day head with settings and proposals", () => {
  const { PVP } = load();
  const plan = PVP.fromGroups(GROUPS, "Dubrownik", D1);
  plan.places.push({ id: "bbbbbb1", name: "Muzeum", day: "", priority: "must", min: 90 });
  const days = [{ value: D1, label: "czw., 3 grudnia" }, { value: D2, label: "pt., 4 grudnia" }];
  const tabs = PVP.tabsHtml("mine", { saved: 4, planned: 3 }, t);
  for (const l of ["Odkrywaj", "Miejsca do zwiedzania", "Moje miejsca", "Plan dni"]) assert.match(tabs, new RegExp(l));
  assert.doesNotMatch(tabs, /Dojazdy/);
  const html = PVP.collectionHtml(plan, { days, filter: "none", t });
  assert.match(html, /Muzeum/);
  assert.doesNotMatch(html, /Stradun/, "the filter shows only unassigned places");
  assert.doesNotMatch(html, /data-xp-distribute/, "no spreading over days in step 1");
  // details (priority, booking time, note) moved into the place menu → "Informacje o miejscu"
  const info = PVP.placeInfoHtml(plan.places.find((p) => p.id === "bbbbbb1"), { days, t });
  assert.match(info, /data-xp-prio="bbbbbb1" data-v="must" aria-pressed="true"/);
  assert.match(info, /data-xp-fixtime="bbbbbb1"/);
  const stats = PVP.dayStats(plan, D1, { mins: [10, 5], back: 20 });
  const head = PVP.dayHeadHtml(plan, D1, stats, { days, t, waiting: PVP.unassigned(plan), proposal: { title: "Kolejność", lines: ["1. A"], apply: () => {} } });
  assert.match(head, /data-xp-settings/);
  assert.match(head, /data-xp-apply/);
  assert.match(head, /Nieprzypisane miejsca \(1\)/);
  const settings = PVP.settingsHtml(PVP.settingsFor(plan, D1), { t, hotel: "Hotel Mlini" });
  for (const n of ["start", "end", "budget", "startFrom", "mode", "pace", "returnHome", "meal"]) assert.match(settings, new RegExp(`name="${n}"`));
  assert.match(settings, /Hotel: Hotel Mlini/);
});

test("the app keeps the plan on the server with a version, on the device as a copy, and mirrors it to the trip", () => {
  const src = read("assets/app.js");
  assert.match(src, /\/api\/explore-plans\?/);
  assert.match(src, /r\.status===409/);
  assert.match(src, /r\.status===503\)\{ EXP\.local=true/);
  assert.match(src, /localStorage\.setItem\(expStoreKey\(f\)/);
  assert.match(src, /PVP\.syncDay\(plan, day, items\.slice\(0,XP_MAX\), extra\|\|\{\}\)/, "edits in the day view reach the plan");
  assert.match(src, /explore:PVP\.toGroups\(plan, xpGroups\(f\.trip\)\)/);
  assert.match(read("index.html"), /app\.places\.js/);
  assert.match(read("assets/app.sw.js"), /app\.places\.js/);
});

test("spreading puts a place next to an already planned day before opening a new one", () => {
  const { PVP } = load();
  const plan = PVP.fromGroups(GROUPS, "Dubrownik", D1);
  plan.places.push({ id: "cccccc1", name: "Lovrijenac", lat: 42.6406, lon: 18.1037, day: "", min: 45 });
  const r = PVP.distribute(plan, [D1, D2, "2026-12-05"]);
  assert.ok((r.assign[D1] || []).includes("cccccc1"), "next to Stradun and the walls");
});
