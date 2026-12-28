"use strict";
// Budżet: frozen and typed-in prices, other costs, and the 8-hour check of flights that are not frozen.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createTripPrices, tripLegs } = require("../src/trip-prices");
const { normalizeFavorites } = require("../src/favorites");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const PVW = (() => { const c = { Intl }; c.window = c; vm.runInNewContext(read("assets/app.tripdash.js"), c); return c.PVW; })();
const t = (pl) => pl, j = (x) => JSON.parse(JSON.stringify(x));

const trip = () => ({
  people: 3, savedAt: "2026-12-20T10:00:00Z",
  out: { airline: "RYANAIR", from: "KRK", to: "STN", day: "2027-01-13", dep: "16:05", price: 300 }, ret: { airline: "RYANAIR", from: "STN", to: "KRK", day: "2027-01-15", dep: "21:25", price: 260 },
  hotel: { name: "Hilton", checkin: "2027-01-13", checkout: "2027-01-15", price: null },
  costs: { people: 3, total: 1680, missing: false, rows: [{ group: "Loty", icon: "plane-departure", label: "Wylot", value: 900 }, { group: "Loty", icon: "plane-arrival", label: "Powrót", value: 780 }] },
});
const costsOf = (T) => ({ ...T.costs, rows: [...T.costs.rows, { group: "Nocleg", icon: "hotel", label: "Hilton", value: null }], missing: true });
const key = (id, T, n = 3) => PVW.budgetKey(id, T, costsOf(T).rows.filter((r) => PVW.budgetId(r.group) === id), n);

test("a frozen price replaces the group's price and holds until the choice changes", () => {
  const T = trip(); T.bud = { fix: { flights: { v: 1500, frz: 1, key: key("flights", T) }, stay: { v: 2350.5, man: 1, key: key("stay", T) } } };
  const c = PVW.budgetApply(costsOf(T), T, t);
  assert.equal(c.total, 3851); assert.equal(c.missing, false, "a typed-in price fills the unknown one");
  assert.deepEqual(j(c.rows.map((r) => [r.group, r.value, r.note])), [["Loty", 1500, "zamrożona cena"], ["Nocleg", 2350.5, "Twoja cena"]]);
  T.out.dep = "06:00";
  const other = PVW.budgetApply(costsOf(T), T, t);
  assert.equal(other.rows[0].value, 900, "another flight has its own price"); assert.equal(other.stale.flights, 1500); assert.equal(other.fixed.stay.v, 2350.5);
  assert.equal(PVW.budgetApply(T.costs, trip(), t), T.costs, "nothing fixed: costs unchanged");
});

test("other costs: per person or for everyone, in their currency, also without other costs", () => {
  const extra = [{ id: "a", n: "Wiza do UK", a: 16, c: "GBP", pln: 5, per: 1 }, { id: "b", n: "Parking", a: 99.5, c: "PLN", pln: 1 }];
  const c = PVW.budgetApply(null, { people: 3, bud: { extra } }, t);
  assert.deepEqual(j(c.rows.map((r) => [r.group, r.label, r.value, r.note])), [["Inne koszty", "Wiza do UK", 240, "3 × 16 GBP"], ["Inne koszty", "Parking", 99.5, ""]]);
  assert.equal(c.total, 340);
  assert.deepEqual(["1 678,83 zł", "99.5", "0", "", "-5", "abc", "1,2,3"].map(PVW.parseAmount), [1678.83, 99.5, 0, null, null, null, null]);
});

test("fixed prices and other costs survive saving to the account and saving again from the planner", () => {
  const T = trip(); T.bud = { fix: { flights: { v: 1500, frz: 1, key: key("flights", T), at: "2026-12-28T12:00:00Z" } }, extra: [{ id: "x1", n: "Wiza", a: 16, c: "GBP", pln: 5, per: 1 }] };
  const [saved] = normalizeFavorites([{ type: "trip", view: "podroz", id: "f:1", from: "a", to: "b", name: "n", trip: T }]);
  assert.deepEqual(saved.trip.bud, T.bud);
  assert.doesNotMatch(/const TRIP_FROM_PLANNER=\[[^\]]*\]/.exec(read("assets/app.js"))[0], /'bud'/);
});

test("a new flight price updates the leg, its cost row and the totals", () => {
  const T = trip(), n = PVW.withFlightPrice(T, "out", 250.4, "2026-12-28T08:00:00Z", 3);
  assert.equal(n.out.price, 250); assert.equal(n.out.priceAt, "2026-12-28T08:00:00Z"); assert.equal(n.costs.rows[0].value, 751.2); assert.equal(n.costs.total, 1531); assert.equal(n.total, 510);
  assert.equal(T.out.price, 300, "the old trip is not touched");
});

const NOW = Date.parse("2026-12-28T12:00:00Z"), item = (T) => ({ type: "trip", trip: T });
test("the server asks only about flights ahead that are not frozen, typed in or followed by an alert", () => {
  const legs = (T, alerts = [], today = "2026-12-28") => tripLegs(JSON.stringify([item(T)]), alerts, today).length;
  const alert = { from: "KRK", to: "STN", day: "2027-01-13", back: "2027-01-15", outTime: "16:05", backTime: "21:25" };
  assert.equal(legs(trip()), 2);
  assert.equal(legs({ ...trip(), bud: { fix: { flights: { v: 1, frz: 1 } } } }), 0); assert.equal(legs({ ...trip(), bud: { fix: { flights: { v: 1, man: 1 } } } }), 0);
  assert.equal(legs({ ...trip(), bud: { fix: { stay: { v: 1, frz: 1 } } } }), 2, "only the hotel is frozen");
  assert.equal(legs(trip(), [alert]), 0); assert.equal(legs(trip(), [{ ...alert, outTime: "06:00" }]), 2, "an alert for another flight");
  assert.equal(legs(trip(), [], "2027-01-14"), 1, "only the return is ahead"); assert.equal(tripLegs("{broken", [], "2026-12-28").length, 0);
});

test("each flight is checked again after 8 hours; a refusal stops that airline until later", async () => {
  let now = NOW, fail = false, collectedAt = null; const calls = [];
  const P = createTripPrices({ now: () => now, db: { trips: async () => [{ userId: "u", favorites: [item(trip())] }, { userId: "v", favorites: [item(trip())] }], alerts: async () => [] },
    flights: { cheapest: () => (collectedAt ? { collectedAt } : null) }, sources: { RYANAIR: { priceForTime: async (q) => { calls.push(q.time); if (fail) throw new Error("429"); } } } });
  await P.tick(); assert.deepEqual(calls, ["2027-01-13T16:05", "2027-01-15T21:25"], "two travellers, one question per flight");
  now += 7.5 * 3600e3; await P.tick(); assert.equal(calls.length, 2);
  now += 3600e3; collectedAt = new Date(now - 3600e3).toISOString(); await P.tick(); assert.equal(calls.length, 2, "a fresh stored price is enough");
  now += 9 * 3600e3; fail = true; await P.tick(); assert.equal(calls.length, 3, "the second flight is not asked after a refusal");
});

test("Przegląd sums up Budżet, Plan and Dokumenty, and each row opens its tab", () => {
  const T = trip(), html = PVW.overviewSummaryHtml({ costs: { ...costsOf(T), total: 1680 }, plan: { collected: 15, plannedDays: 2, unassigned: 3 }, days: 3, docs: [{ t: "Paszport", d: true }, { t: "ETA <UK>", d: false }], pack: [{ i: [{ d: 1 }, {}] }] }, t);
  for (const s of ["od 1680 zł · ok. 560 zł na osobę", "Brakuje cen: 1", "15 miejsc", "Zaplanowane dni: 2 z 3", "Bez dnia: 3", "Brakuje 1 z 2", "ETA &lt;UK&gt;", "Spakowane: 1 z 2"]) assert.ok(html.includes(s), s);
  assert.deepEqual([...html.matchAll(/data-dash-tab="(\w+)"/g)].map((m) => m[1]), ["budget", "plan", "docs"]);
});

test("getting to the airport: own fuel or parking, the rest stays calculated", () => {
  const T = trip(), g = "Dojazd na lotnisko i z powrotem", costs = { people: 3, rows: [{ group: "Loty", icon: "plane-departure", label: "Wylot", value: 900 }, { group: g, icon: "car", label: "Samochód (paliwo)", value: 128, note: "bez parkingu" }] };
  const key = PVW.accessKey(T, costs.rows, 3), rows = (acc, c = costs, x = T) => j(PVW.withAccess(c, { ...x, bud: { acc } }, t).rows.filter((r) => r.group === g).map((r) => [r.icon, r.value, r.note]));
  assert.deepEqual(rows({ key, parts: [], park: { v: 150, s: "man" } }), [["car", 128, "bez parkingu"], ["square-parking", 150, "Twoja cena"]], "parking by hand, fuel calculated");
  assert.deepEqual(rows({ key, parts: [{ i: "car", v: 140, s: "calc" }], park: { v: 180, s: "ai" } }), [["car", 140, "z trasy i ceny paliwa"], ["square-parking", 180, "szacunek AI"]]);
  const paid = { ...costs, rows: [...costs.rows, { group: g, icon: "square-parking", label: "Parking przy lotnisku KRK", value: 180 }] };
  assert.deepEqual(rows({ key, parts: [], park: { v: 0, s: "man" } }, paid).map((r) => r[1]), [128, 0], "replaces the planned parking");
  assert.deepEqual(rows({ key, parts: [], park: { v: 150 } }, costs, { ...T, ret: { ...T.ret, day: "2027-01-16" } }).length, 1, "other dates: calculated again");
  const once = PVW.withAccess(costs, { ...T, bud: { acc: { key, parts: [], park: { v: 150, s: "man" } } } }, t), X = { ...T, bud: { acc: { key, parts: [], park: { v: 150, s: "man" } } } };
  assert.deepEqual(j(PVW.withAccess(once, X, t)), j(once), "applied twice: the same"); assert.equal(once.total, 1178);
  const [saved] = normalizeFavorites([{ type: "trip", view: "podroz", id: "f:1", from: "a", to: "b", name: "n", trip: { bud: { acc: { key, parts: [{ i: "bus-simple", v: 12, s: "man" }], park: { v: 1, s: "ai" } } } } }]);
  assert.deepEqual(saved.trip.bud.acc.parts, [{ i: "bus-simple", v: 12, s: "man" }]);
});
