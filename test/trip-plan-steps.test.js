"use strict";

// Plan podróży w dwóch krokach: 1. Miejsca do zwiedzania (Odkrywaj · Zapytaj Podavo AI · Moje miejsca),
// 2. Plan dni — podróż dnia: skąd → dokąd (czas dojścia od razu), dzień gotowy → następny dzień.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const D1 = "2026-12-10", D2 = "2026-12-11";
const days = [{ value: D1, label: "czw., 10 grudnia" }, { value: D2, label: "pt., 11 grudnia" }];
function plan(PVP) {
  const p = PVP.newPlan("Kraków");
  p.places.push(
    { id: "w", name: "Wawel", kind: "castle", min: 75, lat: 50.054, lon: 19.9354, day: D1, order: 0 },
    { id: "r", name: "Rynek Główny", kind: "square", min: 20, lat: 50.0617, lon: 19.9373, day: "" },
    { id: "k", name: "Kazimierz", kind: "square", min: 20, lat: 50.0513, lon: 19.945, day: "" },
    { id: "m", name: "Muzeum", kind: "museum", min: 60, lat: 50.06, lon: 19.92, day: D2, order: 0 });
  return p;
}

test("two steps: Miejsca do zwiedzania with Discover, Ask Podavo AI and My places; then Plan dni", () => {
  const { PVP } = load();
  const one = PVP.tabsHtml("attr", { saved: 4, planned: 2, ask: true, days: 2, ready: 1 }, t);
  assert.match(one, /class="ps-step on" data-xa-tab="attr"[\s\S]*Miejsca do zwiedzania[\s\S]*4 miejsca wybrano/);
  assert.match(one, /data-xa-tab="plan"[\s\S]*Plan dni[\s\S]*gotowe dni: 1 z 2/);
  for (const k of ["attr", "ask", "mine"]) assert.match(one, new RegExp(`role="tab" class="xa-tab[^"]*" aria-selected="[a-z]+" data-xa-tab="${k}"`));
  assert.match(one, /Zapytaj Podavo AI/);
  const two = PVP.tabsHtml("plan", { saved: 4, ask: true, days: 2 }, t);
  assert.match(two, /class="ps-step on" data-xa-tab="plan"/);
  assert.doesNotMatch(two, /ps-subs/, "no sub-tabs in step 2");
  assert.match(PVP.tabsHtml("plan", { planned: 2, dayTrip: true }, t), /data-xa-tab="attr"[\s\S]*data-xa-tab="plan"/, "a day trip keeps its tabs");
});

test("Discover: choose places (or all of them) into My places", () => {
  const { PVX } = load();
  const data = { attractions: [{ id: "Q1", title: "Wawel", kind: "castle" }, { id: "Q2", title: "Rynek", kind: "square" }] };
  const html = PVX.attrListHtml({ data, inPlan: new Set(["Q1"]), t, pick: true });
  assert.match(html, /data-xp-addall[^>]*>[\s\S]*Wybierz wszystkie \(1\)/);
  assert.match(html, /Wybrane/); assert.match(html, /> Wybierz</);
  assert.doesNotMatch(PVX.attrListHtml({ data, t }), /data-xp-addall/);
  assert.match(read("assets/app.js"), /if\(g\('\[data-xp-addall\]'\)/);
});

test("a day is a journey: from where, then where to with the travel time; planned places are not offered again", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const first = PVP.nextStopHtml(p, D2, { from: { lat: 50.0557, lon: 19.9367 }, fromLabel: "Hotel Pod Wawelem", first: true, days, t });
  assert.match(first, /class="jr-from"[\s\S]*Skąd[\s\S]*Hotel Pod Wawelem[\s\S]*data-xp-settings/);
  assert.match(first, /Dokąd/);
  const offered = [...first.matchAll(/data-xp-assign-here="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(offered.sort(), ["k", "r"], "Wawel (day 1) and Muzeum (day 2) are already planned");
  assert.match(first, /fa-person-walking[^<]*<\/i> ≈ \d+ min · \d+ m/, "estimated walking time and distance");
  assert.match(PVP.nextStopHtml(p, D2, { from: p.places[1], fromLabel: "Rynek", first: false, mode: "car", days, t }), /fa-car-side/);
  assert.match(first, /data-jr-next=""[\s\S]*Ostatni dzień gotowy/, "the last day finishes the plan");
  assert.match(PVP.nextStopHtml(p, D1, { first: false, fromLabel: "Wawel", days, t }), /data-jr-next="2026-12-11"[\s\S]*Dzień 1 gotowy — dalej: Dzień 2/);
  p.places.forEach((x) => { x.day = D1; });
  assert.match(PVP.nextStopHtml(p, D2, { days, t }), /Wszystkie Twoje miejsca są już zaplanowane/);
  assert.equal(PVP.nextStopHtml(p, D2, { days, t, edit: false }), "");
});

test("each day offers Start exploring, Local transport and Generate plan with AI", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const head = PVP.journeyHeadHtml(p, D1, PVP.dayStats(p, D1, { mins: [5] }), { days, t, ai: true });
  assert.match(head, /data-run-start[\s\S]*Rozpocznij zwiedzanie/);
  assert.match(head, /data-xp-transit[\s\S]*Komunikacja lokalna/);
  assert.match(head, /data-agent-day="2026-12-10"[\s\S]*Wygeneruj plan z AI/);
  assert.match(head, /data-xp-settings/);
  assert.doesNotMatch(head, /data-xp-fill|data-xp-distribute|Nieprzypisane/);
  const empty = PVP.journeyHeadHtml(PVP.newPlan("X"), D1, PVP.dayStats(PVP.newPlan("X"), D1), { days, t });
  assert.doesNotMatch(empty, /data-run-start/, "nothing to explore on an empty day");
  assert.doesNotMatch(empty, /data-agent-day/, "no AI button without a model");
  p.days[D1] = { ready: true };
  assert.match(PVP.journeyHeadHtml(p, D1, PVP.dayStats(p, D1), { days, t }), /jr-ok/);
});

test("the AI agent plans only the chosen day and leaves places planned on other days alone", () => {
  const app = read("assets/app.js");
  assert.match(app, /agentForm\(f\)\.days=\[day\]; AGENT\.open=true/);
  assert.match(app, /busy=plan\.places\.filter\(p=>p\.day && !F\.days\.includes\(p\.day\)\)/);
  assert.match(app, /keep:plan\.places\.filter\(p=>!busy\.includes\(p\)\)/);
  assert.match(app, /if\(p && p\.day && !mine\.has\(p\.day\)\) return null;/);
  assert.match(app, /pl\.days\[day\]=\{\.\.\.\(pl\.days\[day\]\|\|\{\}\), ready:true\}/);
});
