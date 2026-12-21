"use strict";

// Editing a saved trip in the planner: the flights show the prices from when the trip was saved (even when the
// database has newer ones) and nothing asks the airlines until the user presses a refresh button.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf("\n}\n", i) + 3); };

const OUT = "RYANAIR|FR2021|KRK|STN|2027-01-13|2027-01-13T16:05:00";
const RET = "RYANAIR|FR2022|STN|KRK|2027-01-15|2027-01-15T21:25:00";
const db = (num, from, to, day, dep, price) => ({ airline: "RYANAIR", flightNumber: num, from, to, day, departure: `${day}T${dep}:00`, pricePln: price, collectedAt: "2026-12-21T08:00:00Z" });
function ctx() {
  const c = { FAV: { items: [{ tid: "t1", trip: { savedAt: "2026-12-01T10:00:00Z", out: { dep: "16:05", arr: "17:35", price: 199 }, ret: { dep: "21:25", arr: "23:45", price: 149 } } }] }, ymdOf: () => "2026-12-21" };
  vm.runInNewContext([fn("fareKey"), fn("savedFareOf"), fn("savedTripFares")].join("\n"), c);
  return c;
}

test("the saved trip's prices replace newer database prices on the saved days, totals follow", () => {
  const c = ctx(), o = db("FR2021", "KRK", "STN", "2027-01-13", "16:05", 259), r = db("FR2022", "STN", "KRK", "2027-01-15", "21:25", 301);
  const P = { date: "2027-01-13", round: { back: "2027-01-15" }, keepSaved: { tid: "t1", out: OUT, ret: RET },
    flights: { options: [{ ...o, ret: { ...r }, returns: [{ ...r }], totalPln: 259 + 301 + 40 }], outbound: [{ ...o }], inbound: [{ ...r }] } };
  assert.equal(c.savedTripFares(P), true);
  assert.equal(P.flights.outbound[0].pricePln, 199); assert.equal(P.flights.inbound[0].pricePln, 149);
  assert.equal(P.flights.options[0].pricePln, 199); assert.equal(P.flights.options[0].ret.pricePln, 149);
  assert.equal(P.flights.options[0].totalPln, 199 + 149 + 40, "ground estimate kept");
  assert.equal(P.flights.outbound[0].collectedAt, "2026-12-01T10:00:00Z");
});

test("another day is not touched and is not treated as the saved day", () => {
  const c = ctx(), o = db("FR2031", "KRK", "STN", "2027-01-20", "16:05", 259);
  const P = { date: "2027-01-20", keepSaved: { tid: "t1", out: OUT, ret: "" }, flights: { options: [{ ...o }], outbound: [{ ...o }], inbound: [] } };
  assert.equal(c.savedTripFares(P), false);
  assert.equal(P.flights.outbound.length, 1); assert.equal(P.flights.outbound[0].pricePln, 259);
});

test("no automatic airline calls while editing; manual buttons end the lock", () => {
  assert.match(app, /if\(P\.restore\?\.tid && !P\.keepSaved\) P\.keepSaved=\{tid:P\.restore\.tid/);
  assert.match(app, /if\(force\) P\.keepSaved=null; else if\(P\.keepSaved \|\| S\.editing\?\.tid\) return;/, "day strip fills only on Aktualizuj");
  assert.match(app, /data-ask-airlines\]'\); if\(ask\)\{ const P=stageOf\(ask\); if\(P\) P\.keepSaved=null; askAirlines\(P\);/);
  assert.match(app, /async function updateFare\(P, f\)\{\n  if\(P\) P\.keepSaved=null;/);
  assert.match(app, /async function wizzTimePrice\(P, f\)\{\n  if\(P\) P\.keepSaved=null;/);
  assert.match(app, /Ceny z chwili zapisu podróży\. Aktualne ceny pobierzesz przyciskiem obok\./);
  // Also trips saved without flight keys: edit mode never asks the airlines on its own.
  assert.match(app, /else if\(S\.editing\?\.tid && !document\.body\.classList\.contains\('guest'\)\)\{ P\.asked=true; P\.fetch='saved'; \}\n    else if\(!document\.body\.classList\.contains\('guest'\)\)\{ askAirlines\(P\); return; \}/);
  assert.match(app, /else if\(P\.keepSaved \|\| S\.editing\?\.tid\) return;/);
  assert.match(app, /W trybie edycji nie pytamy przewoźników sami\./);
});
