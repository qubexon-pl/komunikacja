"use strict";

// Saved trip: edit with stored prices (no automatic airline requests); quick actions on journey steps.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const app = read("assets/app.js");
const fnText = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf("\n}\n", i) + 2); };

test("a saved flight comes back as a list item from its plan key and the saved times and price", () => {
  const savedFareOf = new Function(`${fnText("savedFareOf")}; return savedFareOf;`)();
  const f = savedFareOf("RYANAIR|FR 2498|KRK|STN|2027-01-10|2027-01-10T16:05", { dep: "16:05", arr: "17:35", arrDay: "2027-01-10", price: 373, fromLabel: "Kraków (KRK)", toLabel: "Londyn (STN)", booking: "" }, "2026-12-17T10:00:00Z");
  assert.deepEqual([f.airline, f.flightNumber, f.from, f.to, f.day, f.departure, f.arrival, f.pricePln, f.savedTrip], ["RYANAIR", "FR 2498", "KRK", "STN", "2027-01-10", "2027-01-10T16:05", "2027-01-10T17:35:00", 373, true]);
  assert.equal([f.airline, f.flightNumber || "", f.from, f.to, f.day, f.departure || ""].join("|"), "RYANAIR|FR 2498|KRK|STN|2027-01-10|2027-01-10T16:05", "same key as fareKey, so the saved choice is restored");
  assert.equal(savedFareOf("", {}, ""), null);
});

test("Edytuj w planerze: the saved trip's prices, no automatic request to the airlines", () => {
  assert.match(app, /if\(P\.restore && !P\.asked && inPlan\(P\)\)\{ savedTripFares\(P\); P\.asked=true; P\.fetch='saved'; \}/);
  assert.match(fnText("savedTripFares"), /F\.outbound\.unshift\(o\)/);
});

test("quick actions: Zmień lot / nocleg / transfer / dojazd next to the steps of the journey", () => {
  assert.match(app, /q\('arrows-rotate', L2\('Zmień lot','Change flight'\), 'data-tp-sheet="flight" aria-haspopup="dialog"'\)/);
  assert.match(app, /q\('arrows-rotate', L2\('Zmień nocleg','Change stay'\), `data-tp-sheet="hotel" data-tp-hotel-change="\$\{x\.stayKey\|\|'dest'\}" aria-haspopup="dialog"`\)/);
  assert.match(app, /if\(!locked && !f\.shared && st!=='COMPLETED'\) for\(const x of items\)/, "not in the archive or in a shared trip");
  const dash = read("assets/app.tripdash.js");
  assert.match(dash, /const quick=x\.quick\?`<button type="button" class="tw-tl-quick" \$\{x\.quick\.attrs\}>/, "its own button, not nested in the row button");
  assert.match(app, /get flight\(\)\{ return \['plane',L2\('Zmień lot','Change flight'\)\]; \}/);
  assert.match(fnText("quickFlightSave"), /f\.plan=\{\.\.\.\(f\.plan\|\|\{\}\), out:fareKey\(o\), ret:r\?fareKey\(r\):''\};/);
  assert.match(fnText("quickFlightSave"), /if\(before\?\.to!==o\.to\)\{ if\(next\.xfer\)\{ next\.xfer=null;/, "another airport: the transfer must be chosen again");
  assert.match(fnText("askQuickFlights"), /fetch\('\/api\/flights\/trip'/, "current prices only on request");
  assert.match(app, /data-tp-hotel-change="\$\{esc\(x\.key\)\}"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"><\/i> \$\{esc\(L2\('Zmień nocleg','Change the stay'\)\)\}/);
  assert.match(app, /const now=S2\.h\?`<div class="hotel-now">/, "the current hotel stays until another is picked");
});
