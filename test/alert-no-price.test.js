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
  const src = app.slice(app.indexOf("function alertFollow(a)"), app.indexOf("function alertCard("));
  const html = (a, en) => vm.runInNewContext(`${src};alertLegsHtml(a)`, { a, L2: (p, e) => (en ? e : p), esc: String, fmtDay: (d) => d.slice(8) + "." + d.slice(5, 7) });
  const a = { currentPrice: null, lastScanAt: "x", legs: [{ leg: "out", day: "2027-05-19", time: "06:25", price: 180, other: null }, { leg: "back", day: "2027-05-23", time: "14:05", price: null, other: { time: "14:40", price: 210 } }] };
  assert.match(html(a), /Wylot 19\.05 06:25:<\/b> 180 zł/);
  assert.match(html(a), /Powrót 23\.05 14:05:<\/b> przewoźnik nie podaje ceny; tego dnia jest lot o 14:40 za 210 zł/);
  assert.match(html(a, true), /Return 23\.05 14:05:<\/b> no price from the airline; there is a flight at 14:40/);
  assert.equal(html({ ...a, lastScanAt: null }), "");
  assert.equal(html({ ...a, currentPrice: 390 }), "");
});

test("the card offers to follow the moved flight, with the total for all flights", () => {
  const app = fs.readFileSync(path.join(__dirname, "../assets/app.js"), "utf8");
  const src = app.slice(app.indexOf("function alertFollow(a)"), app.indexOf("function alertCard("));
  const run = (a, code) => vm.runInNewContext(`${src};${code}`, { a, L2: (p) => p, esc: String, fmtDay: String });
  const out = { leg: "out", day: "2027-05-19", time: "06:25", price: null, other: { time: "11:40", price: 223.31 } }, back = { leg: "back", day: "2027-05-23", time: "14:05", price: 177, other: null };
  const a = { id: "a1", back: "2027-05-23", currentPrice: null, lastScanAt: "x", legs: [out, back] };
  assert.deepEqual(JSON.parse(JSON.stringify(run(a, "alertFollow(a)"))), { outTime: "11:40", backTime: "14:05", times: ["11:40"], total: 400 });
  assert.match(run(a, "alertLegsHtml(a)"), /data-alert-follow="a1"[\s\S]*Śledź lot o 11:40<\/span> <small>razem 400 zł/);
  assert.equal(run({ ...a, legs: [out, { ...back, price: null }] }, "alertFollow(a)"), null, "one flight still unknown: nothing to follow");
  assert.equal(run({ ...a, currentPrice: 400 }, "alertFollow(a)"), null);
  assert.doesNotMatch(run({ ...a, legs: [out, { ...back, price: null }] }, "alertLegsHtml(a)"), /data-alert-follow/);
});

test("following the moved flight gives the alert its price at once", async () => {
  const r = { ...row, id: "00000000-0000-0000-0000-000000000001", outTime: "06:25" };
  const flights = { pairsFor: () => [], cheapest: ({ from, time }) => (from === "BOJ" ? fare(177, "2027-05-23T14:05") : !time || time === "11:40" ? fare(223.31, "2027-05-19T11:40") : null) };
  const store = { ...db(r), retime: async (u, id, x) => { Object.assign(r, x); return true; }, update: async () => ({ ...r }) };
  const alerts = createPriceAlerts({ db: store, flights, now: () => new Date("2026-12-23T10:33:00Z") });
  assert.equal((await alerts.list("u1"))[0].legs[0].other.time, "11:40");
  const saved = await alerts.update("u1", r.id, { outTime: "11:40", backTime: "14:05" });
  assert.equal(saved.outTime, "11:40"); assert.equal(saved.currentPrice, 400.31); assert.equal(saved.reached, false);
});
