"use strict";

// Plan podróży w dwóch krokach: 1. Miejsca do zwiedzania (Odkrywaj · Zapytaj Podavo AI · Moje miejsca),
// 2. Plan dni - podróż dnia: skąd → dokąd (czas dojścia od razu), dzień gotowy → następny dzień.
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

test("two steps: Miejsca do zwiedzania with Okolica and a Plan dni button (Zapytaj is the round button); then Plan dni with a clear way back", () => {
  const { PVP } = load();
  const one = PVP.tabsHtml("attr", { saved: 4, planned: 2, ask: true, days: 2, ready: 1 }, t);
  assert.match(one, /ps-prog ps-one[\s\S]*Miejsca do zwiedzania[\s\S]*ps-chosen" data-xp-chosen[^>]*>[\s\S]*4 miejsca wybrano/, "the chosen count opens the list to remove places");
  assert.match(one, /data-xa-tab="attr"[\s\S]*Okolica[\s\S]*ps-next" data-xa-tab="plan"[\s\S]*Plan dni <small>1\/2<\/small>/, "Okolica · Plan dni →");
  assert.doesNotMatch(one, /data-xp-ai-more|Zapytaj AI/, "no Zapytaj tab: the round button bottom-right does it");
  assert.doesNotMatch(one, /Moje miejsca|Odkrywaj|Najciekawsze|W całym kraju|data-xa-tab="ask"|data-xa-tab="mine"/);
  assert.doesNotMatch(PVP.tabsHtml("mine", { saved: 4 }, t), /Moje miejsca/, "no My places tab at all");
  const two = PVP.tabsHtml("plan", { saved: 4, ask: true, days: 2, ready: 1, unassigned: 3, ai: true }, t);
  assert.doesNotMatch(two, /ps-prog|ps-unas|bez przypisanego dnia|miejsca wybrano/, "Plan dni starts with the days: no progress line, no yellow box");
  assert.doesNotMatch(two, /ps-subs/, "no sub-tabs in step 2");
  assert.match(two, /^<button type="button" class="ps-back" data-xa-tab="attr">[\s\S]*Wróć do szukania miejsc/, "the way back is the first, full-width button");
  assert.match(PVP.tabsHtml("plan", { planned: 2, dayTrip: true }, t), /data-xa-tab="attr"[\s\S]*data-xa-tab="plan"/, "a day trip keeps its tabs");
});

test("Discover: choose places into My places (secondary Wybierz, pick bar, distance from the stay)", () => {
  const { PVX } = load();
  const data = { attractions: [{ id: "Q1", title: "Wawel", kind: "castle" }, { id: "Q2", title: "Rynek", kind: "square" }] };
  const html = PVX.attrListHtml({ data, inPlan: new Set(["Q1"]), t, pick: true });
  // Reorganization: no "Wybierz wszystkie"; "Wybierz" is a secondary button; distance from the stay when known.
  assert.doesNotMatch(html, /data-xp-addall|Wybierz wszystkie/);
  assert.match(html, /Wybrane/); assert.match(html, /class="xa-add pick" data-xp-add="Q2"[^>]*>[\s\S]*> Wybierz</);
  const near = PVX.attrListHtml({ data: { centre: { lat: 50.06, lon: 19.94 }, attractions: [{ id: "Q3", title: "Kazimierz", kind: "area", lat: 50.05, lon: 19.94 }] }, t, pick: true, from: { lat: 50.06, lon: 19.94 } });
  assert.match(near, /od noclegu/);
  assert.match(read("assets/app.js"), /<div class="xa-pickbar" role="status"><span>\$\{esc\(L2\(`Wybrano \$\{plan\.places\.length\}`/);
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
  assert.match(PVP.nextStopHtml(p, D1, { first: false, fromLabel: "Wawel", days, t }), /data-jr-next="2026-12-11"[\s\S]*Dzień 1 gotowy - dalej: Dzień 2/);
  p.places.forEach((x) => { x.day = D1; });
  assert.match(PVP.nextStopHtml(p, D2, { days, t }), /Wszystkie Twoje miejsca są już zaplanowane/);
  assert.equal(PVP.nextStopHtml(p, D2, { days, t, edit: false }), "");
});

test("each day offers Start exploring and Generate a plan (transport moved to Więcej)", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const head = PVP.journeyHeadHtml(p, D1, PVP.dayStats(p, D1, { mins: [5] }), { days, t, ai: true });
  assert.match(head, /data-run-start[\s\S]*Rozpocznij zwiedzanie/);
  assert.doesNotMatch(head, /data-xp-transit|Komunikacja lokalna/, "Transport i okolica lives in Więcej now");
  assert.match(head, /data-agent-day="2026-12-10"[\s\S]*Wygeneruj plan</);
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
  assert.match(app, /agentForm\(f\)\.days=\[day\]; if\(src\) agentForm\(f\)\.source=src; AGENT\.open=true/);
  assert.match(app, /busy=plan\.places\.filter\(p=>p\.day && !F\.days\.includes\(p\.day\)\)/);
  assert.match(app, /keep:plan\.places\.filter\(p=>!busy\.includes\(p\)\)/);
  assert.match(app, /if\(p && p\.day && !mine\.has\(p\.day\)\) return null;/);
  assert.match(app, /pl\.days\[day\]=\{\.\.\.\(pl\.days\[day\]\|\|\{\}\), ready:true\}/);
});

// Faza 3 (docs/TRIP_WORKSPACE.md): podsumowanie dnia z jedną główną akcją, pasek ikon, okno „Dodaj miejsce”, szczegóły miejsca.
test("day summary: three metrics, one primary action that follows the day's state, icon toolbar", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const st = PVP.dayStats(p, D1, {});
  const html = PVP.dayPanelHtml(p, D1, st, { days, t, ai: true, next: D2 });
  assert.match(html, /<h4>Dzień 1/);
  assert.match(html, /ds-sub">09:00–\d\d:\d\d · 1 miejsce/);
  assert.equal((html.match(/class="ds-m[ "]/g) || []).length, 3, "Zwiedzanie, W drodze, Czas wolny");
  assert.match(html, /ds-m ds-free" type="button" data-xp-fill="\d+"/, "free time is a button that plans it");
  assert.equal((html.match(/class="ds-primary"/g) || []).length, 1, "exactly one primary action");
  assert.match(html, /ds-primary" data-jr-next="2026-12-11"[\s\S]*Dokończ plan dnia/);
  for (const a of ["data-xp-mapfull", "data-ed-open", "data-xp-settings", "data-xp-day-clear"]) assert.match(html, new RegExp(`ds-tool[^"]*" ${a}`));
  assert.doesNotMatch(html, /data-xp-transit|Asystent AI|>Komunikacja</, "no Komunikacja in day planning");
  assert.doesNotMatch(html, /data-agent-day|Planuj z AI/, "Planuj is the round button bottom-right, not a toolbar icon");
  assert.match(html, /ds-clear" data-xp-day-clear="1"[\s\S]*?Wyczyść dzień/, "each day can be cleared");
  p.days = { [D1]: { ready: true } };
  assert.match(PVP.dayPanelHtml(p, D1, PVP.dayStats(p, D1, {}), { days, t }), /ds-primary" data-run-start[\s\S]*Rozpocznij zwiedzanie/);
  assert.match(PVP.dayPanelHtml(p, "2026-12-12", PVP.dayStats(p, "2026-12-12", {}), { days, t }), /ds-primary" data-jr-add/, "an empty day starts with adding a place");
  assert.doesNotMatch(PVP.dayPanelHtml(p, D1, st, { days, t, edit: false }), /ds-primary|ds-tools/, "read-only trips get no actions");
});

test("add-place sheet: chosen places only (Planuj is the round button), places without a day sorted by distance, far ones flagged", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const html = PVP.addPlaceSheetHtml(p, D1, { from: { lat: 50.054, lon: 19.9354 }, fromLabel: "Wawel", t, ai: true });
  assert.match(html, /Odległość od: Wawel/);
  assert.doesNotMatch(html, /data-ap-tab|Planuj z AI|data-agent-src/, "no second tab with a folded plan form");
  assert.match(html, /data-xp-chosen>Usuń miejsca/, "a way to remove chosen places");
  assert.doesNotMatch(html, /data-ap-tab="near"|W pobliżu|Polecane AI/);
  assert.match(html, /To wszystkie wybrane miejsca\. Więcej znajdziesz w Miejscach do zwiedzania\.[\s\S]*data-ap-step1>Miejsca do zwiedzania/, "a way to find more places");
  assert.ok(html.indexOf("Kazimierz") < html.indexOf("Rynek Główny"), "nearest first");
  assert.ok(html.indexOf("Na innych dniach") < html.indexOf("Muzeum"), "places from other days come after, in their own group");
  assert.match(html, /<input type="checkbox" name="pid" value="k">/, "a checkbox per place, no jump to Discover");
  assert.match(html, /data-ap-addsel disabled>Dodaj miejsce|data-ap-addsel disabled>Dodaj do dnia/);
  const withDays = PVP.addPlaceSheetHtml(p, D1, { t, days });
  assert.match(withDays, /Dodaj miejsca do Dnia 1/); assert.match(withDays, /data-ap-addsel disabled>Dodaj do Dnia 1</);
  assert.match(withDays, /data-mp-close>Anuluj/); assert.match(withDays, /mp-sheet ap-sheet mp-full/, "full screen on phones");
  assert.match(withDays, /Muzeum[\s\S]*teraz: Dzień 2/);
  const far = PVP.addPlaceSheetHtml(p, D1, { from: { lat: 50.2, lon: 19.6 }, t });
  assert.match(far, /ap-far[\s\S]*Daleko/);
  p.places.forEach((x) => { x.day = D1; });
  assert.match(PVP.addPlaceSheetHtml(p, D1, { t }), /data-ap-step1/, "nothing left: go back to step 1");
  const app = read("assets/app.js");
  assert.match(app, /g\('\[data-ap-addsel\]'\)[\s\S]{0,600}PVP\.assignMany/);
  assert.match(read("assets/app.tripdash.css"), /\.mp-sheet\.mp-full,\.ag-modal\{padding:0 !important/, "add-places and AI guide sheets are full screen on phones");
  assert.doesNotMatch(PVP.addPlaceSheetHtml(p, D1, { t, tab: "ai" }), /data-ap-tab|data-agent-day/, "without AI: only the chosen places");
});

test("place details from the timeline: facts we know, actions by mode", () => {
  const { PVP } = load();
  const w = plan(PVP).places[0];
  const planning = PVP.planPlaceSheetHtml(w, { entry: { arrive: "09:05", leave: "10:20" }, move: { mode: "walk", min: 6, km: 0.4 }, days, t });
  assert.match(planning, /Dzień 1 · czw., 10 grudnia/);
  assert.match(planning, /Przyjście<\/dt><dd>09:05 · do 10:20/);
  assert.match(planning, /Pieszo · 6 min · [\s\S]*szacunek/);
  assert.match(planning, /Zmień kolejność/); assert.doesNotMatch(planning, /data-run-visited|data-xp-photo=/);
  const run = PVP.planPlaceSheetHtml(w, { days, t, run: true, photos: true, nav: "https://www.google.com/maps/dir/?api=1" });
  assert.match(run, /mp-go[\s\S]*Prowadź do miejsca/); assert.match(run, /data-run-visited="w"/); assert.match(run, /data-xp-photo="w"/);
  assert.doesNotMatch(run, /Zmień kolejność/);
  assert.match(read("assets/app.js"), /g\('\[data-tl-open\]'\)/);
});

// Faza 4: tryb zwiedzania - statusy, jedna główna akcja, opóźnienie z propozycją do potwierdzenia, kontekstowa nawigacja.
test("active sightseeing: statuses, one main action that follows the stop, delay and a confirmable proposal", () => {
  const { PVP } = load();
  const p = plan(PVP);
  p.places.push({ id: "s", name: "Sukiennice", kind: "museum", min: 60, lat: 50.0616, lon: 19.9373, day: D1, order: 1 },
    { id: "b", name: "Barbakan", kind: "castle", min: 45, lat: 50.0655, lon: 19.9418, day: D1, order: 2, fixed: { day: D1, time: "15:00" } });
  p.days = { [D1]: { start: "09:00", budget: 120, run: { started: 1 } } };
  const entries = PVP.buildTimeline(p, D1, { now: 13 * 60, legs: [{ km: 0.5, min: 6 }, { km: 1, min: 12 }, { km: 0.6, min: 8 }] });
  assert.match(PVP.activeHtml(p, D1, PVP.buildTimeline(p, D1, {}), { t }), /ds-primary" data-run-here="w"/, "no route link: I am here");
  const gdir = () => "https://www.google.com/maps/dir/?api=1";
  const html = PVP.activeHtml(p, D1, entries, { t, title: "Dzień 1", gdir, live: true, assistant: 'data-agent-day="x"' });
  assert.match(html, /Tryb zwiedzania[\s\S]*Dzień 1/);
  assert.match(html, /data-run-pause/, "leaving keeps the progress");
  assert.match(html, /0 z 3 miejsc odwiedzone/);
  assert.match(html, /act-st act-way[\s\S]*W drodze[\s\S]*Wawel/);
  assert.equal((html.match(/class="ds-primary"/g) || []).length, 1);
  assert.match(html, /ds-primary" href="https:\/\/www.google.com[\s\S]*Prowadź do miejsca/);
  assert.match(html, /względem planu[\s\S]*data-run-replan/, "behind plan offers changes");
  for (const n of ['data-run-view="plan"', "data-xp-mapfull", "data-xp-transit", 'data-run-full']) assert.match(html, new RegExp(`act-nav[\\s\\S]*${n}`));
  p.places[0].arrivedAt = 1;
  const here = PVP.activeHtml(p, D1, entries, { t, gdir });
  assert.match(here, /act-here[\s\S]*Na miejscu/); assert.match(here, /ds-primary" data-run-visited="w"/);
  assert.doesNotMatch(here, /act-sched/, "no delay chip outside today");
  assert.equal(PVP.runStatus({ visited: true }, null), "done"); assert.equal(PVP.runStatus({ skipped: true }, null), "skipped");
  const ids = PVP.trimPlan(p, D1, 50);
  assert.equal(JSON.stringify(ids), JSON.stringify(["s"]), "skips from the end, never the current or a booked place");
  p.places.forEach((x) => { x.visited = true; });
  assert.match(PVP.activeHtml(p, D1, entries, { t }), /Dzień zwiedzania zakończony[\s\S]*data-run-stop/);
  const app = read("assets/app.js");
  for (const a of ["data-run-pause", "data-run-here", "data-run-replan", "data-run-view"]) assert.match(app, new RegExp(`g\\('\\[${a}\\]'\\)`));
  assert.match(app, /delete r\.paused/);
  assert.match(read("assets/app.places.js"), /Zastosuj zmiany/);
});

test("start of the day: a one-line notice instead of a form over the plan; choosing it happens in a full-screen window with Cancel", () => {
  const { PVX } = load();
  const days = [{ value: D1, label: "czw." }, { value: D2, label: "pt." }];
  const base = { days, day: D1, compact: true, t };
  const miss = PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", hotelKnown: false } });
  assert.match(miss, /<\/section><div class="xa-startneed"[\s\S]*Brakuje adresu: Solea[\s\S]*data-xp-start-open/, "notice sits outside the sticky day chips");
  assert.doesNotMatch(miss, /xa-startform|data-xp-daystart/, "no form floating over the plan");
  const open = PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", hotelKnown: false, modal: true } });
  assert.match(open, /xp-modal mp-sheet mp-full xa-startmodal/);
  assert.match(open, /data-xp-start-close aria-label="Anuluj"/); assert.match(open, /data-xp-daystart-form="home"/);
  assert.match(open, /btn-ghost" data-xp-start-close>Anuluj/);
  assert.doesNotMatch(open, /xa-startneed/);
  assert.match(PVX.dayHtml({ ...base, start: { kind: "centre", modal: true } }), /ds-primary" data-xp-start-close>Gotowe/);
  assert.doesNotMatch(PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", hotelKnown: true } }), /xa-startneed|xa-startmodal/);
  const app = read("assets/app.js");
  assert.match(app, /g\('\[data-xp-start-close\]'\)\)\{ XP\.startModal=false; XP\.startEdit=false;/);
  assert.match(app, /XP\.startEdit=false; XP\.startModal=false; XP\.startErr=''; XP\.focus='';/, "a saved start closes the window");
  assert.match(app, /if\(!at\)\{ XP\.startErr=L2\(/, "a failed search shows its error inside the window, not under it");
  assert.doesNotMatch(app.slice(app.indexOf("async function xpDayStart"), app.indexOf("async function xpFromCustom")), /toast\(L2\(`Nie znaleźliśmy/);
});

test("Okolica: the most popular places are marked Obowiązkowe (5) and Polecane (next 10); Zapytaj adds more places to the same list", () => {
  const { PVX } = load();
  const attractions = Array.from({ length: 18 }, (_, i) => ({ id: `Q${i}`, title: `Miejsce ${i}`, kind: "square" }));
  const html = PVX.attrListHtml({ data: { attractions }, t, pick: true, badges: true, limit: 20 });
  assert.equal((html.match(/xa-badge must/g) || []).length, 5);
  assert.equal((html.match(/xa-badge rec/g) || []).length, 10);
  assert.match(html, /Obowiązkowe<\/span><b>Miejsce 0<\/b>/); assert.match(html, /Polecane<\/span><b>Miejsce 5<\/b>/);
  assert.match(html, /<span class="xa-tx"><b>Miejsce 15<\/b>/, "the rest has no badge");
  assert.doesNotMatch(PVX.attrListHtml({ data: { attractions }, t }), /xa-badge/, "other lists are unchanged");
  const ai = PVX.aiMoreHtml({ state: { list: [{ name: "Konoba X", why: "lokalna kuchnia" }, { name: "Punkt widokowy" }] }, chosen: new Set(["punkt widokowy"]), ask: true, t });
  assert.match(ai, /Propozycja<\/span><b>Konoba X<\/b><small>lokalna kuchnia/);
  assert.match(ai, /data-xp-ai-pick="0"/); assert.doesNotMatch(ai, /data-xp-ai-pick="1"/, "already chosen");
  assert.match(ai, /data-xp-ai-unpick="1"[^>]*>[\s\S]*Wybrane/, "a chosen suggestion can be removed again");
  assert.doesNotMatch(ai, /data-xp-ai-more/, "asking again is the round button");
  assert.match(PVX.aiMoreHtml({ state: { list: [], busy: true }, ask: true, t }), /role="status"[\s\S]*Szukam kolejnych miejsc/);
  assert.equal(PVX.aiMoreHtml({ ask: true, t }), "", "nothing until asked");
  const app = read("assets/app.js");
  assert.match(app, /\$\{PVX\.attrListHtml\(\{[^}]*badges:true, from:hotelPoint\(f\.trip\)\}\)\}\$\{PVX\.aiMoreHtml\(/);
  assert.doesNotMatch(app.slice(app.indexOf(":doc?`${PVX.attrListHtml"), app.indexOf(":doc?`${PVX.attrListHtml")+400), /discPanel|Więcej w okolicy/, "no Więcej w okolicy section");
  assert.match(app, /if\(doc && \(XP\.tab==='mine'\|\|XP\.tab==='ask'\)\) XP\.tab='attr';/);
  assert.match(app, /p\?\.name && !p\.id && !known\.has/, "only places that are not already on the list");
});

test("a saved hotel address counts as present: wider map search, no 'Brakuje adresu', busy and error states in the window", () => {
  const { PVX } = load();
  const src = read("assets/app.js");
  const body = src.slice(src.indexOf("function hotelQueries"), src.indexOf("function hotelPoint"));
  const hotelQueries = vm.runInNewContext(`(${body.slice(body.indexOf("function")).trim()})`);
  const q = hotelQueries({ name: "Solea Family Hotel", address: "ul. Yantra 12, 8238 Ravda, Bulgaria" }, "Burgas");
  for (const x of ["Yantra 12, Ravda, Bulgaria", "Solea Family Hotel, Ravda", "Ravda, Bulgaria"]) assert.ok(q.includes(x), x);
  assert.equal(q[q.length - 1], "Ravda");
  assert.match(src, /if\(!p\)\{ setTimeout\(\(\)=>\{ if\(HOTEL_GEO\.get\(key\)===null\) HOTEL_GEO\.delete\(key\); \}, 60000\)/, "a failed search is retried later");
  const base = { days: [{ value: "2027-05-19", label: "19" }, { value: "2027-05-20", label: "20" }], day: "2027-05-19", counts: {}, done: [], budget: 300, edit: true, compact: true, t };
  const finding = PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", address: "ul. Yantra 12, Ravda", hotelKnown: false, locating: true } });
  assert.match(finding, /Szukamy hotelu na mapie: ul\. Yantra 12, Ravda/); assert.doesNotMatch(finding, /Brakuje adresu|data-xp-start-open/);
  const lost = PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", address: "ul. Yantra 12, Ravda", hotelKnown: false } });
  assert.doesNotMatch(lost, /Brakuje adresu/); assert.match(lost, /Popraw adres/);
  assert.match(PVX.dayHtml({ ...base, start: { kind: "home", hotel: "Solea", hotelKnown: false } }), /Brakuje adresu: Solea/, "no address at all still asks");
  const form = PVX.startHtml({ kind: "home", hotel: "Solea", address: "x", hotelKnown: false, busy: true, err: "Nie znaleźliśmy" }, t);
  assert.match(form, /disabled aria-busy="true"/); assert.match(form, /class="xa-starterr" role="alert"/);
  const css = read("assets/app.tripdash.css");
  assert.match(css, /\.xa-startmodal \.xa-field select,\.xa-startmodal \.xa-startform \.cp-field input\{[^}]*border:2px solid/);
  assert.match(css, /\.toast-note\{z-index:3300\}/);
});

test("local transport in the trip plan: the map starts hidden and 'no connections' is one small line", () => {
  const src = read("assets/app.js");
  assert.match(src, /setCityMap\(slot\.closest\('#cityTxPage'\) \? \(CITY\.txMapOpen \?\? !phoneWidth\(\)\) : false\);/);
  assert.match(src, /<p class="cp-none">[^`]*Brak połączeń komunikacją w otwartych rozkładach/);
  assert.doesNotMatch(src, /stateIll\(assetPaths\.noResults\)\}\$\{L2\('Brak połączeń komunikacją/);
});

test("own place with its own plan: one stop in the day, stops planned in a full-screen sheet", () => {
  const { PVP } = load();
  const p = plan(PVP);
  p.places.push({ id: "lancut01", name: "Łańcut", custom: true, lat: 50.0687, lon: 22.2316, min: 240, day: D1, order: 5, sub: { stops: [] } });
  const tl = PVP.buildTimeline(p, D1, { legs: [], startLabel: "Hotel" });
  const v = tl.find((e) => e.id === "lancut01");
  assert.equal(v.sub, 0);
  assert.match(PVP.timelineHtml(tl, { t }), /class="tl-sub" data-sub-open="lancut01"[^>]*>[\s\S]*?Zaplanuj to miejsce/);
  const empty = PVP.subPlanSheetHtml(p.places.at(-1), { t, dayLabel: "Dzień 1" });
  assert.match(empty, /mp-full sp-sheet/); assert.match(empty, /Plan: Łańcut/); assert.match(empty, /Ten plan jest jeszcze pusty/);
  assert.match(empty, /data-sub-own/); assert.match(empty, /data-sub-off="lancut01"/);
  const stops = [{ id: "s1", name: "Zamek", lat: 50.0687, lon: 22.2316, min: 120 }, { id: "s2", name: "Muzeum Powozów", lat: 50.0675, lon: 22.2297, min: 60 }];
  assert.ok(PVP.subTotal(stops) >= 180 && PVP.subTotal(stops) < 190, "visits plus the walk between them");
  p.places.at(-1).sub = { stops };
  const sheet = PVP.subPlanSheetHtml(p.places.at(-1), { t, data: { attractions: [{ id: "L1", title: "Synagoga", kind: "church" }] } });
  assert.match(sheet, /sp-n[^>]*>1<[\s\S]*Zamek[\s\S]*sp-n[^>]*>2<[\s\S]*Muzeum Powozów/);
  assert.match(sheet, /data-sub-add="L1"/); assert.match(sheet, /Razem ≈ 3 godz/);
  assert.match(PVP.timelineHtml(PVP.buildTimeline(p, D1, { legs: [], startLabel: "Hotel" }), { t }), /Osobny plan · 2 punkty/);
  const app = read("assets/app.js");
  assert.match(app, /Czy to miejsce potrzebuje osobnego planu\?/);
  assert.match(app, /\.\.\.\(sub\?\{sub:\{stops:\[\]\}\}:\{\}\)/);
  assert.match(app, /EXP\.mp\.sheet=subP\?\{kind:'sub', id:subP\.id\}:null/, "adding it to a day opens its plan");
});

test("phone: the full-screen route map is not inside a hidden column, and every day action is on screen", () => {
  assert.match(read("assets/app.explore.css"), /\.xp-split>\.xp-mapcol:has\(\.xa-mapwrap\.full\)\{display:block\}/);
  assert.match(read("assets/app.tripdash.css"), /@media \(max-width:1023\.98px\)\{\s*\.ds-tools\{display:grid; grid-template-columns:repeat\(3, minmax\(0,1fr\)\); overflow:visible\}/);
});

test("clearing a day also clears its Gotowy / done status (Cofnij brings it back)", () => {
  const { PVP } = load();
  const app = read("assets/app.js");
  assert.match(app, /PVP\.assignMany\(pl, ids, ''\); if\(pl\.days\?\.\[day\]\)\{ delete pl\.days\[day\]\.run; delete pl\.days\[day\]\.ready; \}/);
  assert.match(app, /\.\.\.\(ready\?\{ready:true\}:\{\}\)/, "undo restores the status");
  const p = plan(PVP);
  p.days = { "2026-12-12": { ready: true } };
  assert.doesNotMatch(PVP.dayPanelHtml(p, "2026-12-12", PVP.dayStats(p, "2026-12-12", {}), { days, t }), /gotowy/, "an empty day is never shown as ready");
  const { settingsOf } = require("../src/explore-plans");
  assert.equal(settingsOf({ ready: true }).ready, true, "the server keeps the status");
  assert.equal(settingsOf({ ready: "yes" }).ready, undefined);
});

test("an AI day never runs past the day's hours: the last places come off, bookings stay, free time is reported", () => {
  const { PVP } = load();
  const p = PVP.newPlan("Kraków");
  p.days[D1] = { start: "09:00", end: "14:00", meal: false };
  const at = (id, lat, min, extra = {}) => ({ id, name: id, lat, lon: 19.937, min, day: D1, ...extra });
  p.places.push({ ...at("a", 50.061, 90), order: 0 }, { ...at("b", 50.062, 90), order: 1 }, { ...at("d", 50.064, 90), order: 2 }, { ...at("c", 50.063, 90, { fixed: { day: D1, time: "12:00" } }), order: 3 });
  const r = PVP.fitDay(p, D1, { start: { lat: 50.06, lon: 19.937 } });
  assert.equal(r.dropped.map((x) => x.id).join(), "d", "the last place that is not a booking comes off; the booking (c) stays");
  assert.ok(r.fits && r.spare >= 0);
  assert.equal(p.places.find((x) => x.id === "d").day, "", "a dropped place stays chosen, without a day");
  const app = read("assets/app.js");
  assert.match(app, /agentApply\(pl,P\); fit=P\.days\.map\(d=>\(\{day:d\.day, \.\.\.PVP\.fitDay\(pl, d\.day, \{start\}\)\}\)\)/);
  assert.match(app, /if\(g\('\[data-xp-fill\]'\) && !c\.dayTrip\)\{ EXP\.mp\.sheet=\{kind:'add', tab:'mine'\}/, "free time offers only chosen places");
  assert.match(app, /class="ag-status" role="status"/, "the planning status is at the top of the window");
  assert.match(app, /data-aim-form[\s\S]*Co lubisz\?[\s\S]*Jak się poruszasz\?[\s\S]*Tempo[\s\S]*Budżet/, "Zapytaj has the same filters");
  assert.match(app, /xp-modal ag-modal xa-aimodal" role="dialog" aria-modal="true"/, "Zapytaj opens a full-screen window");
  assert.match(app, /class="xa-fab" data-agent-day/, "round button Planuj in Plan dni");
  assert.match(app, /class="xa-fab xa-fab-ask" data-xp-chat-open/, "round button Zapytaj (Pod.AI chat) in the whole Plan tab");
});

test("chosen places: remove one (×) or all of them, with a second tap to confirm all", () => {
  const { PVP } = load();
  const p = plan(PVP);
  const html = PVP.chosenSheetHtml(p, { days, t });
  assert.match(html, /mp-full ch-sheet/, "full screen on a phone");
  assert.equal((html.match(/data-ch-del="/g) || []).length, p.places.length, "one × per chosen place");
  assert.match(html, new RegExp(`data-ch-all>[\\s\\S]*Usuń wszystkie \\(${p.places.length}\\)`));
  assert.match(PVP.chosenSheetHtml(p, { days, t, armed: true }), /ch-all armed" data-ch-all>[\s\S]*Na pewno\?/);
  assert.match(PVP.chosenSheetHtml(PVP.newPlan("X"), { days, t }), /Nie masz już wybranych miejsc/);
  const app = read("assets/app.js");
  assert.match(app, /if\(S\.kind==='chosen'\) return PVP\.chosenSheetHtml/);
  assert.match(app, /mpChange\(f, c, pl=>\{ pl\.places=\[\]; \}/, "remove all can be undone");
});

test("trip stage window: no 'Dalej: … Zobacz' inside, the arrows under the window already go to the next stage", () => {
  const app = read("assets/app.js");
  const panel = app.slice(app.indexOf("function tripStepPanel("), app.indexOf("/* ---------- Udostępnione podróże"));
  assert.doesNotMatch(panel, /tp-next|Dalej/);
  assert.match(app, /const next=\(\)=>'';/);
  assert.match(app, /class="tp-sheet-nav"/);
});
