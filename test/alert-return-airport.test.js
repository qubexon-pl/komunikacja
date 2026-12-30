"use strict";
// A price alert for a trip that comes home from another airport (KRK → LTN, back STN → KRK) or with another airline.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createAlertDatabase, createPriceAlerts, validateAlert } = require("../src/price-alerts");
const { tripLegs } = require("../src/trip-prices");

const NOW = () => new Date("2026-12-30T14:47:00Z"), ID = "00000000-0000-0000-0000-000000000001";
const row = { id: ID, userId: "u1", from: "KRK", to: "LTN", day: "2027-01-13", back: "2027-01-16", outTime: "11:00", backTime: "15:00", backFrom: "", backTo: "", backAirline: "", airline: "RYANAIR", maxPrice: 590, everyHours: 6, lastPrice: null, lastScanAt: null, notifiedPrice: null };
const store = (r) => ({ list: async () => [r], active: async () => [r], checked: async () => {}, scanned: async () => { r.lastScanAt = NOW().toISOString(); }, notified: async () => {},
  retime: async (u, id, x) => { Object.assign(r, x); }, update: async () => ({ ...r }) });
const sold = [["RYANAIR", "KRK", "LTN", "2027-01-13", "11:00", 385], ["RYANAIR", "LTN", "KRK", "2027-01-16", "06:05", 170], ["RYANAIR", "STN", "KRK", "2027-01-16", "15:00", 271], ["WIZZ", "LTN", "KRK", "2027-01-16", "16:30", 142]];
const flights = { pairsFor: () => [], cheapest: ({ from, to, day, airline, time }) => {
  const hit = sold.filter(([a, f, t, d, c]) => f === from && t === to && d === day && (!airline || a === airline) && (!time || c === time)).sort((a, b) => a[5] - b[5])[0];
  return hit ? { pricePln: hit[5], airline: hit[0], departure: `${day}T${hit[4]}`, priceType: "exact", collectedAt: NOW().toISOString() } : null; } };

test("an alert that looked for the return from the arrival airport gets its price once it knows the real one", async () => {
  const r = { ...row }, alerts = createPriceAlerts({ db: store(r), flights, now: NOW });
  assert.equal((await alerts.list("u1"))[0].currentPrice, null);
  const saved = await alerts.update("u1", ID, { backFrom: "STN", backTo: "", backAirline: "" });
  assert.equal(saved.currentPrice, 656); assert.equal(saved.backFrom, "STN"); assert.equal(saved.reached, false);
});

test("the checker asks each airline only about the flights it sells, on their own routes", async () => {
  const asked = [], source = (name) => ({ priceForTime: async (x) => { asked.push([name, x.from, x.to, x.time]); return { found: 1 }; }, fillRange: () => "started" });
  const run = async (change) => { asked.length = 0; const r = { ...row, ...change }; return createPriceAlerts({ db: store(r), flights, sources: { RYANAIR: source("RYANAIR"), WIZZ: source("WIZZ") }, now: NOW }).tick(); };
  assert.equal((await run({ backFrom: "STN" })).scanned, 1);
  assert.deepEqual(asked, [["RYANAIR", "KRK", "LTN", "2027-01-13T11:00"], ["RYANAIR", "STN", "KRK", "2027-01-16T15:00"]]);
  assert.equal((await run({ backAirline: "WIZZ", backTime: "16:30" })).scanned, 1);
  assert.deepEqual(asked, [["RYANAIR", "KRK", "LTN", "2027-01-13T11:00"], ["WIZZ", "LTN", "KRK", "2027-01-16T16:30"]]);
});

test("a leg nobody answered for keeps the alert due", async () => {
  const wizz = { priceForTime: async () => { throw new Error("blocked"); } }, ryanair = { priceForTime: async () => ({ found: 1 }) }, error = console.error;
  console.error = () => {};
  try { assert.equal((await createPriceAlerts({ db: store({ ...row, backAirline: "WIZZ" }), flights, sources: { RYANAIR: ryanair, WIZZ: wizz }, now: NOW }).tick()).scanned, 0); } finally { console.error = error; }
});

test("the return route is checked and kept only where it differs from the way back", () => {
  const v = (x) => validateAlert({ ...row, ...x }, "2026-12-30");
  assert.deepEqual([v({ backFrom: "LTN", backTo: "KRK", backAirline: "RYANAIR" })].map((a) => [a.backFrom, a.backTo, a.backAirline])[0], ["", "", ""]);
  assert.deepEqual([v({ backFrom: "stn", backTo: "KSC", backAirline: "wizz" })].map((a) => [a.backFrom, a.backTo, a.backAirline])[0], ["STN", "KSC", "WIZZ"]);
  assert.equal(v({ back: "", backFrom: "STN" }).backFrom, "", "one way: no return");
  assert.throws(() => v({ backFrom: "nope" }), /powrotu/); assert.throws(() => v({ backFrom: "KRK" }), /powrotu/);
});

test("before the database update an alert is still saved, without the columns the table lacks", async () => {
  const run = async (missing) => {
    const queries = [], error = console.error; console.error = () => {};
    const pool = { request: () => ({ input() { return this; }, query: async (q) => { queries.push(q); const m = missing.find((c) => q.includes(c)); if (m) throw new Error(`Invalid column name '${m}'.`); return { recordset: [{ alert_id: ID, from_airport: "KRK", to_airport: "LTN", depart_day: "2027-01-13" }] }; } }) };
    try { await createAlertDatabase(pool).create("u1", { ...row, backFrom: "STN" }); } finally { console.error = error; }
    return queries;
  };
  assert.match((await run([]))[0], /depart_time, return_time, return_from, return_to, return_airline\)[\s\S]*@outTime, @backTime, @backFrom, @backTo, @backAirline\)/);
  const noRoute = await run(["return_from"]);
  assert.equal(noRoute.length, 2); assert.match(noRoute[1], /return_time\)/);
  assert.equal((await run(["return_from", "depart_time"])).length, 3);
  // Moving an existing alert to a return the table cannot hold leaves it as it was.
  const error = console.error; console.error = () => {};
  const old = { request: () => ({ input() { return this; }, query: async (q) => { if (q.includes("return_from")) throw new Error("Invalid column name 'return_from'."); return {}; } }) };
  try {
    assert.equal(await createAlertDatabase(old).retime("u1", ID, { ...row, backFrom: "STN" }), false);
    assert.equal(await createAlertDatabase(old).retime("u1", ID, row), true);
  } finally { console.error = error; }
});

test("a saved trip's return is asked about unless the alert really follows it", () => {
  const leg = (from, to, day, dep) => ({ from, to, day, dep, airline: "RYANAIR" });
  const items = [{ type: "trip", trip: { out: leg("KRK", "LTN", "2027-01-13", "11:00"), ret: leg("STN", "KRK", "2027-01-16", "15:00") } }];
  assert.equal(tripLegs(items, [row], "2026-12-30").length, 2);
  assert.equal(tripLegs(items, [{ ...row, backFrom: "STN" }], "2026-12-30").length, 0);
});

const app = fs.readFileSync(path.join(__dirname, "../assets/app.js"), "utf8");
const part = (from, to) => { const i = app.indexOf(from); assert.ok(i >= 0, from); return app.slice(i, app.indexOf(to, i)); };
const plain = (x) => JSON.parse(JSON.stringify(x));

test("the app: two ticket links when the airports or airlines differ, one for the plain way back", () => {
  const src = part("function returnRoute(", "function alertFromFare(") + part("function alertTicketUrl(", "// Kiedy sprawdzono cenę");
  const run = (a) => plain(vm.runInNewContext(`${src};alertTickets(a)`, { a, URLSearchParams }));
  assert.equal(run(row).length, 1);
  const two = run({ ...row, backFrom: "STN" });
  assert.deepEqual(two.map((x) => x.part), ["out", "back"]);
  assert.match(two[0].url, /dateOut=2027-01-13&isReturn=false&originIata=KRK&destinationIata=LTN/);
  assert.match(two[1].url, /dateOut=2027-01-16&isReturn=false&originIata=STN&destinationIata=KRK/);
  assert.deepEqual(run({ ...row, backAirline: "WIZZ" }).map((x) => x.site), ["ryanair.com", "wizzair.com"]);
});

test("the app: an existing alert without a price takes the return of the trip with the same flights", async () => {
  const src = part("function returnRoute(", "function alertFromFare(") + part("const ALERT_ALIGNED", "// Bilety na stronie") + part("function savedFlight(", "const FAVP=") + part("function alertTrip(", "function alertName(");
  const run = async (alert) => {
    const puts = [];
    const ctx = { console, clockOf: () => "", ALERTS: { list: [alert] }, loadAlerts: async () => {}, fetch: async (url, o) => { const b = JSON.parse(o.body); puts.push(b); return { ok: true, json: async () => ({ alert: { ...alert, ...b } }) }; },
      FAV: { items: [{ type: "trip", flight: { from: "KRK", to: "LTN", day: row.day, back: row.back, airline: "RYANAIR" }, trip: { out: { from: "KRK", to: "LTN", dep: "11:00", airline: "RYANAIR" }, ret: { from: "STN", to: "KRK", dep: "15:00", airline: "RYANAIR" } } }] } };
    await vm.runInNewContext(`${src};alignAlerts()`, ctx);
    return puts;
  };
  const [put] = await run({ ...row, currentPrice: null });
  assert.deepEqual([put.backFrom, put.backTo, put.backAirline, put.backTime], ["STN", "", "", "15:00"]);
  assert.equal((await run({ ...row, currentPrice: 555 })).length, 0, "an alert that has a price is left alone");
  assert.equal((await run({ ...row, currentPrice: null, backTime: "06:05" })).length, 0, "another flight");
  assert.equal((await run({ ...row, currentPrice: null, backFrom: "STN" })).length, 0, "already right");
});
