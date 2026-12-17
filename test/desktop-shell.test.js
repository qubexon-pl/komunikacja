"use strict";
// Desktop modernization, Phase 1 (docs/DESKTOP_MODERNIZATION.md): palette, layout modes, shell sizes and the shared
// status label, empty state and context panel. Layout itself is checked in a browser (scripts/check-layout.mjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const tokens = read("assets/onward/css/tokens.css");
const shell = read("assets/app.shell.css");
function loadPVUI(lang = "pl") {
  const context = { document: { documentElement: { lang } } };
  vm.runInNewContext(read("assets/app.ui.js"), context);
  return context.PVUI;
}

test("the Podavo palette stays as it was (the brief's hex values were not adopted)", () => {
  for (const [name, hex] of [["navy", "#173B70"], ["blue", "#2878D0"], ["amber", "#F2B84B"], ["background", "#F4F7FB"], ["border", "#E2E9F2"]]) {
    assert.match(tokens, new RegExp(`--onward-${name}: ${hex};`), name);
  }
  assert.match(read("assets/app.css"), /--success:#199B70; --warning:#E9A23B; --error:#DC5555;/);
});

test("shadows are two light steps instead of large soft ones", () => {
  assert.match(tokens, /--pv-shadow-1: /);
  assert.match(read("assets/app.css"), /--shadow-soft:var\(--pv-shadow-1,/);
});

test("five layout modes, with the expanded one from 1920 px", () => {
  assert.match(tokens, /--pv-bp-expanded: 1920px;/);
  assert.match(tokens, /expanded\s+>= 1920/);
  assert.match(shell, /@media \(min-width:1440px\)\{\s*:root\{ --pv-page-pad: 32px; \}/);
  assert.match(shell, /@media \(min-width:1920px\)\{\s*:root\{ --pv-content-max: 1600px;/);
  assert.match(read("scripts/check-layout.mjs"), /WIDTHS = \[320, 390, 768, 1024, 1366, 1440, 1920, 2560\]/);
});

test("desktop shell sizes: top bar 60 px, sidebar 232 px, collapsed 72 px, drawer 380-480 px", () => {
  assert.match(tokens, /--pv-topbar-desktop: 60px;/);
  assert.match(shell, /--pv-side-w: 232px;/);
  assert.match(shell, /--pv-side-w-collapsed: 72px;/);
  assert.match(shell, /:root\{ --pv-topbar-h: var\(--pv-topbar-desktop,60px\); \}/);
  assert.match(tokens, /--pv-drawer-w: clamp\(380px, 32vw, 480px\);/);
  assert.match(shell, /width:var\(--pv-drawer-w,/);
  // the phone keeps its 56 px top bar
  assert.match(shell, /^\s*--pv-topbar-h: 56px;/m);
});

test("context panel: follows the page on phones, a drawer on compact desktop, docked from 1440 px", () => {
  assert.match(shell, /@media \(min-width:1024px\)\{\s*\.pv-ws\{ display:grid;[\s\S]*?\.pv-ws-ctx\{ display:none; \}/);
  assert.match(shell, /@media \(min-width:1440px\)\{\s*\.pv-ws\.has-ctx\{ grid-template-columns:minmax\(0,1fr\) var\(--pv-context-w,340px\); \}/);
  const ui = read("assets/app.ui.js");
  assert.match(ui, /data-pv-ctx/);
  assert.match(ui, /onClose\(\)\{ nodes\.forEach\(n=>aside\.appendChild\(n\)\)/, "the panel's nodes go back when the drawer closes");
});

test("status label carries an icon and words, so state never depends on colour alone", () => {
  const PVUI = loadPVUI();
  const ok = PVUI.status("ok", "Potwierdzone");
  assert.match(ok, /class="pv-status pv-status-ok"/);
  assert.match(ok, /fa-circle-check/);
  assert.match(ok, /<span>Potwierdzone<\/span>/);
  assert.match(PVUI.status("nope", "<b>x</b>"), /pv-status-info[\s\S]*&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(PVUI.status("ai", "Propozycja AI"), /pv-status-ai[\s\S]*fa-wand-magic-sparkles/);
  for (const k of ["ok", "warn", "error", "info", "ai", "muted"]) assert.match(shell, new RegExp(`\\.pv-status-${k}\\{`));
});

test("empty state: illustration or icon, title, text and an optional action", () => {
  const PVUI = loadPVUI();
  const html = PVUI.empty({ img: "/assets/onward/illustrations/x.svg", title: "Brak podróży", text: "Zaplanuj pierwszą.", action: '<a href="/plan">Planuj</a>' });
  assert.match(html, /<img class="pv-empty-art" src="\/assets\/onward\/illustrations\/x.svg" alt="" aria-hidden="true" loading="lazy">/);
  assert.match(html, /pv-empty-title">Brak podróży</);
  assert.match(html, /pv-empty-act"><a href="\/plan">Planuj<\/a>/);
  assert.doesNotMatch(PVUI.empty({ title: "x" }), /pv-empty-text|pv-empty-act|<img/);
});

test("weather is a compact chip in the desktop top bar that opens the full card", () => {
  const js = read("assets/app.js");
  assert.match(js, /dock\.className='wx-dock'/);
  assert.match(js, /class="wx-chip" id="wxChip" aria-expanded="false" aria-controls="wx"/);
  assert.match(js, /matchMedia\('\(min-width:1024px\)'\)/);
  assert.doesNotMatch(shell, /\.bottom-nav \.wx\b/, "the sidebar no longer holds the weather card");
  assert.match(shell, /\.wx-dock\{ display:none; \}/, "phones keep the weather card in the header");
});

test("Kierunki on desktop: the list/map switch shares the first row with search and airlines", () => {
  assert.match(shell, /body\.explore-mode #explore\{ display:grid; grid-template-columns:auto minmax\(0,1fr\);/);
  assert.match(shell, /body\.explore-mode #explore > \.disc-modes\{ grid-column:1; grid-row:1;/);
  assert.match(shell, /body\.explore-mode #explore > \.explore-head\{ grid-column:2; grid-row:1; \}/);
});

test("Kierunki: the destination card scrolls inside the map and stays above the attribution", () => {
  assert.match(shell, /@media \(min-width:768px\)\{\s*\.explore-stage \.explore-card\{\s*z-index:1001; max-height:calc\(100% - 28px - 26px\); overflow-y:auto;/);
});

test("Moje podróże and Ulubione: trip cards and the timeline are centred on wide screens", () => {
  const dash = read("assets/app.dashboard.css");
  assert.match(dash, /\.mt-grid\{display:flex; flex-wrap:wrap; justify-content:center\} \.mt-grid > \*\{flex:1 1 300px; min-width:0; max-width:420px\}/);
  assert.match(shell, /#favPage \.trip-timeline,#myTripsPage \.trip-timeline\{ max-width:920px; margin-left:auto; margin-right:auto; \}/);
});

test("Kierunki destination card shows the city's own picture", () => {
  const js = read("assets/app.js");
  assert.match(js, /const artUrl=window\.PVD\?\.sceneSvg\?PVD\.sceneSvg\(PVD\.fallbackArt\(a\.city\), a\.city\):'';/);
  assert.match(js, /<div class="ec-art\$\{artUrl\?' has-city':''\}"/);
});

test("trip overview: journey stages as buttons, main action beside the tabs from 768 px", () => {
  const js = read("assets/app.js"), td = read("assets/app.tripdash.js"), css = read("assets/app.tripdash.css");
  assert.match(js, /const jsum=mode==='plane'&&T\.out\?`<section class="tw-card tw-steps"/);
  assert.match(js, /<\/h4>\$\{tripFlow\(T\)\}<div class="tw-jfoot">/);
  assert.match(td, /<div class="tw-bar">\$\{tabsHtml\(tab, t\)\}\$\{primary\?`<button type="button" class="tw-primary tw-bar-primary" \$\{primary\.attrs\}>/);
  assert.match(css, /\.tw\.is-overview \.tw-main > \.tw-slot:has\(> \.tw-primary\)\{display:none\}/);
  assert.match(css, /\.tw-steps \.tp-point > :not\(i\):not\(small\):not\(b\)\{display:none\}/);
});

test("cards do not change their border colour on hover", () => {
  const app = read("assets/app.css"), dash = read("assets/app.dashboard.css"), td = read("assets/app.tripdash.css");
  assert.doesNotMatch(app, /\.fav-card:hover\{[^}]*border-color/);
  assert.doesNotMatch(app, /\.res-card:hover,\.fl-card:hover,\.dest-card:hover\{[^}]*border-color/);
  assert.doesNotMatch(dash, /\.dash-more button:hover,\.dash-leg:is\(button\):hover\{[^}]*border-color/);
  assert.doesNotMatch(td, /\.tw-tool:hover\{[^}]*border-color/);
});

test("Ulubione cards fill the row and the row is centred", () => {
  assert.match(shell, /\.fav-grid\{ display:flex; flex-wrap:wrap; justify-content:center; \}/);
});

// Phase 2b: search results.
function loadCompare() {
  const app = read("assets/app.js");
  const src = app.slice(app.indexOf("function compareModes("), app.indexOf("function renderStage("));
  const context = {
    L2: (pl) => pl, esc: (s) => String(s), fmtDuration: (m) => `${Math.round(m)} min`, walkMinutes: (km) => km * 12,
    wantsFlights: (P) => P.km >= 300, railFare: () => 40, railParts: (r) => [r], fuelCost: (km) => Math.round(km * 0.42),
    ROAD_FACTOR: 1.25, CAR_KMH: 70, MODE_COLOR: { bus: "#E11D48", train: "#7C3AED", plane: "#0284C7", car: "#EA580C", walk: "#16A34A", other: "#64748B" },
  };
  vm.runInNewContext(`${src}; this.compareModes = compareModes;`, context);
  return context.compareModes;
}

test("search results compare the transport modes that have results, from the figures already known", () => {
  const compare = loadCompare();
  const none = { transit: [], rail: [], flights: [], modes: [] };
  // one mode alone: nothing to compare
  assert.equal(compare({ km: 150, driving: { km: 180, minutes: 150 } }, { ...none, modes: ["car"] }), "");
  const html = compare({ km: 150, driving: { km: 180, minutes: 150 } }, { ...none, modes: ["car", "rail"], rail: [{ leave: 0, doorArr: 120 * 60 }] });
  assert.match(html, /data-cmp-sec="train"[\s\S]*ok\. 120 min[\s\S]*ok\. 40 zł/);
  assert.match(html, /data-cmp-sec="car"[\s\S]*ok\. 150 min[\s\S]*ok\. 76 zł/);
  assert.match(html, /data-cmp-sec="train">[\s\S]*?Najszybciej[\s\S]*?Najtaniej/);
  // flights: the price includes the airport transfer, and flight time alone is never called the fastest
  const fly = compare({ km: 1800, driving: { km: 2260, minutes: 1900 } }, { ...none, modes: ["car"], flights: [{ totalPln: 305, durationMin: 165 }, { totalPln: 420, durationMin: 160 }] });
  assert.match(fly, /data-cmp-sec="plane"[\s\S]*sam lot[\s\S]*z dojazdem na lotnisko[\s\S]*od 305 zł/);
  assert.doesNotMatch(fly, /Najszybciej/);
  // a missing figure shows a dash, never an invented one
  assert.match(compare({ km: 1800, driving: null }, { ...none, modes: ["car"], flights: [{ totalPln: 0 }] }), /data-cmp-sec="plane"[\s\S]*?—[\s\S]*?—/);
  // shown from 768 px; phones keep the list
  assert.match(shell, /\.cmp-modes\{ display:none; \}/);
  assert.match(shell, /@media \(min-width:768px\)\{\s*\.cmp-modes\{ display:block;/);
});

test("after a search the planner folds into a one-line summary on desktop, with a button to change it", () => {
  const app = read("assets/app.js");
  const html = read("index.html");
  assert.match(html, /<div class="search-box only-plan">\s*<div class="pv-sum" id="planSum"[^>]*hidden><\/div>/);
  assert.match(app, /function updateBanner\(\)\{[\s\S]*?renderPlanSum\(\);\n\}/, "the summary follows the results header");
  assert.match(app, /data-sum-edit[\s\S]*S\.sumOpen=true; renderPlanSum\(\)/);
  assert.match(app, /getElementById\('planForm'\)\?\.addEventListener\('submit', \(\)=>\{ S\.sumOpen=false; \}, true\)/, "a new search folds the form again");
  const desktop = shell.slice(shell.indexOf("Search results (Phase 2b)"));
  assert.match(desktop, /@media \(min-width:1024px\)\{\s*body\.pv-sum-on\[data-view="podroz"\] \.search-box > \.trip-tabs/);
  assert.match(desktop, /\.search-box > #planForm,[\s\S]*\.search-box > \.trip-options\{ display:none !important; \}/);
});

// Phase 2c: Kierunki map workspace.
test("Kierunki: a price limit filters the map and the list, and destinations without a stored price never pass it", () => {
  const app = read("assets/app.js");
  assert.match(app, /max:\+store\('podavo\.explore\.max'\)\|\|0\}/, "the limit is remembered");
  assert.match(app, /const EXPLORE_MAX=\[0,100,200,300,500,800\];/);
  assert.match(app, /if\(EXPLORE\.max && !\(d\.price!=null && d\.price<=EXPLORE\.max\)\) continue;/);
  assert.match(app, /<select data-explore-max aria-label="\$\{esc\(L2\('Cena do','Price up to'\)\)\}">/);
  assert.match(app, /Brak kierunków do \$\{EXPLORE\.max\} zł w tym obszarze/);
});

test("Kierunki: the list and the map stay in sync, and the workspace fits the screen", () => {
  const app = read("assets/app.js");
  // a destination chosen on the map scrolls the list (only the list) to it
  assert.match(app, /function exploreListMark\(\)\{[\s\S]*?box\.scrollTop\+=/);
  // pointer or keyboard focus on a list row highlights its marker
  assert.match(app, /function exploreHover\(code\)\{ EXPLORE\.markers\.forEach\(\(el,codes\)=>el\.classList\.toggle\('is-hover'/);
  assert.match(app, /\['mouseover',true\],\['focusin',true\],\['mouseout',false\],\['focusout',false\]/);
  assert.match(shell, /\.explore-bubble\.is-hover\{/);
  assert.match(shell, /body\.explore-mode \.explore-stage #exploreMap,\s*body\.explore-mode \.explore-stage \.explore-list\{ height:clamp\(460px, calc\(100vh - 380px\), 860px\); \}/);
  assert.match(shell, /\.explore-map-wrap:has\(\.explore-stage\.card-on\) \.explore-style/);
  assert.match(shell, /\.explore-card \.ec-plan\{ position:sticky;/);
});

// Phase 3: Moje podróże.
test("Moje podróże: trips come first on desktop, with a New trip button and the new groups", () => {
  const app = read("assets/app.js");
  const html = read("index.html");
  assert.match(html, /id="myphotos-sec"><span class="sec-num" data-num-desktop="02">01<\/span>/);
  assert.match(html, /id="mytrips-sec"><span class="sec-num" data-num-desktop="01">02<\/span>/);
  const desk = shell.slice(shell.indexOf("Moje podróże (Phase 3)"));
  assert.match(desk, /@media \(min-width:1024px\)\{\s*body\.mytrips-mode main\.shell\{ display:flex; flex-direction:column; \}/);
  assert.match(desk, /#mytrips-sec\{ order:1; \}[\s\S]*#myTripsPage\{ order:2;[\s\S]*#myphotos-sec\{ order:3; \}[\s\S]*#myPhotosPage\{ order:4;/);
  assert.match(app, /data-mt-new><i class="fa-solid fa-plus" aria-hidden="true"><\/i> \$\{L2\('Nowa podróż','New trip'\)\}/);
  assert.match(app, /sec\('upcoming', L2\('Nadchodzące','Upcoming'\), G\.ready\)\+sec\('prep', L2\('W przygotowaniu','In preparation'\), G\.prep, lead\)/);
  assert.match(app, /fold\('mtDone', L2\('Zakończone','Completed'\), G\.completed, MTV\.doneOpen, 'data-mt-done'\)\+fold\('mtArchive', L2\('Archiwum','Archive'\), G\.archived/);
});
test("phones keep the trip view tabs uncrowded: the New trip button shows from 768 px", () => {
  assert.match(shell, /@media \(max-width:767\.98px\)\{ \.mt-new\{ display:none !important; \} \}/);
});

test("trip overview: an At a glance card beside the tasks shows only what is known (desktop)", () => {
  const ctx = { root: {} };
  vm.runInNewContext(read("assets/app.tripdash.js").replace(/\(function\s*\(root\)/, "(function(root)"), Object.assign(ctx, { window: ctx.root, globalThis: ctx.root }));
  const PVW = ctx.root.PVW || ctx.PVW || ctx.window?.PVW;
  assert.ok(PVW?.contextHtml, "PVW.contextHtml is exported");
  assert.equal(PVW.contextHtml([{ icon: "wallet", label: "Budżet", html: "" }, null, false]), "", "no rows, no card");
  const html = PVW.contextHtml([{ icon: "user-group", label: "Uczestnicy", html: "2 osoby", attrs: "data-tp-share" }, { icon: "cloud-sun", label: "Pogoda: <Rzym>", html: "<span class=\"wx-chip\"></span>" }]);
  assert.match(html, /<button type="button" class="tw-ctx-row" data-tp-share>[\s\S]*Uczestnicy[\s\S]*2 osoby/);
  assert.match(html, /<div class="tw-ctx-row">[\s\S]*Pogoda: &lt;Rzym&gt;/, "a row without an action is not a button; labels are escaped");
  const app = read("assets/app.js");
  assert.match(app, /cost&&\{icon:'wallet', label:L2\('Budżet','Budget'\)/, "budget only when the trip has costs");
  assert.match(app, /alertOk&&\{icon:'bell'/);
  assert.match(app, /tw-ctx-slot/);
  const css = read("assets/app.tripdash.css");
  assert.match(css, /\.tw-ctx-slot\{ display:none; \}\n@media \(min-width:1024px\)\{\s*\.tw-ctx-slot\{ display:block; \}/);
  assert.match(css, /li:has\(\.wx-chip:empty\)\{ display:none; \}/, "no forecast, no weather row");
});

// Phase 4: journey timeline.
function loadPVW() {
  const ctx = { root: {} };
  vm.runInNewContext(read("assets/app.tripdash.js"), Object.assign(ctx, { window: ctx.root, globalThis: ctx.root }));
  return ctx.root.PVW;
}
test("dates: a missing or broken date reads Termin do ustalenia, never Invalid Date", () => {
  const PVW = loadPVW();
  assert.equal(PVW.dateRange("", ""), "Termin do ustalenia");
  assert.equal(PVW.dateRange("1807000000", ""), "Termin do ustalenia");
  assert.equal(PVW.dateRange(undefined, undefined, "en"), "Date to be set");
  assert.equal(PVW.dateRange("2027-04-07T10:40", "nonsense"), "7 kwietnia 2027", "a time on the day is fine; a broken return is dropped");
  const app = read("assets/app.js");
  const src = app.slice(app.indexOf("const validDay="), app.indexOf("// Daty podróży bez samolotu"));
  const ctx = { document: { documentElement: { lang: "pl" } }, L2: (pl) => pl };
  vm.runInNewContext(`${src}; this.longDay = longDay; this.validDay = validDay;`, ctx);
  assert.equal(ctx.longDay(undefined, { day: "numeric" }), "Termin do ustalenia");
  assert.equal(ctx.longDay("1807000000", { day: "numeric" }), "Termin do ustalenia");
  assert.equal(ctx.longDay("2027-04-07T10:40", { day: "numeric", month: "long" }), "7 kwietnia");
  assert.equal(ctx.validDay("2027-02-30"), "", "an impossible day is not a day");
  // the leave-home time is stored in seconds: it gives the day and the clock instead of slicing digits as a date
  assert.match(app, /const dayOfLeave=v=>isTs\(v\)\?dayOfTs\(\+v\):validDay\(v\);/);
  assert.match(app, /if\(A\) add\(\{day:A\.leave\?dayOfLeave\(A\.leave\)\|\|T\.out\.day:T\.out\.day,/);
  assert.doesNotMatch(app, /String\(A\.leave\)\.slice\(0,10\)/);
});
test("journey timeline: days fold, statuses are counted in words, gaps are listed beside it from 1200 px", () => {
  const PVW = loadPVW();
  const items = [{ day: "2027-04-07", title: "Lot", status: "scheduled", statusText: "Według rozkładu", attrs: 'data-tp-step="out"' }, { day: "2027-04-07", title: "Nocleg", place: "Dodaj hotel", status: "missing", statusText: "Wymaga uzupełnienia", attrs: 'data-tp-sheet="hotel"', icon: "bed" }];
  const html = PVW.timelineHtml([{ day: "2027-04-07", label: "Środa, 7 kwietnia", items }], (pl) => pl, { fold: true, closed: new Set(["2027-04-07"]) });
  assert.match(html, /<details class="tw-tl-day tw-tl-fold" data-tw-fold="2027-04-07"><summary/, "a day the traveller folded stays folded");
  assert.match(html, /2 pozycje · <b class="tw-tl-gaps">1 do uzupełnienia<\/b>/);
  assert.match(PVW.timelineHtml([{ day: "x", label: "L", items }], (pl) => pl), /<section class="tw-tl-day"/, "without fold the old markup stays");
  const aside = PVW.journeyAsideHtml(items, (pl) => pl);
  assert.match(aside, /st-missing[\s\S]*Wymaga uzupełnienia<\/span><b>1<\/b>/);
  assert.match(aside, /<button type="button" class="tw-jgap" data-tp-sheet="hotel">/);
  assert.match(aside, /data-tp-sheet="map"/);
  const app = read("assets/app.js");
  assert.match(app, /x\.status='done'; x\.statusText=L2\('Zakończone','Completed'\)/, "past days during and after the trip read Completed");
  const css = read("assets/app.tripdash.css");
  assert.match(css, /@media \(min-width:1200px\)\{\s*\.tw-jsplit\{ display:grid; grid-template-columns:minmax\(0,1fr\) 300px;/);
});

// Phase 4b: sightseeing workspace — places, day plan and map side by side from 1360 px; phones keep the two steps.
function loadPlaces() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
test("the sightseeing side column lists chosen places without a day, with one-click add to the open day", () => {
  const { PVP } = loadPlaces();
  const plan = { city: "rzym", days: {}, places: [
    { id: "a", name: "Koloseum", day: "", min: 90 }, { id: "b", name: "Panteon <b>", day: "2027-04-07" },
    { id: "c", name: "Trevi", day: "", skipped: true }, { id: "d", name: "Forum", day: "", min: 30 }] };
  const html = PVP.wsSideHtml(plan, { day: "2027-04-07", dayLabel: "Dzień 1", attr: "<ol class=\"xa-list\"></ol>" });
  assert.match(html, /class="xa-ws-side"/);
  assert.match(html, /data-ws-assign="a"/);
  assert.match(html, /data-ws-assign="d"/);
  assert.doesNotMatch(html, /data-ws-assign="b"|data-ws-assign="c"/, "planned and skipped places stay out");
  assert.match(html, /1\.5 godz\./);
  assert.match(html, /<span class="ws-n">2<\/span>/);
  assert.match(html, /Dodaj do: Dzień 1 — Koloseum/);
  assert.match(html, /<ol class="xa-list"><\/ol>/, "the Okolica list is passed through");
  const ro = PVP.wsSideHtml(plan, { day: "2027-04-07", edit: false });
  assert.doesNotMatch(ro, /data-ws-assign/, "a shared plan has no add buttons");
  const done = PVP.wsSideHtml({ places: [{ id: "x", name: "X", day: "d1" }] }, { day: "d1" });
  assert.match(done, /Wszystkie wybrane miejsca mają już dzień/);
});

test("the sightseeing workspace shows only on the Plan dni tab of a wide screen and keeps the phone steps", () => {
  const app = read("assets/app.js"), css = read("assets/app.explore.css");
  assert.match(app, /var XP_WIDE=window\.matchMedia\?\.\('\(min-width:1360px\)'\)/);
  assert.match(app, /if\(doc && XP\.tab==='plan' && xpWide\(\) && PVP\.wsSideHtml\)/);
  assert.match(app, /xpAddAttraction\(f,a,\{side:!!b\.closest\('\.xa-ws-side'\)\}\)/, "choosing from the side column saves to My places");
  assert.match(app, /if\(window\.PVP && \(XP\.tab!=='plan' \|\| opt\.side\)\)/);
  assert.match(app, /\[data-ws-assign\][\s\S]{0,400}PVP\.assignMany\(pl,\[pid\],day\)/);
  assert.match(css, /\.xa-ws-side\{display:none\}/);
  assert.match(css, /@media \(min-width:1360px\)\{\n  \.xa-ws\{display:grid; grid-template-columns:minmax\(260px, 300px\) minmax\(0,1fr\)/);
  assert.match(css, /\.xa-ws-on \.ps-back\{display:none\}/);
});

// Phase 5b: Ulubione price alert cards — real numbers only (no made-up history), status and the next check.
function loadPVT() { const ctx = {}; vm.runInNewContext(read("assets/app.trips.js"), ctx); return ctx.PVT; }
test("price alert facts come from the alert the server sent", () => {
  const { alertFacts } = loadPVT(), now = Date.parse("2026-12-10T10:00:00Z");
  const a = { day: "2027-04-07", currentPrice: 368.4, maxPrice: 400, firstPrice: 517, everyHours: 6, lastScanAt: "2026-12-10T09:10:00Z",
    priceCheckedAt: "2026-12-10T09:10:00Z", history: [{ price: 517 }, { price: 402 }, { price: 368 }] };
  const f = alertFacts(a, { today: "2026-12-10", now });
  assert.equal(f.status, "reached"); assert.equal(f.current, 368); assert.equal(f.previous, 402);
  assert.equal(f.toTarget, -32); assert.equal(f.sinceStart, -149);
  assert.equal(f.next, Date.parse("2026-12-10T15:10:00Z"), "last scan + every 6 hours");
  const over = alertFacts({ ...a, currentPrice: 712, maxPrice: 600, history: [{ price: 700 }] }, { today: "2026-12-10", now });
  assert.equal(over.status, "watching"); assert.equal(over.previous, null, "one price point has no previous price"); assert.equal(over.toTarget, 112);
  const none = alertFacts({ day: "2027-06-12", maxPrice: 250, everyHours: 72, currentPrice: null }, { today: "2026-12-10", now });
  assert.equal(none.status, "noprice"); assert.equal(none.toTarget, null); assert.equal(none.next, now, "never scanned: checked on the next run");
  const past = alertFacts({ ...a, day: "2026-12-01" }, { today: "2026-12-10", now });
  assert.equal(past.status, "past"); assert.equal(past.next, null, "the server stops checking after the travel day");
  assert.equal(alertFacts({ ...a, lastScanAt: "2026-12-01T00:00:00Z" }, { today: "2026-12-10", now }).next, now, "an overdue check is due now");
});

test("the alert card shows status, now / before / limit / to the limit, the chart only with real history, and when it is checked", () => {
  const app = read("assets/app.js"), css = read("assets/app.shell.css");
  assert.match(app, /const F=window\.PVT\?\.alertFacts\?\.\(a, \{today:ymdOf\(0\)\}\)/);
  assert.match(app, /stat\(L2\('Teraz','Now'\)[\s\S]{0,120}stat\(L2\('Poprzednio','Before'\)[\s\S]{0,120}stat\(L2\('Twój limit','Your limit'\)[\s\S]{0,120}stat\(L2\('Do limitu','To the limit'\)/);
  assert.match(app, /\$\{stats\}\$\{alertSpark\(a\)\}/, "the chart comes from alertSpark, which needs two real price points");
  assert.match(app, /const pts=\(a\.history\|\|\[\]\)\.filter\(x=>x\.price!=null\); if\(pts\.length<2\) return '';/);
  assert.match(app, /L2\(`następne sprawdzenie \$\{next\}`,`next check \$\{next\}`\)/);
  assert.match(app, /data-alert-edit="\$\{esc\(a\.id\)\}"/, "editing still opens the alert window");
  assert.match(css, /#favPage \.fav-grid:has\(> \.al-card\)\{ display:grid; grid-template-columns:repeat\(auto-fill,minmax\(400px,1fr\)\); \}/);
});
