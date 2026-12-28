"use strict";

// Trip page → Plan → Dni: a day with sightseeing lists its places, each with a camera (the photo is stored with
// that place), and has "Rozpocznij zwiedzanie" that opens the day's sightseeing mode. Phones: round "+" to pick places.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("day places with a camera and a start button", () => {
  const app = read("assets/app.js"), td = read("assets/app.tripdash.js");
  assert.match(app, /quick:\{icon:'camera', label:L2\('Zdjęcie','Photo'\), attrs:`data-xp-photo="\$\{esc\(id\)\}" data-xp-photo-name=/);
  assert.match(app, /run:`data-tw-run="\$\{esc\(g\.day\)\}"`, runLabel:going\?L2\('Kontynuuj zwiedzanie'/);
  assert.match(app, /const twr=e\.target\.closest\('\[data-tw-run\]'\);[^\n]*xpPickDay\(f, day\);[^\n]*\n    xpOpenPlan\(f, \{mode:'run'\}\);/, "the full day plan opens in a window, not in Miejsca");
  assert.match(app, /const twph=e\.target\.closest\('#tripPage \.tw-days \[data-xp-photo\]'\); if\(twph && f\.trip\)\{ if\(xpPhotosOn\(f\)\) xpTakePhoto\(f, twph\.dataset\.xpPhoto/);
  assert.match(td, /const runBtn=d=>d\.run\?`<button type="button" class="tw-runbtn" \$\{d\.run\}>/);
});

test("a place in Dni opens its own window; the planner is a full-screen window; Miejsca never shows the day plan", () => {
  const app = read("assets/app.js");
  assert.match(app, /attrs:splan&&canAdd\?`data-tw-place="\$\{esc\(id\)\}" data-tw-pday=/);
  assert.match(app, /closest\('\[data-tw-place\]'\);[^\n]*EXP\.mp\.sheet=\{kind:'tlplace', id:twp\.dataset\.twPlace\}/);
  assert.match(app, /closest\('\[data-tw-plandays\]'\)[^\n]*xpOpenPlan\(f\)/);
  assert.match(app, /if\(window\.PVW\) XP\.tab=xpPlanOn\(\)\?'plan'/);
  assert.match(app, /function twSubOf\(f\)\{ return TW\.sub\.get\(tidOf\(f\)\)==='days'\?'days':'places'; \}/, "Miejsca is the default");
});

test("Dni: Wszystko, Transport or Zwiedzanie; transport leaves out the stay and sightseeing, sightseeing is grouped by activity", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.tripdash.js"), ctx); vm.runInNewContext(read("assets/app.places.js"), ctx);
  const { PVW, PVP } = ctx, t = (pl) => pl;
  const bar = PVW.daysBarHtml({ show: "see", plan: true, loose: 3 }, t);
  assert.match(bar, /data-tw-plandays[\s\S]*Planuj dni[\s\S]*3 miejsca bez dnia/);
  assert.match(bar, /data-tw-show="all" aria-pressed="false"[\s\S]*data-tw-show="move" aria-pressed="false"[\s\S]*data-tw-show="see" aria-pressed="true"/);
  assert.doesNotMatch(PVW.daysBarHtml({}, t), /data-tw-plandays/, "a shared or archived trip cannot be planned");
  assert.deepEqual([{ attrs: 'data-tp-step="out"' }, { attrs: 'data-tp-sheet="hotel"' }, { attrs: 'data-tw-day="2027-01-14"' }].map(PVW.isMove), [true, false, false]);
  const rows = PVW.withRides([{ time: "08:00" }, { time: "" }, { time: "20:10" }], [{ time: "09:20" }, { time: "21:00" }]);
  assert.equal(rows.map((x) => x.time).join(), "08:00,,09:20,20:10,21:00");
  const groups = PVP.byActivity([{ name: "Hyde Park", kind: "park" }, { name: "Muzeum", kind: "museum" }, { name: "St. James", kind: "park" }], t);
  assert.equal(groups.map((g) => `${g.key}:${g.places.map((x) => x.n).join("+")}`).join(), "park:1+3,museum:2");
  const html = PVW.dayPlanHtml([{ label: "D", rows: [], groups: [{ icon: "tree", label: "Parki", rows: [{ title: "Hyde Park" }] }] }], t);
  assert.match(html, /tw-actgroup[\s\S]*Parki <small>1<\/small>[\s\S]*Hyde Park/);
  assert.doesNotMatch(html, /Czas wolny/);
});

test("Dni: the way there and the visit are separate rows, each with its own hours; every day with places has the button", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.tripdash.js"), ctx); vm.runInNewContext(read("assets/app.places.js"), ctx);
  const { PVW, PVP } = ctx, t = (pl) => pl;
  const plan = { places: [{ id: "a", name: "Hyde Park", kind: "park", min: 90, day: "d", order: 0 }], days: { d: { start: "10:30", meal: false, returnHome: false } } };
  const entries = PVP.buildTimeline(plan, "d", { legs: [{ km: 2, min: 30, routed: true }], startLabel: "Hotel" });
  const rows = PVP.dayRows(entries, t);
  assert.equal(rows.map((r) => r.range).join(), "10:30 – 11:00,11:00 – 12:30");
  assert.equal(rows[0].leg, true); assert.equal(rows[0].from, "Hotel"); assert.match(rows[0].title, /^Pieszo 30 min · 2\u00a0km$/);
  assert.equal(rows[1].id, "a"); assert.match(rows[1].sub, /^Zwiedzanie /);
  assert.equal(PVP.daySum(entries, t), "1 miejsce · 10:30 – 12:30");
  const html = PVW.dayPlanHtml([{ day: "d", no: 2, label: "Czwartek", sum: "1 miejsce", rows, run: 'data-tw-run="d"', open: true }], t, { phone: true });
  assert.match(html, /tw-dayno" aria-hidden="true">2<[\s\S]*data-tw-run="d"[\s\S]*tw-way[\s\S]*10:30 – 11:00[\s\S]*tw-visit[\s\S]*11:00 – 12:30[\s\S]*Hyde Park/);
  assert.match(read("assets/app.js"), /\.\.\.\(places\.length&&canAdd\?\{run:/, "not only today: every day with places");
});

test("Planuj dni only adds places: the same view for a started and a new day, no sightseeing mode", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.places.js"), ctx);
  const { PVP } = ctx, t = (pl) => pl, days = [{ value: "d1", label: "śr." }, { value: "d2", label: "czw." }];
  const plan = { places: [{ id: "a", name: "Hyde Park", day: "d1", order: 0 }, { id: "b", name: "Big Ben", day: "", order: 0 }, { id: "c", name: "Tower", day: "d2", order: 0 }], days: { d1: { run: { started: 1 } } } };
  const view = (day) => PVP.dayPickHtml(plan, day, { entries: PVP.buildTimeline(plan, day, {}), stats: PVP.dayStats(plan, day, {}), days, t });
  const one = view("d1"), two = view("d2");
  for (const html of [one, two]) assert.doesNotMatch(html, /data-run-|Rozpocznij|Kontynuuj|ds-metrics|data-xp-mapfull/);
  assert.match(one, /Dodaj do Dnia 1[\s\S]*data-dp-add="b"[\s\S]*data-dp-off="a"[\s\S]*Przenieś z innego dnia[\s\S]*data-dp-add="c"/);
  assert.match(two, /Dodaj do Dnia 2[\s\S]*data-dp-add="b"[\s\S]*data-dp-off="c"[\s\S]*data-dp-add="a"/);
  assert.match(read("assets/app.js"), /running=!picking && stats\.runStarted/);
});

test("phones: Wybierz is a round + button, the name stays for screen readers", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /\.xa-row \.xa-add\{width:44px; height:44px;/);
  assert.match(css, /\.xa-row \.xa-add>span\{display:none\}/);
  assert.match(read("assets/app.explore.js"), /data-xp-add="\$\{esc\(a\.id\)\}" aria-label=/);
});
