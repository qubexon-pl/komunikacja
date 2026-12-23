"use strict";
// A price alert whose flight has no price says that it was checked, which leg is missing and what else flies that day.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createPriceAlerts } = require("../src/price-alerts");

const row = { id: "a1", userId: "u1", from: "KRK", to: "BOJ", day: "2027-05-19", back: "2027-05-23", outTime: "06:25", backTime: "14:05", airline: "RYANAIR", maxPrice: 350, everyHours: 6, lastPrice: null, lastScanAt: null, notifiedPrice: null };
const db = (r) => ({ list: async () => [r], active: async () => [r], checked: async () => {}, scanned: async () => { r.lastScanAt = "2026-12-23T05:44:00.000Z"; }, notified: async () => {} });
const fare = (pricePln, departure) => ({ pricePln, departure, airline: "RYANAIR", priceType: "exact", collectedAt: "2026-12-23T05:44:00Z" });

test("the checker reads the whole day when the followed flight is not sold; the list explains each leg", async () => {
  const r = { ...row }, days = [];
  const flights = { pairsFor: () => [], cheapest: ({ from, time }) => (from === "KRK" ? fare(180, "2027-05-19T06:25") : time ? null : fare(210, "2027-05-23T14:40")) };
  const source = { priceForTime: async ({ from }) => (from === "KRK" ? { found: 1 } : { found: 0, unsold: true }), fillRange: (legs) => { days.push(...legs); return "started"; } };
  const alerts = createPriceAlerts({ db: db(r), flights, sources: { RYANAIR: source }, now: () => new Date("2026-12-23T05:44:00Z") });
  await alerts.tick();
  assert.deepEqual(days, [{ from: "BOJ", to: "KRK", start: "2027-05-23", end: "2027-05-23" }], "only the missing leg's day");
  const [a] = await alerts.list("u1");
  assert.equal(a.currentPrice, null);
  assert.deepEqual(a.legs, [{ leg: "out", day: "2027-05-19", time: "06:25", price: 180, other: null }, { leg: "back", day: "2027-05-23", time: "14:05", price: null, other: { time: "14:40", price: 210 } }]);
});

test("an alert with a price carries no leg details", async () => {
  const flights = { pairsFor: () => [], cheapest: ({ day }) => fare(100, `${day}T06:25`) };
  const [a] = await createPriceAlerts({ db: db({ ...row }), flights }).list("u1");
  assert.equal(a.currentPrice, 200); assert.equal(a.legs, undefined);
});

test("the card names the missing flight, in both languages, and only after a check", () => {
  const app = fs.readFileSync(path.join(__dirname, "../assets/app.js"), "utf8");
  const src = app.slice(app.indexOf("function alertLegsHtml("), app.indexOf("function alertCard("));
  const html = (a, en) => vm.runInNewContext(`${src};alertLegsHtml(a)`, { a, L2: (p, e) => (en ? e : p), esc: String, fmtDay: (d) => d.slice(8) + "." + d.slice(5, 7) });
  const a = { currentPrice: null, lastScanAt: "x", legs: [{ leg: "out", day: "2027-05-19", time: "06:25", price: 180, other: null }, { leg: "back", day: "2027-05-23", time: "14:05", price: null, other: { time: "14:40", price: 210 } }] };
  assert.match(html(a), /Wylot 19\.05 06:25:<\/b> 180 zł/);
  assert.match(html(a), /Powrót 23\.05 14:05:<\/b> przewoźnik nie podaje ceny; tego dnia jest lot o 14:40 za 210 zł/);
  assert.match(html(a, true), /Return 23\.05 14:05:<\/b> no price from the airline; there is a flight at 14:40/);
  assert.equal(html({ ...a, lastScanAt: null }), "");
  assert.equal(html({ ...a, currentPrice: 390 }), "");
});
