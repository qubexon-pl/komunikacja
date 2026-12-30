"use strict";

// Trip page → Plan → Dni: a day with sightseeing lists its places, each with a camera (the photo is stored with
// that place), and has "Rozpocznij zwiedzanie" that opens the day's sightseeing mode. Phones: round "+" to pick places.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("day places with a camera; one sightseeing button above the days", () => {
  const app = read("assets/app.js");
  assert.match(app, /quick:\{icon:'camera', label:L2\('Zdjęcie','Photo'\), attrs:`data-xp-photo="\$\{esc\(id\)\}" data-xp-photo-name=/);
  assert.doesNotMatch(app, /run:`data-tw-run=/, "one sightseeing button above the days, none in the day cards");
  assert.match(app, /const twr=e\.target\.closest\('\[data-tw-run\]'\);[^\n]*xpPickDay\(f, day\);[^\n]*\n    xpOpenPlan\(f, \{mode:'run'\}\);/, "the full day plan opens in a window, not in Miejsca");
  assert.match(app, /const twph=e\.target\.closest\('#tripPage \.tw-days \[data-xp-photo\]'\); if\(twph && f\.trip\)\{ if\(xpPhotosOn\(f\)\) xpTakePhoto\(f, twph\.dataset\.xpPhoto/);
});

test("a place in Dni opens its own window; the planner is a full-screen window; Miejsca never shows the day plan", () => {
  const app = read("assets/app.js");
  assert.match(app, /attrs:splan&&canAdd\?`data-tw-place="\$\{esc\(id\)\}" data-tw-pday=/);
  assert.match(app, /closest\('\[data-tw-place\]'\);[^\n]*EXP\.mp\.sheet=\{kind:'tlplace', id:twp\.dataset\.twPlace\}/);
  assert.match(app, /closest\('\[data-tw-plandays\]'\)[^\n]*xpOpenPlan\(f\)/);
  assert.match(app, /if\(window\.PVW\) XP\.tab=xpPlanOn\(\)\?'plan'/);
  assert.match(app, /function twSubOf\(f\)\{ return TW\.sub\.get\(tidOf\(f\)\)==='places'\?'places':'days'; \}/, "the plan page is the default, collecting places opens from it");
  assert.match(app, /tb\.dataset\.twSub\|\|\(tab==='plan'\?'days':''\)/, "the Plan tab always opens the plan page");
});

test("Zwiedzanie shows only places; flights, rides and the stay are in the Loty i dojazdy window", () => {
  const app = read("assets/app.js"), ctx = {}; vm.runInNewContext(read("assets/app.tripdash.js"), ctx);
  const { PVW } = ctx, t = (pl) => pl;
  assert.doesNotMatch(app + PVW.seeBarHtml({}, t), /data-tw-show|twShow/, "no Wszystko / Transport / Miejsca filter");
  assert.match(app, /const places=PVP\.dayRows\(entries, L2\)\.filter\(x=>x\.id\)/, "no walks or breaks between the places");
  assert.match(app, /body:bar\+list/);
  assert.match(app, /link\('data-tp-sheet="moves"','route',L2\('Loty i dojazdy'/);
  assert.match(app, /if\(k==='moves'\) return twMovesHtml\(f, T\);/);
  assert.match(app, /if\(!back && \(TRIPV\.sheet==='moves'\|\|TRIPV\.back==='moves'\) && key!=='moves'\) back='moves';/, "a stage opened from the list leads back to it");
  assert.deepEqual([{ attrs: 'data-tp-step="out"' }, { attrs: 'data-tp-sheet="hotel"' }, { attrs: 'data-tw-day="2027-01-14"' }].map(PVW.isMove), [true, true, false]);
  const rows = PVW.withRides([{ time: "08:00" }, { time: "" }, { time: "20:10" }], [{ time: "09:20" }, { time: "21:00" }]);
  assert.equal(rows.map((x) => x.time).join(), "08:00,,09:20,20:10,21:00");
  const open = PVW.dayPlanHtml([{ day: "d", label: "D", rows: [], empty: "Dzień podróży" }], t, { phone: true, fold: false });
  assert.match(open, /Dzień podróży/); assert.doesNotMatch(open, /data-tw-dayfold/, "days in the window do not fold");
});

test("Dni: the way there and the visit are separate rows, each with its own hours; no sightseeing button in the day card", () => {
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
  assert.match(html, /tw-dayno" aria-hidden="true">2<[\s\S]*tw-way[\s\S]*10:30 – 11:00[\s\S]*tw-visit[\s\S]*11:00 – 12:30[\s\S]*Hyde Park/);
  assert.equal(PVW.dayPlanHtml([{ day: "d", label: "D", rows, run: 'data-tw-run="d"' }], t).includes("data-tw-run"), false);
});

test("Planuj dni: the same three numbered steps for a started and a new day, no sightseeing mode", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.places.js"), ctx);
  const { PVP } = ctx, t = (pl) => pl, days = [{ value: "d1", label: "śr." }, { value: "d2", label: "czw." }];
  const plan = { places: [{ id: "a", name: "Hyde Park", day: "d1", order: 0 }, { id: "a2", name: "Zoo", day: "d1", order: 1 }, { id: "b", name: "Big Ben", day: "", order: 0 }, { id: "c", name: "Tower", day: "d2", order: 0 }], days: { d1: { run: { started: 1 }, start: "10:30" } } };
  const view = (day, o = {}) => PVP.dayPickHtml(plan, day, { entries: PVP.buildTimeline(plan, day, {}), stats: PVP.dayStats(plan, day, {}), days, others: true, t, ...o });
  const one = view("d1"), two = view("d2");
  for (const html of [one, two]) {
    assert.doesNotMatch(html, /data-run-|Rozpocznij|Kontynuuj|ds-metrics|data-xp-mapfull|class="dp-ai"/);
    assert.match(html, /Krok 1:[\s\S]*Ustawienia dnia[\s\S]*data-xp-settings[\s\S]*Krok 2:[\s\S]*Wybierz miejsca[\s\S]*Krok 3:[\s\S]*Plan dnia/);
  }
  assert.match(one, /10:30 – 18:30 · pieszo/, "the settings step says what is set");
  assert.match(one, /data-dp-add="b"[\s\S]*Przenieś z innego dnia \(1\)[\s\S]*data-dp-add="c"[\s\S]*Krok 3:[\s\S]*data-dp-off="a"[\s\S]*data-jr-next="d2"[\s\S]*dalej Dzień 2/);
  assert.match(two, /data-dp-add="b"[\s\S]*data-dp-add="a"[\s\S]*Krok 3:[\s\S]*data-dp-off="c"[\s\S]*data-jr-next=""[\s\S]*Dzień gotowy/);
  assert.doesNotMatch(view("d1", { others: false }), /data-dp-add="c"/, "other days are folded");
  for (const id of ["a", "a2", "b", "c"]) assert.match(one, new RegExp(`data-dp-info="${id}"`), "every place has its info button");
  const ai = view("d1", { ai: true, orderAi: true });
  assert.match(ai, /Krok 2:[\s\S]*class="dp-ai" data-agent-day="d1"[\s\S]*Ułóż dzień z Pod\.AI[\s\S]*albo wybierz samodzielnie[\s\S]*data-dp-order="ai"/);
  const sort = view("d1", { sorting: true });
  assert.match(sort, /data-dp-move="a" data-dir="-1" disabled[\s\S]*data-dp-move="a" data-dir="1" [\s\S]*data-dp-move="a2" data-dir="1" disabled/);
  assert.doesNotMatch(sort, /data-dp-off/);
  assert.match(read("assets/app.js"), /running=!picking && stats\.runStarted/);
});

test("Planuj dni: a proposed order is shown with what moved, applied only on a tap and can be undone", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.places.js"), ctx);
  const html = ctx.PVP.orderProposalHtml({ ai: true, why: "Obiad w środku dnia.", rows: [{ name: "Tower", was: 2, arrive: "09:20", why: "" }, { name: "Borough Market", was: 1, arrive: "12:10", why: "Dobre na obiad" }, { name: "Zoo", was: 3, arrive: "14:00" }], now: 5.2, next: 4.1, late: [{ name: "Zoo", late: 20 }] }, (pl) => pl);
  assert.match(html, /Pod\.AI proponuje kolejność[\s\S]*Tower[\s\S]*było 2\.[\s\S]*Borough Market[\s\S]*Dobre na obiad[\s\S]*Zoo[\s\S]*bez zmian[\s\S]*spóźnienie na rezerwację[\s\S]*data-xp-apply[\s\S]*data-xp-discard/);
  const app = read("assets/app.js");
  assert.match(app, /expChange\(f,c,pr\.apply\); toast\([^\n]*expUndo\(f,c,snap\)\)/);
  assert.match(app, /scope:'order'/);
  assert.match(app, /prop=\{ids:short, ai:false/, "without an answer from AI the shortest route is proposed, and it says so");
});

test("Plan: rows for places and days, and start exploring the nearest day with places", () => {
  const ctx = {}; vm.runInNewContext(read("assets/app.tripdash.js"), ctx);
  const { PVW } = ctx, t = (pl) => pl;
  assert.match(PVW.planDaysRow({ loose: 6, planned: 0, total: 3 }, t), /data-tw-plandays[\s\S]*Zaplanuj pierwszy dzień[\s\S]*6 miejsc bez dnia/);
  assert.match(PVW.planDaysRow({ planned: 2, total: 3 }, t), /Zaplanowane dni: 2 z 3/);
  const places = ["Hyde Park", "Big <Ben>", "Tower", "Zoo"].map((name) => ({ name }));
  assert.match(PVW.planPlacesRow(places, {}, t), /data-dash-tab="plan" data-tw-sub="places"[\s\S]*Zebrane miejsca: 4[\s\S]*Hyde Park, Big &lt;Ben&gt; i 2 więcej/);
  assert.match(PVW.planPlacesRow([], {}, t), /Zbierz miejsca/);
  assert.doesNotMatch(PVW.planPlacesRow([], { shared: true }, t), /Zbierz/, "a shared trip is only looked at");
  assert.match(PVW.seeBarHtml({}, t), /tw-explorebtn" disabled[\s\S]*Rozpocznij zwiedzanie[\s\S]*Najpierw dodaj miejsca do dnia/);
  assert.match(PVW.seeBarHtml({ planned: 2, explore: { attrs: 'data-tw-full="d1"', sub: "Dzień 1" } }, t), /tw-explorebtn now" data-tw-full="d1"[\s\S]*Dzień 1/);
  const days = [{ day: "2027-01-13", count: 1, done: true }, { day: "2027-01-14", count: 0 }, { day: "2027-01-15", count: 2 }, { day: "2027-01-16", count: 1 }];
  assert.equal(PVW.exploreDay(days, "2027-01-01").day, "2027-01-15");
  assert.equal(PVW.exploreDay(days, "2027-01-16").day, "2027-01-16", "today wins over earlier days");
  assert.equal(PVW.exploreDay(days, "2027-01-14").day, "2027-01-15", "nothing today: the first day not marked as done");
  assert.equal(PVW.exploreDay([{ day: "a", count: 1 }, { day: "b", count: 7, started: true }], "0").day, "a", "a later started day does not jump ahead");
  assert.equal(PVW.exploreDay([{ day: "a", count: 1, done: true }, { day: "b", count: 7, done: true }], "0").day, "b", "all done: the last one, to look at");
  assert.equal(PVW.exploreDay([{ day: "a", count: 0 }], "0"), null);
});

test("phones: Wybierz is a round + button, the name stays for screen readers", () => {
  const css = read("assets/app.ref.css");
  assert.match(css, /\.xa-row \.xa-add\{width:44px; height:44px;/);
  assert.match(css, /\.xa-row \.xa-add>span\{display:none\}/);
  assert.match(read("assets/app.explore.js"), /data-xp-add="\$\{esc\(a\.id\)\}" aria-label=/);
});
