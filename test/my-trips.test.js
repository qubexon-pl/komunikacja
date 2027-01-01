"use strict";

// My Trips collection: readiness (deterministic), groups and order by the dashboard's lifecycle, aggregated
// sightseeing line (same on server and browser), card/row/menu, one summary request, shared artwork cache.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { aggregatePlans } = require("../src/explore-plans");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; vm.runInNewContext(read("assets/app.dashboard.js"), ctx); vm.runInNewContext(read("assets/app.trips.js"), ctx); return ctx; }
const t = (pl) => pl;
const j = (x) => JSON.parse(JSON.stringify(x));

test("readiness counts only what applies to the trip and names the most relevant missing item", () => {
  const { PVT } = load();
  const flight = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: false, access: true, nights: 3, hotel: true, hotelKnown: true, roundTrip: true, ret: true, docs: { done: 0, total: 5 }, tasks: { done: 0, total: 0 } }, t);
  assert.equal(flight.top.id, "xfer");
  assert.equal(flight.of, 5, "transport, transfer, stay, return, documents (access and packing are optional)");
  const dayTrip = PVT.readiness({ plane: false, transport: "planned", nights: 0, roundTrip: false, docs: { done: 2, total: 2 } }, t);
  assert.ok(!dayTrip.items.some((i) => i.id === "stay"), "no stay for a day trip");
  assert.ok(!dayTrip.items.some((i) => i.id === "xfer"));
  assert.equal(dayTrip.done, true);
  const est = PVT.readiness({ plane: false, transport: "planned", nights: 2, hotel: true, hotelKnown: false, docs: { done: 1, total: 1 } }, t);
  assert.equal(est.top.id, "stay");
  assert.equal(est.top.status, "estimated");
});

test("trips group into On the way / Upcoming / Archive with the dashboard lifecycle and sensible order", () => {
  const { PVT } = load();
  const v = (key, day, back, state, archived = false) => ({ key, day, back, life: { state }, archived });
  const G = PVT.group([v("b", "2027-02-01", "2027-02-05", "PRE_DEPARTURE"), v("a", "2026-12-20", "2026-12-24", "PRE_DEPARTURE"), v("now", "2026-11-28", "2026-12-02", "IN_PROGRESS"), v("old", "2026-05-01", "2026-05-03", "COMPLETED"), v("old2", "2026-09-01", "2026-09-05", "COMPLETED"), v("arch", "2027-03-01", "2027-03-02", "PRE_DEPARTURE", true)]);
  assert.deepEqual(j(G.active.map((x) => x.key)), ["now"]);
  assert.deepEqual(j(G.upcoming.map((x) => x.key)), ["a", "b"]);
  assert.deepEqual(j(G.archive.map((x) => x.key)), ["arch", "old2", "old"]);
  assert.equal(G.nearest.key, "now", "an active trip beats the nearest upcoming one");
});

test("the sightseeing line counts unique places once, entries on days, and is the same on the server", () => {
  const { PVT } = load();
  const plans = [{ places: [{ wiki: "pl:1", day: "2026-12-04" }, { key: "osm:n2", day: "" }, { name: "Stradun", lat: 42.641, lon: 18.11, day: "2026-12-05" }], days: {} },
    { places: [{ wiki: "pl:1", day: "2026-12-06" }], days: {} }, { places: [], days: {} }];
  const a = PVT.exploreAgg(plans);
  assert.deepEqual(j(a), { plans: 2, places: 3, entries: 3, days: 3 });
  assert.deepEqual(aggregatePlans(plans), j(a));
  assert.equal(PVT.exploreText(a, t), "2 plany zwiedzania · 3 zapisane miejsca · 3 zaplanowane dni");
  assert.equal(PVT.exploreText({ plans: 1, places: 11, days: 2 }, t), "11 zapisanych miejsc · 2 zaplanowane dni");
});

test("card, row and menu: whole card opens the dashboard, controls are separate, destructive actions marked", () => {
  const { PVT } = load();
  const vmx = { key: "k1", tid: "abc123", title: "Chorwacja z rodziną", dest: "Dubrownik", country: "Chorwacja", dates: "3 gru – 6 gru 2026", nights: 3, people: 3, transport: { icon: "plane", text: "KRK → DBV · 06:10" }, scene: "data:x", life: { state: "PRE_DEPARTURE" }, countdown: "za 4 dni", nearest: true, readiness: { done: false, ready: 4, of: 5, top: { id: "xfer", icon: "bus", label: "Transfer z lotniska", status: "missing", attrs: 'data-tp-step="xfer"' } }, explore: { plans: 2, places: 11, days: 2 }, action: null };
  const card = PVT.cardHtml(vmx, { t });
  assert.match(card, /class="mt-card nearest"/);
  assert.match(card, /data-mt-open="k1"/);
  assert.match(card, /Brakuje: transfer z lotniska/);
  assert.match(card, /2 plany zwiedzania · 11 zapisanych miejsc · 2 zaplanowane dni/);
  assert.match(card, /za 4 dni/);
  assert.doesNotMatch(card, /Setaliste|ul\.|pogoda/i, "no addresses or weather on the card");
  const menu = PVT.cardHtml(vmx, { menu: true, t });
  for (const a of ["edit", "share", "duplicate", "archive", "delete"]) assert.match(menu, new RegExp(`data-mt-menu-act="${a}"`));
  assert.match(menu, /class="danger" data-mt-menu-act="delete"/);
  assert.match(menu, /class="mt-menu mt-float" role="menu" popover="manual"/, "the menu opens in the top layer, so the card cannot cut it off");
  const sharedMenu = PVT.cardHtml({ ...vmx, shared: "Ola", tid: "" }, { menu: true, t });
  assert.doesNotMatch(sharedMenu, /data-mt-menu-act="(edit|delete|archive)"/, "shared trips keep the owner's rules");
  assert.match(PVT.rowHtml(vmx, { t }), /4\/5/);
});

test("archive: a finished or archived trip offers only photos and delete (and restore when archived by hand)", () => {
  const { PVT } = load();
  const base = { key: "k2", tid: "t2", title: "Rzym", dest: "Rzym", dates: "1 maj – 4 maj 2026", nights: 3, people: 1, scene: "data:x", readiness: null, explore: { plans: 1, places: 4, days: 1 }, action: { label: "Dodaj zdjęcia", attrs: 'data-tp-sheet="photos"', icon: "images" } };
  const done = PVT.cardHtml({ ...base, life: { state: "COMPLETED" } }, { menu: true, t });
  assert.match(done, /data-mt-menu-act="photos"/);
  assert.match(done, /class="danger" data-mt-menu-act="delete"/);
  assert.doesNotMatch(done, /data-mt-menu-act="(edit|share|duplicate|archive|unarchive)"/);
  assert.doesNotMatch(done, /data-mt-explore/, "no sightseeing-plan shortcut in the archive");
  const byHand = PVT.cardHtml({ ...base, life: { state: "PRE_DEPARTURE" }, archived: true }, { menu: true, t });
  assert.match(byHand, /data-mt-menu-act="unarchive"/);
  assert.doesNotMatch(byHand, /data-mt-menu-act="(edit|share|duplicate|archive)"/);
  const app = read("assets/app.js");
  assert.match(app, /function tripLocked\(f, st\)/);
  assert.match(app, /const rows=locked\?/);
  assert.match(app, /\['photos','map','places','cost','memories','stage','moves'\]\.includes\(TRIPV\.sheet\)/, "an archived trip opens only the windows to look at and the stage");
});

test("price alerts: each alert has a Kup bilet link to the airline for its route and days", () => {
  const app = read("assets/app.js");
  assert.match(app, /\$\{alertBuyHtml\(a\)\}<\/div>`;/);
  assert.match(app, /function alertBuyHtml\(a\)\{[\s\S]*?alertTickets\(a, /);
});

test("the app: three views remembered, one summary request, shared artwork cache, confirmation before delete", () => {
  const app = read("assets/app.js"), server = read("src/server.js");
  assert.match(app, /store\('podavo\.mytrips\.view', MTV\.view\)/);
  assert.match(app, /if\(view==='calendar'\)\{ MYT\.tab='calendar'; page\.innerHTML=tabs\+tripCalendarHtml\(\)/, "the existing calendar is reused");
  assert.match(app, /fetch\('\/api\/trips-summary\?'/);
  assert.match(server, /async function serveTripsSummary/);
  assert.match(read("src/explore-plans.js"), /async listAll\(userId\)/, "all plans in one query (no N+1)");
  assert.match(app, /PVD\.artPut\(PVD\.artKey\(name, c\.centre\.lat, c\.centre\.lon\)/, "the dashboard fills the shared artwork cache");
  assert.match(app, /askConfirm\(L2\('Usunąć tę podróż\?'/);
  assert.match(app, /const vm=window\.PVT&&!f\.shared\?mtVM\(f\):null, R=vm\?\.readiness;/, "readiness details on the dashboard");
  const { PVD } = load();
  assert.equal(PVD.artKey("Dubrownik", 42.6403, 18.1083), "dubrownik|42.64|18.11");
});

test("trips split into the next 30 days (with the one under way) and the others; completed apart from archived", () => {
  const { PVT } = load();
  const v = (key, day, state, archived = false) => ({ key, day, back: day, life: { state }, archived });
  const G = PVT.group([v("day31", "2027-01-28", "PRE_DEPARTURE"), v("day30", "2027-01-27", "PRE_DEPARTURE"), v("undated", "", "PLANNING"), v("near", "2027-01-02", "PRE_DEPARTURE"),
    v("now", "2026-12-27", "IN_PROGRESS"), v("done", "2026-05-01", "COMPLETED"), v("arch", "2027-01-03", "PRE_DEPARTURE", true)], "2026-12-28");
  assert.deepEqual(j(G.soon.map((x) => x.key)), ["now", "near", "day30"]);
  assert.deepEqual(j(G.later.map((x) => x.key)), ["day31", "undated"], "a trip without a date is among the others");
  assert.deepEqual(j(G.completed.map((x) => x.key)), ["done"]);
  assert.deepEqual(j(G.archived.map((x) => x.key)), ["arch"]);
});

test("the later trips go by year of departure, the nearest year first; finished ones from the newest; undated last", () => {
  const { PVT } = load();
  const v = (day) => ({ key: day || "undated", day });
  const years = (list, newest) => j(PVT.byYear(list.map(v), newest)).map((y) => [y.year, y.trips.map((x) => x.key)]);
  assert.deepEqual(years(["2027-03-01", "2027-08-01", "", "2028-01-05"]), [["2027", ["2027-03-01", "2027-08-01"]], ["2028", ["2028-01-05"]], ["", ["undated"]]]);
  // Sorted by the day of return, a trip over New Year can come before a shorter one of the next year.
  assert.deepEqual(years(["", "2026-12-30", "2027-01-01", "2026-05-01"], true), [["2027", ["2027-01-01"]], ["2026", ["2026-12-30", "2026-05-01"]], ["", ["undated"]]]);
  const app = read("assets/app.js");
  assert.match(app, /G\.later, years\)/); assert.match(app, /<\/summary>\$\{years\(list, true\)\}<\/details>/);
});
