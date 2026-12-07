"use strict";

// Stage 6: packing list and documents — suggestions from the trip's facts (no AI), merging without losing anything,
// counting, the sheet, and "Co dalej?" before departure and on the return day.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { URLSearchParams, encodeURIComponent }; vm.runInNewContext(read("assets/app.dashboard.js"), ctx); return ctx.PVD; }
const t = (pl) => pl;
const texts = (p) => [...p.pack.flatMap((g) => g.i), ...p.docs].map((x) => x.t);

test("suggestions follow the trip: EU or not, plane, sea, plugs, car, length, group", () => {
  const PVD = load();
  const hr = texts(PVD.prepDefaults({ plane: true, country: "Chorwacja", nights: 6, coast: true, people: 3 }, t));
  assert.ok(hr.includes("Dowód osobisty lub paszport"));
  assert.ok(hr.includes("Karta EKUZ"));
  assert.ok(hr.includes("Karty pokładowe / odprawa online"));
  assert.ok(hr.includes("Strój kąpielowy, ręcznik plażowy"));
  assert.ok(hr.includes("Płyny do 100 ml w woreczku"));
  assert.ok(hr.includes("Pranie: mały proszek / woreczek"));
  assert.ok(hr.includes("Trochę gotówki w lokalnej walucie"));
  const uk = texts(PVD.prepDefaults({ plane: true, country: "Wielka Brytania" }, t));
  assert.ok(uk.includes("Paszport (sprawdź ważność i wizę)"));
  assert.ok(uk.includes("Przejściówka do gniazdek (typ G)"));
  const home = texts(PVD.prepDefaults({ country: "Polska", car: true }, t));
  assert.ok(home.includes("Prawo jazdy i dokumenty auta"));
  assert.ok(!home.includes("Trochę gotówki w lokalnej walucie"));
  assert.ok(!home.includes("Płyny do 100 ml w woreczku"));
});

test("adding suggestions again keeps what was ticked and added, and never removes", () => {
  const PVD = load();
  const def = PVD.prepDefaults({ plane: true, country: "Chorwacja" }, t);
  const mine = JSON.parse(JSON.stringify(def));
  mine.pack[0].i[0].d = 1;
  mine.pack[0].i.push({ t: "Kapelusz", d: 0 });
  mine.docs = mine.docs.filter((x) => x.t !== "Karta EKUZ");
  const merged = PVD.prepMerge(mine, def);
  assert.equal(merged.pack[0].i[0].d, 1);
  assert.ok(merged.pack[0].i.some((x) => x.t === "Kapelusz"));
  assert.ok(merged.docs.some((x) => x.t === "Karta EKUZ"));
  const c = PVD.prepCount(merged);
  assert.equal(c.done, 1);
  assert.equal(c.total, texts(merged).length);
});

test("the sheet has packing and documents tabs, ticks, add and remove, and a privacy note", () => {
  const PVD = load();
  const prep = PVD.prepDefaults({ plane: true, country: "Chorwacja" }, t);
  const pack = PVD.prepHtml(prep, { tab: "pack", t });
  assert.match(pack, /data-prep-toggle="p:0:0"/);
  assert.match(pack, /data-prep-add="p:0"/);
  assert.match(pack, /data-prep-del="p:1:0"/);
  assert.match(pack, /data-prep-suggest/);
  const docs = PVD.prepHtml(prep, { tab: "docs", t });
  assert.match(docs, /data-prep-add="docs"/);
  assert.match(docs, /Nie wpisuj tu numerów dokumentów/);
});

test("Co dalej?: make or finish the packing list before departure, check out on the return day", () => {
  const PVD = load();
  const ids = (x) => PVD.nextActions(x, t).map((a) => a.id);
  assert.ok(ids({ state: "PRE_DEPARTURE", hotel: true, explore: { collected: 1 }, prep: { done: 0, total: 0 } }).includes("pack"));
  const finish = PVD.nextActions({ state: "PRE_DEPARTURE", hotel: true, daysLeft: 3, explore: { collected: 1 }, prep: { done: 5, total: 20, docsLeft: 2 } }, t).find((a) => a.id === "pack");
  assert.match(finish.title, /Dokończ pakowanie \(5\/20\)/);
  assert.match(finish.sub, /dokumenty: 2/);
  assert.ok(!ids({ state: "PRE_DEPARTURE", hotel: true, daysLeft: 30, explore: { collected: 1 }, prep: { done: 5, total: 20 } }).includes("pack"), "not a month ahead");
  assert.equal(ids({ state: "RETURN_DAY", hotel: true, explore: { collected: 1 } })[0], "checkout");
  const app = read("assets/app.js");
  assert.match(app, /get prep\(\)\{ return \['suitcase'/);
  assert.match(app, /if\(k==='prep'\)\{[^}]*return PVD\.prepHtml/);
  assert.match(app, /f\.trip=\{\.\.\.f\.trip, prep\}/);
});
