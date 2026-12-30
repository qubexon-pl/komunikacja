"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPriceAlerts, validateAlert } = require("../src/price-alerts");
const { createServer } = require("../src/server");

const TODAY = "2026-11-10";

function memoryDb(initial = []) {
  const rows = initial.map((a) => ({ lastPrice: null, lastScanAt: null, notifiedPrice: null, ...a }));
  return {
    rows,
    list: async (userId) => rows.filter((a) => a.userId === userId),
    count: async (userId) => rows.filter((a) => a.userId === userId).length,
    create: async (userId, alert) => { const row = { id: `00000000-0000-0000-0000-00000000000${rows.length + 1}`, userId, ...alert, lastPrice: null, lastScanAt: null, notifiedPrice: null }; rows.push(row); return row; },
    remove: async (userId, id) => { const i = rows.findIndex((a) => a.userId === userId && a.id === id); if (i < 0) return false; rows.splice(i, 1); return true; },
    active: async (today) => rows.filter((a) => a.day >= today),
    checked: async (id, price) => { rows.find((a) => a.id === id).lastPrice = price; },
    scanned: async (ids) => { for (const id of ids) rows.find((a) => a.id === id).lastScanAt = new Date(`${TODAY}T10:00:00Z`).toISOString(); },
    notified: async (id, price) => { rows.find((a) => a.id === id).notifiedPrice = price; },
  };
}

test("an alert needs real airports, a day within a year, a price and a known schedule", () => {
  assert.deepEqual(validateAlert({ from: "krk", to: "bgy", day: "2026-12-01", back: "2026-12-08", maxPrice: "199,50", everyHours: 12, airline: "wizz" }, TODAY),
    { from: "KRK", to: "BGY", day: "2026-12-01", back: "2026-12-08", outTime: "", backTime: "", backFrom: "", backTo: "", backAirline: "", airline: "WIZZ", maxPrice: 199.5, everyHours: 12, label: "" });
  assert.throws(() => validateAlert({ from: "KRK", to: "BGY", day: "2027-12-01", maxPrice: 100, everyHours: 12 }, TODAY), /roku/);
  assert.throws(() => validateAlert({ from: "KRK", to: "BGY", day: "2026-12-01", maxPrice: 100, everyHours: 5 }, TODAY), /często/);
  assert.throws(() => validateAlert({ from: "KRK", to: "BGY", day: "2026-12-01", back: "2026-11-30", maxPrice: 100, everyHours: 12 }, TODAY), /powrotu/);
});

test("a due alert asks the tracker about its days, and the user is emailed once when the price reaches the limit", async () => {
  let prices = { "KRK|BGY|2026-12-01": 150, "BGY|KRK|2026-12-08": 120 };
  const flights = {
    cheapest: ({ from, to, day }) => (prices[`${from}|${to}|${day}`] ? { pricePln: prices[`${from}|${to}|${day}`], departure: `${day}T06:20`, priceType: "exact" } : null),
    pairsFor: ({ from, to, airlines }) => [{ from, to, airlines: airlines.length ? airlines : ["RYANAIR", "WIZZ"] }],
  };
  const runs = [];
  const collector = { status: () => ({ running: false }), request: (run) => { runs.push(run); return "started"; } };
  const sent = [];
  const db = memoryDb([{ id: "a1", userId: "u1", email: "rider@example.invalid", from: "KRK", to: "BGY", day: "2026-12-01", back: "2026-12-08", airline: "", maxPrice: 250, everyHours: 12 }]);
  const alerts = createPriceAlerts({ db, flights, collector, sendEmail: async (m) => sent.push(m), now: () => new Date(`${TODAY}T10:00:00Z`) });

  const first = await alerts.tick();
  assert.deepEqual([first.checked, first.notified, first.scanned], [1, 0, 1]); // 270 zł is above the limit
  assert.equal(db.rows[0].lastPrice, 270);
  assert.deepEqual(runs[0].jobs.map((j) => [j.pairs[0].from, j.pairs[0].to, j.start]), [["KRK", "BGY", "2026-12-01"], ["BGY", "KRK", "2026-12-08"]]);

  prices = { "KRK|BGY|2026-12-01": 99, "BGY|KRK|2026-12-08": 120 };
  const second = await alerts.tick();
  assert.deepEqual([second.notified, second.scanned], [1, 0]); // checked again within 12 hours: no new scan
  assert.match(sent[0].subject, /^Cena na celu: KRK → BGY 219 zł/);
  assert.match(sent[0].text, /Twój limit: 250 zł/);
  assert.match(sent[0].html, />219 zł</);
  assert.match(sent[0].html, /href="[^"]+\/favourites"/);
  assert.equal((await alerts.tick()).notified, 0); // the same price is not sent twice
  prices["KRK|BGY|2026-12-01"] = 80;
  assert.equal((await alerts.tick()).notified, 1); // a lower one is
});

test("signed-in users list, add and remove their own alerts", async (t) => {
  const flights = { cheapest: () => ({ pricePln: 120, priceType: "list", airline: "WIZZ", collectedAt: new Date("2026-11-28T06:00:00Z") }), pairsFor: () => [] };
  const alerts = createPriceAlerts({ db: memoryDb(), flights, now: () => new Date() });
  const server = createServer({
    database: {},
    auth: { resolveSession: async (token) => (token === "rider" ? { id: "u1", email: "rider@example.invalid" } : null) },
    alerts,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { "Content-Type": "application/json", Origin: base, Cookie: "rzbus_session=rider" };
  const day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const created = await fetch(`${base}/api/alerts`, { method: "POST", headers, body: JSON.stringify({ from: "KTW", to: "BCN", day, maxPrice: 150, everyHours: 24 }) });
  assert.equal(created.status, 201);
  const { alert } = await created.json();
  assert.deepEqual([alert.currentPrice, alert.reached], [120, true]);
  // today's price comes with the airline that sells it and when it was read, for the ticket link in the dialog
  assert.deepEqual([alert.priceAirline, alert.priceCheckedAt], ["WIZZ", "2026-11-28T06:00:00.000Z"]);
  const bad = await fetch(`${base}/api/alerts`, { method: "POST", headers, body: JSON.stringify({ from: "KTW", to: "BCN", day, maxPrice: 0, everyHours: 24 }) });
  assert.equal(bad.status, 400);
  const list = await (await fetch(`${base}/api/alerts`, { headers })).json();
  assert.equal(list.alerts.length, 1);
  assert.equal((await fetch(`${base}/api/alerts/${alert.id}`, { method: "DELETE", headers })).status, 204);
  assert.equal((await fetch(`${base}/api/alerts`, { headers: { Origin: base } })).status, 401);
});

test("a reached alert is also sent as a push, and a push alone counts as the user being told", async () => {
  const flights = { cheapest: () => ({ pricePln: 99, departure: "2026-12-01T06:20", priceType: "exact" }), pairsFor: () => [] };
  const pushed = [];
  const db = memoryDb([{ id: "a1", userId: "u1", email: "", from: "KRK", to: "BGY", day: "2026-12-01", back: "", airline: "", maxPrice: 150, everyHours: 12 }]);
  const alerts = createPriceAlerts({ db, flights, sendPush: async (alert, price) => { pushed.push([alert.id, price]); return { sent: 1 }; }, now: () => new Date(`${TODAY}T10:00:00Z`) });
  assert.equal((await alerts.tick()).notified, 1);
  assert.deepEqual(pushed, [["a1", 99]]);
  assert.equal(db.rows[0].notifiedPrice, 99);
  assert.equal((await alerts.tick()).notified, 0);
});

test("an alert's limit and schedule can be changed; a new limit can notify again", async () => {
  const flights = { cheapest: () => ({ pricePln: 300, departure: "2026-12-01T06:20", priceType: "exact" }), pairsFor: () => [] };
  const db = memoryDb([{ id: "00000000-0000-0000-0000-0000000000a1", userId: "u1", email: "", from: "KRK", to: "BGY", day: "2026-12-01", back: "", airline: "", maxPrice: 250, everyHours: 12, label: "Kraków → Bergamo", notifiedPrice: 240 }]);
  db.update = async (userId, id, change) => { const row = db.rows.find((a) => a.userId === userId && a.id === id); if (!row) return null; if (row.maxPrice !== change.maxPrice) row.notifiedPrice = null; Object.assign(row, change); return row; };
  const alerts = createPriceAlerts({ db, flights, now: () => new Date(`${TODAY}T10:00:00Z`) });
  const saved = await alerts.update("u1", "00000000-0000-0000-0000-0000000000A1", { maxPrice: "320", everyHours: 24 });
  assert.equal(saved.maxPrice, 320);
  assert.equal(saved.everyHours, 24);
  assert.equal(saved.label, "Kraków → Bergamo");
  assert.equal(saved.reached, true);
  assert.equal(db.rows[0].notifiedPrice, null);
  await assert.rejects(alerts.update("u1", "00000000-0000-0000-0000-0000000000a1", { maxPrice: 0 }), /1 do 100 000/);
  await assert.rejects(alerts.update("u2", "00000000-0000-0000-0000-0000000000a1", { maxPrice: 100 }), /Nie znaleziono/);
});

test("a due alert asks the airlines' own price lookups for its days, without the browser tracker", async () => {
  const flights = { cheapest: () => null, pairsFor: () => [] };
  const asked = { RYANAIR: [], WIZZ: [] };
  const lookup = (name, answer) => ({ fillRange: (legs) => { asked[name].push(legs); return answer; } });
  // The tracker is not installed in production (no FLIGHT_TRACKER_DIR): it must not stop the alert.
  const collector = { status: () => ({ available: false, running: false }), request: () => { throw new Error("tracker must not be used"); } };
  const db = memoryDb([
    { id: "r1", userId: "u1", from: "KRK", to: "CIA", day: "2027-04-07", back: "2027-04-11", airline: "RYANAIR", maxPrice: 427, everyHours: 6 },
    { id: "w1", userId: "u1", from: "KTW", to: "BGY", day: "2027-05-01", back: null, airline: "", maxPrice: 200, everyHours: 6 },
  ]);
  let clock = new Date(`${TODAY}T10:00:00Z`);
  const alerts = createPriceAlerts({ db, flights, collector, sources: { RYANAIR: lookup("RYANAIR", "started"), WIZZ: lookup("WIZZ", "fresh") }, now: () => clock });
  const first = await alerts.tick();
  assert.equal(first.scanned, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(asked.RYANAIR[0])), [{ from: "KRK", to: "CIA", start: "2027-04-07", end: "2027-04-07" }, { from: "CIA", to: "KRK", start: "2027-04-11", end: "2027-04-11" }]);
  assert.equal(asked.WIZZ.length, 1, "an alert for any airline asks both; a Ryanair alert only Ryanair");
  assert.ok(db.rows.every((a) => a.lastScanAt));
  clock = new Date(`${TODAY}T13:00:00Z`);
  assert.equal((await alerts.tick()).scanned, 0, "not again before 6 hours");
  db.rows.forEach((a) => { a.lastScanAt = new Date(`${TODAY}T03:00:00Z`).toISOString(); });
  clock = new Date(`${TODAY}T09:30:00Z`);
  assert.equal((await alerts.tick()).scanned, 2, "again after 6 hours");
  // A lookup that cannot answer now (paused or switched off) leaves the alert due for the next tick.
  const db2 = memoryDb([{ id: "r2", userId: "u1", from: "KRK", to: "CIA", day: "2027-04-07", back: null, airline: "RYANAIR", maxPrice: 427, everyHours: 6 }]);
  const off = createPriceAlerts({ db: db2, flights, sources: { RYANAIR: lookup("RYANAIR", "unavailable") }, now: () => clock });
  assert.equal((await off.tick()).scanned, 0);
  assert.equal(db2.rows[0].lastScanAt, null);
});

test("an airline that gave no answer is asked again after ten minutes, not at every tick", async () => {
  let clock = new Date(`${TODAY}T10:00:00Z`), asked = 0, answer = "unavailable";
  const db = memoryDb([{ id: "r1", userId: "u1", from: "KRK", to: "STN", day: "2027-01-13", back: null, airline: "RYANAIR", maxPrice: 500, everyHours: 3 }]);
  const alerts = createPriceAlerts({ db, flights: { cheapest: () => null, pairsFor: () => [] }, sources: { RYANAIR: { fillRange: () => { asked += 1; return answer; } } }, now: () => clock });
  await alerts.tick();
  clock = new Date(`${TODAY}T10:02:00Z`);
  await alerts.tick();
  assert.equal(asked, 1);
  answer = "started";
  clock = new Date(`${TODAY}T10:10:00Z`);
  assert.equal((await alerts.tick()).scanned, 1);
  assert.equal(asked, 2);
});

test("checks start within two minutes of their time and an open page reads the prices again", () => {
  const read = (file) => require("node:fs").readFileSync(require("node:path").join(__dirname, "..", file), "utf8");
  assert.match(read("src/price-alerts.js"), /const TICK_MS = 2 \* 60 \* 1000;/);
  assert.match(read("assets/app.js"), /setInterval\(\(\)=>\{ if\(S\.sub==='ulubione'\) refreshAlerts\(110000\); \}, 30000\);/);
});

test("an alert remembers its starting price and the trail of price changes", async () => {
  let price = 517;
  const flights = { cheapest: ({ from }) => ({ pricePln: from === "KRK" ? price - 200 : 200, departure: "2027-04-07T13:40", priceType: "exact" }), pairsFor: () => [] };
  const db = memoryDb();
  const trail = [];
  db.checked = async (id, p) => { const row = db.rows.find((a) => a.id === id); row.lastPrice = p; if (row.firstPrice == null && p != null) row.firstPrice = p; trail.push({ id, price: p, at: `${TODAY}T10:00:00.000Z` }); };
  db.history = async (ids) => new Map(ids.map((id) => [id, trail.filter((x) => x.id === id).map(({ price: p, at }) => ({ price: p, at }))]));
  const alerts = createPriceAlerts({ db, flights, now: () => new Date(`${TODAY}T10:00:00Z`) });
  const made = await alerts.create("u1", { from: "KRK", to: "CIA", day: "2027-04-07", back: "2027-04-11", maxPrice: 427, everyHours: 6, airline: "RYANAIR" });
  assert.equal(made.firstPrice, 517, "the price on the day the alert is set");
  assert.equal(made.history.length, 1);
  price = 489;
  await alerts.tick();
  price = 489;
  await alerts.tick(); // same price: no new point
  const [listed] = await alerts.list("u1");
  assert.equal(listed.firstPrice, 517);
  assert.equal(listed.currentPrice, 489);
  assert.deepEqual(listed.history.map((x) => x.price), [517, 489]);
});

test("the app shows the starting price, the change and a small chart of price changes", () => {
  const app = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "assets/app.js"), "utf8");
  assert.match(app, /function alertDelta\(a, price\)/);
  assert.match(app, /L2\('Cena początkowa','Starting price'\)/);
  assert.match(app, /function alertSpark\(a\)/);
  assert.match(app, /L2\(`od ustawienia \$\{signed\(F\.sinceStart\)\}`,`since set \$\{signed\(F\.sinceStart\)\}`\)/, "the alert card shows the change since the alert was set");
  const schema = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "database/schema.sql"), "utf8");
  assert.match(schema, /ALTER TABLE dbo\.PriceAlert ADD first_price_pln DECIMAL\(10,2\) NULL, first_price_at DATETIME2\(0\) NULL;/);
  assert.match(schema, /CREATE TABLE dbo\.PriceAlertPrice/);
  assert.match(schema, /REFERENCES dbo\.PriceAlert \(alert_id\) ON DELETE CASCADE/);
});

test("an alert for a chosen flight follows that departure, not the day's cheapest ticket", async () => {
  const { createFlightStore } = require("../src/flights");
  const store = createFlightStore({ database: { readFares: async () => [], replaceFares: async () => {} }, now: () => new Date("2026-12-22T19:00:00Z") });
  const row = (from, to, departure, pricePln, priceType = "exact") => ({ airline: "RYANAIR", from, to, day: departure.slice(0, 10), departure, price: pricePln, currency: "PLN", pricePln, priceType, source: "ryanair.api.time", collectedAt: "2026-12-22T18:00:00Z" });
  await store.mergeRows([row("KRK", "STN", "2027-01-13T06:00", 99), row("KRK", "STN", "2027-01-13T17:35", 280), row("STN", "KRK", "2027-01-15T06:30", 89), row("STN", "KRK", "2027-01-15T13:30", 89, "list")]);
  assert.equal(store.cheapest({ from: "KRK", to: "STN", day: "2027-01-13" }).pricePln, 99);
  assert.equal(store.cheapest({ from: "KRK", to: "STN", day: "2027-01-13", time: "17:35" }).pricePln, 280);
  assert.equal(store.cheapest({ from: "STN", to: "KRK", day: "2027-01-15", time: "13:30" }), null, "a timetable row's price is the day's lowest, not this flight's");

  const sent = [], asked = [];
  const db = memoryDb([{ id: "a1", userId: "u1", email: "rider@example.invalid", from: "KRK", to: "STN", day: "2027-01-13", back: "2027-01-15", outTime: "17:35", backTime: "13:30", airline: "RYANAIR", maxPrice: 400, everyHours: 6 }]);
  const RYANAIR = { fillRange: () => { throw new Error("the day's lookup prices only the cheapest flight"); },
    priceForTime: async (leg) => { asked.push(leg); if (leg.from === "STN") await store.mergeRows([row("STN", "KRK", "2027-01-15T13:30", 250)], { departures: true }); return { found: 1 }; } };
  let clock = new Date("2026-12-22T19:00:00Z");
  const alerts = createPriceAlerts({ db, flights: store, sources: { RYANAIR }, sendEmail: async (m) => sent.push(m), now: () => clock });
  assert.deepEqual((({ notified, scanned }) => [notified, scanned])(await alerts.tick()), [0, 1]);
  assert.deepEqual(asked, [{ from: "KRK", to: "STN", time: "2027-01-13T17:35" }, { from: "STN", to: "KRK", time: "2027-01-15T13:30" }]);
  assert.equal((await alerts.tick()).notified, 0, "280 + 250 is above 400, although the day's cheapest pair costs 188");
  assert.equal(db.rows[0].lastPrice, 530);
  await store.mergeRows([row("KRK", "STN", "2027-01-13T17:35", 140)], { departures: true });
  assert.equal((await alerts.tick()).notified, 1);
  assert.match(sent[0].subject, /390 zł/);
});

test("an older alert can take over the times of the saved trip's flights and starts afresh", async () => {
  const id = "00000000-0000-0000-0000-0000000000a1", retimed = [];
  const db = memoryDb([{ id, userId: "u1", from: "KRK", to: "STN", day: "2026-12-01", back: null, airline: "RYANAIR", maxPrice: 250, everyHours: 12, label: "", notifiedPrice: 99 }]);
  db.retime = async (userId, alertId, x) => { retimed.push([userId, alertId]); Object.assign(db.rows[0], { outTime: x.outTime, backTime: x.backTime, airline: x.airline, notifiedPrice: null }); return true; };
  db.update = async (userId, alertId, change) => Object.assign(db.rows[0], change);
  const alerts = createPriceAlerts({ db, flights: { cheapest: ({ time }) => ({ pricePln: time ? 300 : 99 }), pairsFor: () => [] }, now: () => new Date(`${TODAY}T10:00:00Z`) });
  const saved = await alerts.update("u1", id, { outTime: "17:35" });
  assert.deepEqual([saved.outTime, saved.currentPrice, saved.reached, retimed.length], ["17:35", 300, false, 1]);
  await alerts.update("u1", id, { maxPrice: 320 });
  assert.equal(retimed.length, 1, "a new limit alone keeps the history");
  await assert.rejects(alerts.update("u1", id, { outTime: "25:00" }), /godzina/);
});

test("before the database update an alert is still saved, without the times", async () => {
  const { createAlertDatabase } = require("../src/price-alerts");
  const queries = [];
  const pool = { request: () => ({ input() { return this; }, query: async (text) => { queries.push(text); if (/depart_time/.test(text)) throw new Error("Invalid column name 'depart_time'."); return { recordset: [{ alert_id: "A1", from_airport: "KRK", to_airport: "STN", depart_day: "2027-01-13", max_price_pln: 100, every_hours: 12 }] }; } }) };
  const db = createAlertDatabase(pool);
  const made = await db.create("u1", { from: "KRK", to: "STN", day: "2027-01-13", back: null, outTime: "17:35", backTime: "", airline: "RYANAIR", maxPrice: 100, everyHours: 12, label: "" });
  assert.deepEqual([queries.length, made.outTime], [2, ""]);
  assert.equal(await db.retime("u1", "a1", { outTime: "17:35" }), false);
});

test("the notices panel shows one short message for a reached price, without the chart", () => {
  const app = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "assets/app.js"), "utf8");
  const fn = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}\n", app.indexOf(`function ${name}(`)));
  assert.match(fn("myAlertsHtml"), /hit\.map\(alertNote\)/);
  assert.doesNotMatch(fn("alertNote") + fn("renderAlertToday"), /alertSpark/);
});
