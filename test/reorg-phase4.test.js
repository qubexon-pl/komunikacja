"use strict";

// Reorganization phase 4 (Kierunki, pages/Kierunki): one filter card, summary line with Lista / Mapa, cards priced with
// the transfer using the same price function as Planuj, sorted by that price (the server ranks by totalPln).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("filters: Szukaj, Kiedy, Pobyt and Lotniska w promieniu in one card; the change listener follows them", () => {
  const html = read("index.html"), app = read("assets/app.js");
  const card = html.slice(html.indexOf('<div class="rf-filter" id="discFilters">'), html.indexOf('<div class="rf-sumrow">'));
  for (const id of ['id="exploreSearch"', 'id="discWhen"', 'id="discNights"', 'id="discRadius"']) assert.ok(card.includes(id), id);
  assert.match(html, /<div class="rf-sumrow"><p class="rf-sum" id="discSum"><\/p>\s*<div class="disc-modes"/);
  assert.match(app, /document\.getElementById\('discFilters'\)\.addEventListener\('change'/);
  assert.match(app, /Od najniższej ceny z dojazdem · \$\{back\?'w obie strony':'w jedną stronę'\}, 1 osoba/);
  assert.match(read("src/flights.js"), /sort\(\(x, y\) => x\.totalPln - y\.totalPln/, "sorted by the total with the transfer");
});

test("Planuj and Kierunki show the same price for the same flight", () => {
  const ctx = {}; ctx.window = ctx;
  vm.runInNewContext(read("assets/app.home.js"), ctx); vm.runInNewContext(read("assets/app.discover.js"), ctx);
  const d = { city: "Londyn Stansted", country: "Wielka Brytania", code: "STN", flightPln: 67, groundPln: 122, totalPln: 189, outbound: { from: "KSC", to: "STN", day: "2027-01-17", departure: "2027-01-17T22:05", airline: "RYANAIR" } };
  const t = (pl) => pl;
  const card = ctx.PVD.card(d, { t }), home = ctx.PVH.home({ near: { destinations: [d] }, weekend: null, trips: [], recent: [] }, { t });
  assert.match(card, /ok\. 189 zł/); assert.match(home, /ok\. 189 zł/);
  assert.match(card, /Bilet 67 zł \+ dojazd ok\. 122 zł/); assert.match(home, /bilet 67 zł \+ dojazd 122 zł/);
});
