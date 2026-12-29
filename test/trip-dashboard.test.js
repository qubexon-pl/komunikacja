"use strict";

// The adaptive trip dashboard (docs/TRIP_DASHBOARD.md): lifecycle from dates and destination time zone with manual
// correction, "Co dalej?" from facts (no AI), the sections and their order, the shared plan summary, the endpoint.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { summarizePlans } = require("../src/explore-plans");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; for (const f of ["assets/app.explore.js", "assets/app.places.js", "assets/app.dashboard.js"]) vm.runInNewContext(read(f), ctx); return ctx; }
const t = (pl) => pl;
const j = (x) => JSON.parse(JSON.stringify(x));

test("the trip stage follows the dates; a manual correction holds until the dates move the stage on", () => {
  const { PVD } = load();
  const at = (today, extra = {}) => PVD.lifecycle({ booked: true, day: "2026-12-03", back: "2026-12-06", today, ...extra }).state;
  assert.equal(PVD.lifecycle({ booked: false, day: "2026-12-03", today: "2026-11-29" }).state, "PLANNING");
  assert.equal(at("2026-11-29"), "PRE_DEPARTURE");
  assert.equal(at("2026-12-03"), "DEPARTURE_DAY");
  assert.equal(at("2026-12-04"), "IN_PROGRESS");
  assert.equal(at("2026-12-06"), "RETURN_DAY");
  assert.equal(at("2026-12-07"), "COMPLETED");
  const delayed = { state: "DEPARTURE_DAY", auto: "IN_PROGRESS" };
  assert.equal(at("2026-12-04", { override: delayed }), "DEPARTURE_DAY", "flight delayed by a day");
  assert.equal(PVD.lifecycle({ booked: true, day: "2026-12-03", back: "2026-12-06", today: "2026-12-04", override: delayed }).manual, true);
  assert.equal(at("2026-12-06", { override: delayed }), "RETURN_DAY", "the correction ends when the stage moves on");
});

test("the destination's own date is used (UTC offset from Wikidata), not the phone's", () => {
  const { PVD } = load();
  assert.equal(PVD.tzOffset("UTC+01:00"), 60);
  assert.equal(PVD.tzOffset("UTC−05:00"), -300);
  assert.equal(PVD.tzOffset("UTC+5:30"), 330);
  assert.equal(PVD.tzOffset("Central European Time"), null);
  const now = Date.parse("2026-12-02T23:30:00Z");
  assert.equal(PVD.todayAt(60, now), "2026-12-03", "already the departure day at the destination");
  assert.equal(PVD.todayAt(-300, now), "2026-12-02");
});

test("Co dalej? is chosen from the trip's facts, most important first, without AI", () => {
  const { PVD } = load();
  const ids = (x) => PVD.nextActions(x, t).map((a) => a.id);
  assert.deepEqual(j(ids({ state: "PLANNING", stayNights: 3, xferNeeded: true, explore: { collected: 0 }, alertPossible: true })), ["hotel", "xfer", "collect", "alert"]);
  assert.deepEqual(j(ids({ state: "PRE_DEPARTURE", stayNights: 3, hotel: true, xferNeeded: true, xfer: true, explore: { collected: 5, unassigned: 2 }, daysLeft: 4 })), ["assign", "check"]);
  assert.equal(ids({ state: "DEPARTURE_DAY", leave: "03.12 04:20", hotel: true, explore: { collected: 1 } })[0], "leave");
  const today = PVD.nextActions({ state: "IN_PROGRESS", hotel: true, explore: { collected: 4, today: 3, next: "Stradun" } }, t)[0];
  assert.equal(today.id, "explore");
  assert.match(today.title, /Rozpocznij zwiedzanie/);
  assert.match(PVD.nextActions({ state: "IN_PROGRESS", hotel: true, explore: { collected: 4, today: 3, todayDone: true } }, t)[0].title, /Kontynuuj/);
  assert.deepEqual(j(ids({ state: "RETURN_DAY", retTime: "18:40", hotel: true, explore: { collected: 1 } })).slice(0, 2), ["checkout", "return"]);
  assert.deepEqual(j(ids({ state: "COMPLETED" })), ["photos"]);
});

test("sections: painted hero, boarding-pass journey with honest data status, the sightseeing feature card, tiers", () => {
  const { PVD } = load();
  const hero = PVD.heroHtml({ title: "Chorwacja", dest: "Dubrownik", country: "Chorwacja", dates: "3–6 gru", people: 3, nights: 3, countdown: "za 4 dni", art: PVD.artUrl("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/320px-X.jpg"), state: "PRE_DEPARTURE", t });
  assert.match(hero, /960px-X\.jpg/);
  assert.match(hero, /filter id="pvPaint"/);
  assert.match(hero, /3 noce/);
  assert.match(hero, /3 osoby/);
  assert.match(hero, /data-dash-rename/);
  assert.match(hero, /data-dash-state/);
  const noPhoto = PVD.heroHtml({ title: "X", dest: "Zakopane", fallback: PVD.fallbackArt("Zakopane"), state: "PLANNING", t });
  assert.match(noPhoto, /data:image\/svg\+xml/);
  assert.equal(PVD.sceneSvg("city", "Rzym"), PVD.sceneSvg("city", "Rzym"), "the same picture every time");
  const journey = PVD.journeyHtml({ out: { fromCode: "KRK", toCode: "DBV", dep: "06:10", arr: "08:05", status: "scheduled" }, ret: null, leave: "03.12 04:20", leaveStatus: "estimated", flow: "<nav class=\"tp-flow\"></nav>", t });
  assert.match(journey, /Wg rozkładu/);
  assert.match(journey, /Szacunek/);
  assert.match(journey, /<details class="dash-flow"/);
  assert.match(PVD.journeyHtml({ out: { status: "missing" }, t }), /Brak danych/);
  assert.match(PVD.exploreHtml({ t }), /Zaplanuj zwiedzanie/);
  assert.match(PVD.exploreHtml({ collected: 6, plannedDays: 2, unassigned: 1, t }), /Zobacz plan/);
  assert.match(PVD.exploreHtml({ collected: 6, plannedDays: 2, state: "IN_PROGRESS", today: 3, t }), /Rozpocznij zwiedzanie/);
  assert.deepEqual(j(PVD.order("DEPARTURE_DAY")).slice(0, 1), ["journey"]);
  assert.deepEqual(j(PVD.order("IN_PROGRESS")).slice(0, 1), ["explore"]);
  const css = read("assets/app.dashboard.css");
  for (const token of ["#173B65", "#F4C75E", "#FFF5DE", "#EAF2FA", "#EAF3EB", "#F4EFE8", "#F1EDF8", "#FCEDE5"]) assert.ok(css.includes(token), token);
  assert.match(css, /@media \(min-width:1024px\)\{[\s\S]*grid-template-columns:minmax\(0,1fr\) 340px/);
});

test("the plan summary is the same in the browser and on the server", () => {
  const { PVP } = load();
  const plans = [{ places: [{ name: "A", day: "2026-12-04", order: 1 }, { name: "B", day: "2026-12-04", order: 0, visited: true }, { name: "C", day: "" }, { name: "D", day: "2026-12-05" }] }];
  const server = summarizePlans(plans, "2026-12-04");
  assert.deepEqual(j(PVP.summary(plans, "2026-12-04")), j(server));
  assert.deepEqual(j(server), { collected: 4, plannedDays: 2, unassigned: 1, today: 2, todayDone: true, next: "A", nextDay: "2026-12-04" });
  assert.equal(summarizePlans(plans, "2026-11-29").next, "A", "before the trip: the first place not yet visited on the first planned day");
});

test("one request for the dashboard, maps and details only on demand, the old page stays reachable", () => {
  const server = read("src/server.js"), app = read("assets/app.js");
  assert.match(server, /segments\[1\] === "trip-dashboard"/);
  assert.match(server, /async function serveTripDashboard/);
  assert.match(app, /\/api\/trip-dashboard\?/);
  assert.match(app, /tripDashboard\(f,T,flow,costs,cityBox,day,back\)/);
  assert.match(app, /data-dash-explore/);
  assert.match(app, /data-tp-sheet="hotel"/);
  assert.match(app, /data-tp-remove/);
  assert.match(read("index.html"), /app\.dashboard\.js/);
  assert.match(read("index.html"), /app\.dashboard\.css/);
});

test("the whole journey flags a missing leg from the centre to the stay, and stops flagging it once it is planned", () => {
  const { PVD } = load();
  const centre = { lat: 42.4975, lon: 27.47 }, sunnyBeach = { lat: 42.695, lon: 27.7105 }, nearCentre = { lat: 42.4985, lon: 27.4725 };
  const bus = { kind: "bus" };
  const far = PVD.stayLeg({ hotel: true, hotelAt: sunnyBeach, from: centre, xfer: bus });
  assert.equal(far.needed, true); assert.equal(far.planned, false);
  assert.ok(far.km > 25 && far.km < 45, `road distance ${far.km}`);
  assert.ok(far.est.taxi > 30 && far.est.taxi < 70, `taxi ${far.est.taxi} min`);
  assert.equal(PVD.stayLeg({ hotel: true, hotelAt: sunnyBeach, from: centre, xfer: bus, plan: { kind: "transit" } }).planned, true);
  const near = PVD.stayLeg({ hotel: true, hotelAt: nearCentre, from: centre, xfer: bus });
  assert.equal(near.needed, false); assert.equal(near.walk, true, "a short walk counts as planned");
  for (const xfer of [{ kind: "taxi" }, { skip: true }, null]) assert.equal(PVD.stayLeg({ hotel: true, hotelAt: sunnyBeach, from: centre, xfer }).needed, false, JSON.stringify(xfer));
  assert.equal(PVD.stayLeg({ hotel: false, from: centre, xfer: bus }).needed, false);
  assert.match(PVD.flowTag("noxfer", t), /tag-miss.*brak transferu/);
  assert.match(PVD.flowTag("planned", t, "pieszo"), /tag-planned.*pieszo/);
  const ids = (x) => PVD.nextActions(x, t).map((a) => a.id);
  assert.ok(ids({ state: "PRE_DEPARTURE", hotel: true, stayNights: 3, xferNeeded: true, xfer: true, stayMissing: true, stayFrom: "Burgas", explore: { collected: 3 } }).includes("stay"));
  assert.ok(!ids({ state: "PRE_DEPARTURE", hotel: true, stayNights: 3, xferNeeded: true, xfer: true, explore: { collected: 3 } }).includes("stay"));
});

test("Etap podróży window: where the stage comes from, what each one means and changes, and its dates", () => {
  const { PVD } = load();
  const life = { state: "PRE_DEPARTURE", auto: "PRE_DEPARTURE", manual: false, booked: true, day: "2027-01-13", back: "2027-01-17" };
  const html = PVD.stageHtml(life, { fmt: (d) => d.slice(5) }, t);
  assert.match(html, /Teraz<\/small><b>Przed wyjazdem<\/b><p>Ustawiony automatycznie według dat podróży\./);
  assert.equal((html.match(/class="tm-row tm-stage/g) || []).length, 6);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  assert.equal((html.match(/według dat<\/span>/g) || []).length, 1, "one stage is the one from the dates");
  for (const when of ["do 01-12", "01-13", "01-14 - 01-16", "01-17", "od 01-18"]) assert.ok(html.includes(`<span>${when}</span>`), when);
  assert.match(html, /nie można jej edytować/);
  assert.doesNotMatch(html, /Wróć do etapu według dat/);
  const manual = PVD.stageHtml({ ...life, state: "COMPLETED", manual: true }, {}, t);
  assert.match(manual, /Ustawiony ręcznie\. Według dat byłoby: Przed wyjazdem\./);
  assert.match(manual, /class="btn-ghost" data-dash-set-state="PRE_DEPARTURE"/);
  assert.equal(PVD.stageWhen("IN_PROGRESS", "2027-01-13", "2027-01-14", String, t), "", "a two-day trip has no days in between");
  assert.equal(PVD.stageWhen("RETURN_DAY", "2027-01-13", "2027-01-13", String, t), "");
  assert.match(PVD.stageHtml({ ...life, booked: false, state: "PLANNING", auto: "PLANNING" }, {}, t), /nie jest jeszcze zapisana/);
});
