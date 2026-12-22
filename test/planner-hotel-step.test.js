"use strict";

// Planner order: flight → getting to the airport → on arrival (hotel, centre or another place, with Pod.AI)
// → sightseeing → return.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf("\n}\n", i) + 3); };

function ctx(hotel) {
  const c = { stayHotel: () => hotel, L2: (pl) => pl };
  vm.runInNewContext([fn("xferHotel"), fn("xferTargetOf"), "const xferTargetKey=" + app.match(/const xferTargetKey=([^\n]+)/)[1], fn("syncXferTarget"), fn("wizardSteps")].join("\n"), c);
  return c;
}

test("five steps: Lot, Dojazd na lotnisko, Na miejscu, Zwiedzanie, Powrót", () => {
  assert.equal(JSON.stringify(ctx(null).wizardSteps({}).map((x) => x[1])), JSON.stringify(["Lot", "Dojazd na lotnisko", "Na miejscu", "Zwiedzanie", "Powrót"]));
});

test("the target is the hotel when there is one, otherwise the centre; another place needs an address", () => {
  const h = { name: "Hilton", lat: 51.519, lon: -0.17 };
  assert.equal(ctx(h).xferTargetOf({}).kind, "hotel");
  assert.equal(ctx(null).xferTargetOf({}).kind, "centre");
  assert.equal(ctx(null).xferTargetOf({ xferTo: "hotel" }).kind, "centre", "no hotel: falls back to the centre");
  assert.equal(ctx(h).xferTargetOf({ xferTo: "centre" }).kind, "centre");
  assert.equal(ctx(h).xferTargetOf({ xferTo: "place" }).kind, "centre", "no address yet");
  const X = ctx(h).xferTargetOf({ xferTo: "place", xferPlace: { label: "Wembley", lat: 51.556, lon: -0.279 } });
  assert.equal(X.kind, "place"); assert.equal(X.label, "Wembley");
});

test("changing the target drops a ride chosen for the old one, but not a pickup", () => {
  const c = ctx({ name: "Hilton", lat: 51.519, lon: -0.17 });
  const P = { xferPick: "rail-1" }; c.syncXferTarget(P); assert.equal(P.xferPick, "rail-1");
  P.xferTo = "centre"; c.syncXferTarget(P); assert.equal(P.xferPick, null);
  P.xferPick = "skip"; P.xferTo = "hotel"; c.syncXferTarget(P); assert.equal(P.xferPick, "skip");
});

test("wiring: hotel chosen on arrival, target picker, Pod.AI runs by itself, sightseeing, return, save and restore", () => {
  assert.match(app, /const needHotel=step===3 && \(P\.stayEdit \|\| \(P\.xferTo==='hotel' && !xferHotel\(P\)\)\);/);
  assert.match(app, /if\(needHotel\) return stepBar\(P,offer\)\+chosenFlights\(offer\)\+xferTargetHtml\(P,offer\)\+planStayBox\('flight',P,/);
  assert.match(app, /if\(step===3\) return stepBar\(P,offer\)\+chosenFlights\(offer\)\+xferTargetHtml\(P,offer\)\+cityStep\(offer,P\)/);
  assert.match(app, /stepNav\(1,options\?\.length\?3:0,L2\('Dalej: na miejscu'/);
  assert.match(app, /if\(step===4\) return stepBar\(P,offer\)\+chosenFlights\(offer\)\+sightsStepHtml\(P,offer\)\+stepNav\(3,5,/);
  assert.match(app, /return stepBar\(P,offer\)\+returnHtml\(P,offer,options\)\+planSummaryCard\(offer,P\)/);
  assert.match(app, /PXAI_AUTO\.add\(key\); setTimeout\(\(\)=>\{ if\(inPlan\(P\) && \(P\.flightStep\|\|1\)===3\) planXaiAsk\(P, f, ''\);/);
  assert.match(app, /Pod\.AI: najlepszy sposób dojazdu/);
  assert.match(app, /xfer:P\.xferPick, [^\n]*\.\.\.\(P\.xferTo\?\{xferTo:P\.xferTo\}:\{\}\)/);
  assert.match(app, /P\.flightStep=R\.xfer\?5:3;[^\n]*\n(?:    [^\n]*\n)*?    P\.xferTo=R\.xferTo\|\|\(R\.xfer&&R\.xfer!=='ai'&&R\.xfer!=='skip'\?'centre':P\.xferTo\);/, "older trips were planned to the centre");
  // The hotel already in the edited trip counts (no "add your stay" hint), and the save box has no hotel section.
  assert.match(app, /function planStayHotel\(P\)\{ const h=P\?stayHotel\(P,'dest'\):null;/);
  assert.doesNotMatch(app, /\$\{stayLineHtml\(P\)\}\n    \$\{tripTitleField\(P\)\}/);
  assert.match(app, /data-xfer-place-form/);
});

test("editing keeps what the planner does not rebuild; chosen sights join the trip's explore list", () => {
  const c = { FAV: { items: [] }, S: {}, airportOptions: () => ({ target: { label: "Londyn", lat: 51.5, lon: -0.12 } }), XFER: new Map(), xferTargetOf: () => ({ kind: "centre" }) };
  vm.runInNewContext([app.match(/const TRIP_FROM_PLANNER=[^\n]+/)[0], app.match(/function keepTripExtras[^\n]+/)[0], fn("sightsCity"), fn("sightsForTrip")].join("\n"), c);
  const before = { trip: { prep: { pack: [] }, photos: [1], explore: [{ city: "Londyn", day: "2027-01-14", items: [{ name: "A" }] }, { city: "Londyn", items: [{ name: "old" }] }], hotel: { name: "x" }, out: {} } };
  const keep = c.keepTripExtras(before);
  assert.equal(JSON.stringify(Object.keys(keep).sort()), JSON.stringify(["photos", "prep"]));
  const P = { dest: { points: [[51.5, -0.12]] }, sights: new Map([["w1", { name: "British Museum" }]]) };
  const ex = c.sightsForTrip(P, { to: "STN" }, before).explore;
  assert.equal(ex.length, 2); assert.equal(ex[0].day, "2027-01-14"); assert.equal(ex[1].items[0].name, "British Museum");
  assert.equal(c.sightsForTrip({ sights: new Map() }, { to: "STN" }, before).explore.length, 2, "nothing picked: explore unchanged");
});
