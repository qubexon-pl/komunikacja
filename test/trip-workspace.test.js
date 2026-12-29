"use strict";

// Trip workspace (docs/TRIP_WORKSPACE.md): four trip tabs, compact header, one readiness calculation shared with
// "Co dalej?", compact tasks and one primary action per stage, one flights card, tool cards, grouped "Więcej",
// and the shared timeline. Everything is built from the trip's own facts - nothing is hardcoded.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent, Intl }; for (const f of ["assets/app.dashboard.js", "assets/app.trips.js", "assets/app.tripdash.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const en = (pl, e) => e;
const j = (x) => JSON.parse(JSON.stringify(x));

test("readiness: airport transfer and the leg to the stay are one item, so it never contradicts 'Co dalej?'", () => {
  const { PVT, PVD } = load();
  const base = { plane: true, transport: "planned", xferNeeded: true, xfer: true, access: true, nights: 3, hotel: true, hotelKnown: true, roundTrip: true, ret: true, docs: { done: 1, total: 1 } };
  const ok = PVT.readiness(base, t);
  assert.equal(ok.items.find((i) => i.id === "xfer").status, "planned");
  assert.equal(ok.done, true);
  // The bus ends in the centre, the stay is 3 km away: the transfer alone used to say "planned".
  const gap = PVT.readiness({ ...base, stayLegMissing: true }, t);
  const x = gap.items.find((i) => i.id === "xfer");
  assert.equal(x.status, "missing");
  assert.equal(x.label, "Dojazd do noclegu");
  assert.match(x.attrs, /data-tp-step="stay"/);
  assert.equal(gap.done, false);
  // "Co dalej?" says the same thing from the same fact.
  const tasks = PVD.nextActions({ state: "PRE_DEPARTURE", hotel: true, stayNights: 3, xferNeeded: true, xfer: true, stayMissing: true, explore: { collected: 3 } }, t);
  assert.ok(tasks.some((a) => a.id === "stay"));
});

test("readiness: optional items never block and use the shared status words", () => {
  const { PVT } = load();
  const r = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: true, access: false, nights: 2, hotel: true, hotelKnown: true, roundTrip: true, ret: true, docs: { done: 2, total: 2 } }, t);
  assert.equal(r.items.find((i) => i.id === "access").status, "optional");
  assert.equal(r.done, true, "a missing optional ride to the airport does not hold the trip back");
  assert.deepEqual(j(Object.keys(PVT.STATUS_TX)), ["missing", "estimated", "planned", "confirmed", "optional", "na"]);
  assert.equal(PVT.STATUS_TX.missing[0], "Wymaga uzupełnienia");
  assert.equal(PVT.STATUS_TX.confirmed[0], "Potwierdzone");
});

test("dates, nights and people read like the example header, in Polish and English", () => {
  const { PVW } = load();
  assert.equal(PVW.dateRange("2027-06-12", "2027-06-15", "pl"), "12–15 czerwca 2027");
  assert.equal(PVW.dateRange("2027-06-28", "2027-07-03", "pl"), "28 czerwca – 3 lipca 2027");
  assert.equal(PVW.dateRange("2026-12-30", "2027-01-02", "pl"), "30 grudnia 2026 – 2 stycznia 2027");
  assert.equal(PVW.dateRange("2027-06-12", "2027-06-15", "en"), "12–15 June 2027");
  assert.equal(PVW.nightsText(3, t), "3 noce");
  assert.equal(PVW.peopleText(5, t), "5 osób");
  assert.equal(PVW.peopleText(2, en), "2 people");
});

test("header (reference layout): back arrow beside the name, one line of dates, nights and people, countdown pill, ⋮ (sharing inside it)", () => {
  const { PVW } = load();
  const h = PVW.headerHtml({ title: "Dubrownik 2027", dest: "Dubrownik", country: "Chorwacja", dates: "12–15 czerwca 2027", nights: 3, people: 5, stateLabel: "Przed wyjazdem", countdown: "Za 189 dni", pill: "za 189 dni", art: "data:x",
    back: { href: "/my-trips", attrs: 'data-go-mytrips=""', label: "Wróć do Moich podróży" }, share: { attrs: "data-tp-share", label: "Udostępnij podróż" }, menu: [{ icon: "pen", label: "Zmień nazwę podróży", attrs: "data-dash-rename" }], menuOpen: true }, t);
  assert.match(h, /<a class="tw-icon tw-back" href="\/my-trips"[^>]*aria-label="Wróć do Moich podróży"/);
  assert.match(h, /<h1 class="tw-title">Dubrownik 2027<\/h1>/);
  assert.match(h, /<p class="tw-meta">12–15 czerwca 2027 · 3 noce · 5 osób<\/p>/);
  assert.match(h, /<p class="tw-where">Dubrownik, Chorwacja<\/p>/);
  assert.match(h, /<span class="tw-status">za 189 dni<\/span>/);
  assert.doesNotMatch(h, /aria-label="Udostępnij podróż"/, "sharing is in the ⋮ menu, no separate button");
  assert.match(h, /data-tw-menu aria-haspopup="menu" aria-expanded="true"/);
  assert.match(h, /role="menu"/);
});

test("tabs (reorganization): Przegląd, Plan, Budżet, Dokumenty i pakowanie, Wspomnienia from the first day; old tabs land in the new places", () => {
  const { PVW } = load();
  const html = PVW.tabsHtml("plan", t);
  assert.equal((html.match(/role="tab"/g) || []).length, 4, "no Wspomnienia before the trip");
  for (const l of ["Przegląd", "Plan", "Budżet", "Dokumenty i pakowanie"]) assert.match(html, new RegExp(l));
  assert.doesNotMatch(html, /Więcej|Zwiedzanie|>Podróż</);
  assert.match(html, /aria-selected="true" tabindex="0" class="on" data-dash-tab="plan"/);
  assert.equal((PVW.tabsHtml("overview", t, { memories: true }).match(/role="tab"/g) || []).length, 5);
  assert.equal(PVW.tabOf("bogus"), "overview");
  assert.equal(PVW.tabOf("journey"), "plan"); assert.equal(PVW.subOf("journey"), "days");
  assert.equal(PVW.tabOf("sights"), "plan"); assert.equal(PVW.subOf("sights"), "places");
  assert.equal(PVW.tabOf("more"), "overview");
  assert.match(PVW.tabsHtml("overview", en, { memories: true }), /Overview.*Plan.*Budget.*Documents and packing.*Memories/s);
});

test("one primary action follows the stage and real progress", () => {
  const { PVW } = load();
  const task = [{ id: "stay", attrs: 'data-tp-step="stay"' }];
  assert.equal(PVW.primaryAction({ state: "PRE_DEPARTURE", tasks: task }, t).label, "Dokończ przygotowania");
  assert.equal(PVW.primaryAction({ state: "PRE_DEPARTURE", tasks: task }, t).attrs, 'data-tp-step="stay"');
  assert.equal(PVW.primaryAction({ state: "PRE_DEPARTURE", tasks: [] }, t).label, "Zobacz plan podróży");
  assert.equal(PVW.primaryAction({ state: "IN_PROGRESS", explore: { today: 4 } }, t).label, "Rozpocznij zwiedzanie");
  assert.equal(PVW.primaryAction({ state: "IN_PROGRESS", explore: { today: 4, todayDone: true } }, t).label, "Kontynuuj zwiedzanie");
  assert.equal(PVW.primaryAction({ state: "IN_PROGRESS", explore: { today: 0 } }, t).label, "Kontynuuj podróż");
  assert.equal(PVW.primaryAction({ state: "COMPLETED" }, t).label, "Stwórz fotoksiążkę");
  assert.equal((PVW.primaryHtml(PVW.primaryAction({ state: "PLANNING" }, t)).match(/<button/g) || []).length, 1);
});

test("readiness card is compact until expanded; tasks are rows; all done shows one confirmation", () => {
  const { PVW, PVT } = load();
  const R = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: false, nights: 3, hotel: true, hotelKnown: true, roundTrip: true, ret: true, docs: { done: 1, total: 1 } }, t);
  const closed = PVW.readinessHtml(R, { labels: { missing: ["Wymaga uzupełnienia", "x"], planned: ["Zaplanowane", "x"], confirmed: ["Potwierdzone", "x"], optional: ["Opcjonalne", "x"] } }, t);
  assert.match(closed, /4 z 5 elementów przygotowanych/);
  assert.match(closed, /aria-valuenow="80"/);
  assert.match(closed, /Sprawdź szczegóły/);
  assert.doesNotMatch(closed, /tw-ready-list/);
  const open = PVW.readinessHtml(R, { open: true, labels: { missing: ["Wymaga uzupełnienia", "x"], planned: ["Zaplanowane", "x"], confirmed: ["Potwierdzone", "x"], optional: ["Opcjonalne", "x"] } }, t);
  assert.match(open, /Wymaga uzupełnienia/);
  const tasks = PVW.tasksHtml([{ id: "stay", icon: "route", title: "Zaplanuj dojazd do noclegu", sub: "Brakuje odcinka trasy.", attrs: 'data-tp-step="stay"' }, { id: "assign", icon: "calendar-days", title: "Przypisz 3 miejsca do dni", sub: "", attrs: 'data-dash-explore="mine"' }], {}, t);
  assert.match(tasks, /Do przygotowania <small>· 2 zadania/);
  assert.equal((tasks.match(/class="tw-row"/g) || []).length, 2);
  assert.match(tasks, /tw-prio/, "a missing leg is marked important");
  assert.match(PVW.tasksHtml([], { done: true }, t), /Twoja podróż jest gotowa!/);
  assert.equal(PVW.tasksHtml([], { done: false }, t), "");
});

test("flights in one card with times strongest; journeys without flights and without data are supported", () => {
  const { PVW } = load();
  const html = PVW.journeySummaryHtml({ mode: "plane", carrier: "Ryanair", out: { date: "sob., 12 cze", dep: "13:30", arr: "15:05", fromCode: "KRK", toCode: "DBV", from: "Kraków", to: "Dubrownik", step: "out", status: "scheduled" }, ret: { date: "wt., 15 cze", dep: "20:40", arr: "22:25", fromCode: "DBV", toCode: "KRK", step: "ret", status: "scheduled" } }, t);
  assert.match(html, /Loty · Ryanair/);
  assert.match(html, /Lot tam - sob\., 12 cze/);
  assert.match(html, /Lot powrotny - wt\., 15 cze/);
  assert.match(html, /<b class="tw-time">13:30<\/b>/);
  assert.match(html, /Według rozkładu/);
  assert.doesNotMatch(html, /na żywo|live/i, "no real-time claim without real-time data");
  assert.match(PVW.journeySummaryHtml({ mode: "train", out: { dep: "07:10", arr: "11:40", from: "Rzeszów", to: "Kraków", status: "scheduled" } }, t), /Przejazd/);
  assert.match(PVW.journeySummaryHtml(null, t), /Edytuj w planerze/);
});

test("sightseeing summary: white card, three metrics, first vs next place, one action into the workspace", () => {
  const { PVW } = load();
  const before = PVW.sightsSummaryHtml({ collected: 17, plannedDays: 4, unassigned: 3, next: "Gusar" }, t);
  assert.match(before, /17<\/b><small>zebranych miejsc/);
  assert.match(before, /4<\/b><small>dni z planem/);
  assert.match(before, /3<\/b><small>miejsca bez dnia/);
  assert.match(before, /Pierwsze miejsce: Gusar/);
  assert.match(before, /data-dash-tab="sights"/);
  assert.match(PVW.sightsSummaryHtml({ collected: 2, next: "Gusar", active: true }, t), /Następne miejsce: Gusar/);
});

test("tool cards and Więcej groups: one component, deletion only in trip settings", () => {
  const { PVW } = load();
  const tools = PVW.toolsHtml([{ tone: "stay", icon: "bed", title: "Nocleg", sub: "Srebreno Villas", attrs: 'data-tp-sheet="hotel"' }, { tone: "budget", icon: "wallet", title: "Budżet", sub: "Ok. 6 744 zł · 5 osób", attrs: 'data-tp-sheet="cost"' }], t);
  assert.equal((tools.match(/class="tw-tool /g) || []).length, 2);
  const more = PVW.moreHtml([{ title: "Narzędzia podróży", rows: [{ icon: "map", title: "Mapa podróży", attrs: 'data-tp-sheet="map"' }] }, { title: "Pusta", rows: [] }, { title: "Ustawienia podróży", danger: true, rows: [{ icon: "trash-can", title: "Usuń podróż", danger: true, attrs: "data-tp-remove" }] }], t);
  assert.doesNotMatch(more, /Pusta/, "empty groups are not shown");
  assert.match(more, /tw-group danger" aria-label="Ustawienia podróży"/);
  assert.match(more, /tw-row danger" data-tp-remove/);
});

test("the shared timeline groups by day and labels every status in words", () => {
  const { PVW } = load();
  const items = [{ day: "2027-06-12", time: "13:30", icon: "plane-departure", title: "Lot KRK → DBV", status: "scheduled", statusText: "Według rozkładu", attrs: 'data-tp-step="out"' },
    { day: "2027-06-12", time: "", icon: "route", title: "Dojazd do noclegu", status: "missing", statusText: "Wymaga uzupełnienia", attrs: 'data-tp-step="stay"' },
    { day: "2027-06-15", time: "20:40", icon: "plane-departure", title: "Lot DBV → KRK" }];
  const groups = PVW.groupByDay(items, (d) => `D ${d}`);
  assert.deepEqual(j(groups.map((g) => [g.label, g.items.length])), [["D 2027-06-12", 2], ["D 2027-06-15", 1]]);
  const html = PVW.timelineHtml(groups, t);
  assert.match(html, /<span class="tw-tl-time">13:30<\/span>/);
  assert.match(html, /class="tw-ti-item gap"/);
  assert.match(html, /Wymaga uzupełnienia/);
  assert.match(html, /<div class="tw-tl-row">/, "an item without an action is not a button");
});

test("the app wires the workspace: tabs kept per trip, sightseeing as a tab, delete confirmed, no demo data", () => {
  const app = read("assets/app.js");
  assert.match(app, /sessionStorage\.setItem\('pv-tw-tab'/);
  assert.match(app, /if\(TRIPV\.sheet==='city' && window\.PVW\)\{ TRIPV\.sheet=''; twSetTab\(f,'sights'\); \}/);
  assert.match(app, /askConfirm\(L2\('Usunąć tę podróż\?'/);
  assert.match(app, /stayLegMissing:tripStayMissing\(T\)/, "My trips cards use the same readiness facts");
  const mod = read("assets/app.tripdash.js");
  for (const demo of ["Dubrownik", "Gusar", "Ryanair", "Srebreno"]) assert.ok(!mod.includes(demo), `no hardcoded ${demo}`);
  const html = read("index.html");
  assert.ok(html.indexOf("app.tripdash.js") > html.indexOf("app.dashboard.js") && html.indexOf("app.tripdash.js") < html.indexOf("/assets/app.js"));
  assert.match(read("assets/app.sw.js"), /\/assets\/app\.tripdash\.js/);
});

test("phones: the trip bar sticks to the very top of the page, the app bar scrolls away with it, and follows the visible viewport", () => {
  const app = read("assets/app.js"), css = read("assets/app.tripdash.css");
  const fn = app.slice(app.indexOf("function twSticky(){"), app.indexOf("window.addEventListener('scroll', ()=>{ if(S.sub==='trip') twSticky(); }"));
  assert.match(fn, /matchMedia\('\(max-width:767px\)'\)/);
  assert.match(fn, /r=!phone&&appBar/, "on a phone the app bar does not push the trip bar down");
  assert.match(fn, /visualViewport\?Math\.max\(0, window\.visualViewport\.offsetTop\)/);
  assert.match(app, /visualViewport\.addEventListener\('scroll', vvSticky/);
  assert.match(css, /@media \(max-width:767px\)\{\s*body\.pv-trip-dash > \.topbar\{position:relative !important\}[\s\S]{0,400}\.tw-sticky\{z-index:1070/);
});
