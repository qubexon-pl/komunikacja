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
  assert.match(app, /quick:\{icon:'camera', label:L2\('Zdjęcie','Photo'\), attrs:`data-xp-photo="\$\{esc\(p\.id\)\}" data-xp-photo-name=/);
  assert.match(app, /run:`data-tw-run="\$\{esc\(g\.day\)\}"`, runLabel:going\?L2\('Kontynuuj zwiedzanie'/);
  assert.match(app, /const twr=e\.target\.closest\('\[data-tw-run\]'\);[^\n]*xpPickDay\(f, day\);[^\n]*\n    xpOpenPlan\(f\);/, "the full day plan opens in a window, not in Miejsca");
  assert.match(app, /const twph=e\.target\.closest\('#tripPage \.tw-days \[data-xp-photo\]'\); if\(twph && f\.trip\)\{ if\(xpPhotosOn\(f\)\) xpTakePhoto\(f, twph\.dataset\.xpPhoto/);
  assert.match(td, /const runBtn=d=>d\.run\?`<button type="button" class="tw-runbtn" \$\{d\.run\}>/);
});

test("a place in Dni opens its own window; the planner is a full-screen window; Miejsca never shows the day plan", () => {
  const app = read("assets/app.js");
  assert.match(app, /attrs:splan&&canAdd\?`data-tw-place="\$\{esc\(p\.id\)\}" data-tw-pday=/);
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

test("phones: Wybierz is a round + button, the name stays for screen readers", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /\.xa-row \.xa-add\{width:44px; height:44px;/);
  assert.match(css, /\.xa-row \.xa-add>span\{display:none\}/);
  assert.match(read("assets/app.explore.js"), /data-xp-add="\$\{esc\(a\.id\)\}" aria-label=/);
});
