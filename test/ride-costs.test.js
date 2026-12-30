"use strict";
// Budżet: the airport transfer and local transport. Known fares win; the Podavo agent only fills in unit prices.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRideCostsAi } = require("../src/ride-costs-ai");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const PVW = (() => { const c = { Intl }; c.window = c; vm.runInNewContext(read("assets/app.tripdash.js"), c); return c.PVW; })();
const t = (pl) => pl;

const llm = (answer, seen = []) => ({ enabled: () => true, askJson: async (ask) => { seen.push(JSON.parse(ask.user)); return answer; } });
const toPln = async (v, c) => ({ GBP: v * 5, PLN: v })[c] ?? null;
const body = { airport: { code: "stn", city: "Londyn" }, stay: { name: "Hilton", lat: 51.5, lon: -0.17 }, chosen: { name: "Stansted Express", kind: "train" } };

test("the agent gives unit prices in local currency; the server converts them and keeps the answer", async () => {
  const seen = [], ai = createRideCostsAi({ llm: llm({ transfer: { name: "Stansted Express", amount: 20, currency: "GBP", per: "person", note: "" }, local: { name: "Dzienny limit", amount: 8.9, currency: "gbp", note: "strefy 1-2" } }, seen), toPln });
  const r = await ai.estimate("u", body);
  assert.deepEqual(r.transfer, { name: "Stansted Express", pln: 100, per: "person", note: "" });
  assert.equal(r.local.pln, 44.5);
  assert.equal(seen[0].airport.code, "STN"); assert.equal(seen[0].chosenRide.name, "Stansted Express");
  assert.equal((await ai.estimate("u", body)).cached, true); assert.equal(seen.length, 1);
});

test("unknown, absurd or unconvertible prices stay unknown, and an empty answer is not kept", async () => {
  const seen = [], one = (transfer, local) => createRideCostsAi({ llm: llm({ transfer, local }, seen), toPln });
  const p = (amount, currency = "GBP") => ({ name: "x", amount, currency, per: "person", note: "" });
  assert.equal((await one(p(null), p(0)).estimate("u", body)).local.pln, 0, "free transport is a price");
  const none = one(p(99999), p(5, "XXX")), r = await none.estimate("u", body);
  assert.equal(r.transfer, null); assert.equal(r.local, null);
  seen.length = 0; await none.estimate("u", body); assert.equal(seen.length, 1, "asked again");
  await assert.rejects(none.estimate("u", { airport: { code: "?" } }), /lotniska/);
  await assert.rejects(createRideCostsAi({ llm: { enabled: () => false }, toPln }).estimate("u", body), { status: 503 });
});

test("days with local transport", () => {
  const d = (arr, dep, arrDay = "2027-01-13", backDay = "2027-01-15") => PVW.localDays({ arrDay, arr, backDay, dep });
  assert.equal(d("17:35", "21:25"), 3); assert.equal(d("22:10", "21:25"), 2); assert.equal(d("22:10", "06:15"), 1);
  assert.equal(d("22:10", "06:15", "2027-01-13", "2027-01-14"), 1, "never less than a day");
  assert.equal(PVW.localDays({}), 0);
});

const T = { out: { to: "STN", day: "2027-01-13", arrDay: "2027-01-13", arr: "17:35" }, ret: { day: "2027-01-15", dep: "21:25" }, hotel: { name: "Hilton" }, xfer: { name: "Stansted Express", kind: "train" } };
const rows = (x, o = {}) => JSON.parse(JSON.stringify(PVW.rideRows({ ...T, ...x }, { people: 3, open: true, ...o }, t)));

test("cost rows: known fare first, then the estimate; people, days and both ways are multiplied by the app", () => {
  const rides = { key: PVW.rideKey(T), airport: "STN", transfer: { name: "Pociąg", pln: 100, per: "person" }, local: { name: "Dzienny limit", pln: 44.5 } };
  const [a, b, l] = rows({ rides });
  assert.equal(a.group, "Transfer z lotniska"); assert.equal(a.value, 300); assert.match(a.note, /^3 × 100 zł · szacunek AI$/); assert.equal(a.hint, "w jedną stronę");
  assert.equal(b.group, "Transfer na lotnisko"); assert.equal(b.value, 300); assert.match(b.label, /^Na lotnisko STN: Stansted Express$/);
  assert.equal(l.group, "Komunikacja na miejscu"); assert.equal(l.value, 401); assert.equal(l.hint, "3 dni, 3 osoby");
  assert.equal(rows({ rides, xfer: { ...T.xfer, pln: 90 } })[0].value, 270, "a known fare wins");
  assert.equal(rows({ rides: { ...rides, transfer: { name: "Taxi", pln: 500, per: "vehicle" } } }, { people: 5 })[0].value, 1000, "two cabs, one way");
  assert.equal(rows({ rides, xfer: { name: "Autobus", kind: "bus" } })[0].value, null, "another ride: the old estimate does not count");
  assert.equal(rows({ rides, out: { ...T.out, to: "LTN" } })[2].value, null, "another city");
  assert.equal(rows({}, { old: { group: "Lotnisko ↔ centrum", label: "Stansted Express", value: 321 } })[0].value, 321, "the planner's saved price");
  assert.deepEqual(rows({}, { old: { group: "Lotnisko ↔ centrum (tam i z powrotem)", label: "Stansted Express", value: 321 } }).slice(0, 2).map((r) => r.value), [160.5, 160.5], "a saved price for both ways is split");
  assert.equal(rows({ ret: null })[1].group, "Komunikacja na miejscu", "one way: no ride back");
  assert.equal(rows({ xfer: { skip: true } })[0].value, 0);
  assert.deepEqual(rows({}).map((r) => r.value), [null, null, null], "unknown prices are visible, not zero");
  assert.equal(rows({ xfer: null }, { open: false }).length, 0, "an old trip gets no empty rows");
});

test("prices are asked for only by the button, and the endpoint goes through the Zapytaj agent", () => {
  const app = read("assets/app.js"), server = read("src/server.js");
  assert.match(server, /rideCostsAi: createRideCostsAi\(\{ llm: aiAgents\.wrap\(llm, "ask"\), toPln: createRates\(\) \}\)/);
  assert.equal(app.split("rideCostsAsk(").length - 1, 2, "the function and the button's click");
  assert.match(app, /closest\?\.\('\[data-ride-costs\]'\)/);
});

test("Dokumenty: every section has its own icon and count", () => {
  const html = PVW.docsPackHtml({ docs: [], pack: [{ n: "Ubrania", i: [{ t: "a", d: 1 }, { t: "b" }] }, { n: "Electronics", i: [] }, { n: "Higiena i zdrowie", i: [] }, { n: "Moje", i: [] }] }, { edit: true }, t);
  for (const i of ["file-lines", "suitcase-rolling", "shirt", "plug", "pump-soap", "box-open"]) assert.match(html, new RegExp(`tw-secic[^>]*><i class="fa-solid fa-${i}`), i);
  assert.match(html, /Ubrania<\/span><span class="tw-psub-c">1 z 2<\/span>/);
});
