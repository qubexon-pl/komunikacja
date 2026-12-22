"use strict";

// Several stays on one trip: the planner splits the stay by date (first hotel, then another from a chosen night),
// the trip page uses the hotel of each day and shows the change of stay.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const fn = (name) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf("\n}\n", i) + 3); };

test("slots: one stay, or one per part with its own dates", () => {
  const c = { MAX_NIGHTS: 30, dayOfTs: () => "" };
  vm.runInNewContext([fn("staySplitsOf"), fn("planStaySlots")].join("\n"), c);
  const f = { arrival: "2027-01-13T17:35:00", day: "2027-01-13", ret: { day: "2027-01-16" } }, d = { target: { lat: 51.5, lon: -0.12, label: "Londyn" } };
  const one = c.planStaySlots("flight", { to: "Londyn" }, { f, d });
  assert.equal(one.length, 1); assert.equal(one[0].nights, 3);
  const two = c.planStaySlots("flight", { to: "Londyn", staySplits: ["2027-01-15", "2027-01-20", "2027-01-13"] }, { f, d });
  assert.equal(JSON.stringify(two.map((s) => [s.key, s.checkin, s.nights, s.part, s.parts])), JSON.stringify([["dest", "2027-01-13", 2, 1, 2], ["dest2", "2027-01-15", 1, 2, 2]]), "days outside the stay are ignored");
});

test("the hotel of a day", () => {
  const c = {};
  vm.runInNewContext(app.slice(app.indexOf("function hotelOn("), app.indexOf("\n}\n", app.indexOf("function hotelOn(")) + 3), c);
  const T = { hotel: { name: "Hilton" }, stopHotels: [{ key: "dest2", name: "Ibis", checkin: "2027-01-15" }, { key: "p1", name: "Stop", checkin: "2027-01-14" }] };
  assert.equal(c.hotelOn(T, "2027-01-14").name, "Hilton");
  assert.equal(c.hotelOn(T, "2027-01-15").name, "Ibis");
  assert.equal(c.hotelOn(T, "2027-01-16").name, "Ibis");
  assert.equal(c.hotelOn(T).name, "Hilton");
});

test("wiring: add/remove a stay, restore, journey, the day starts from that day's hotel", () => {
  assert.match(app, /data-stay-split-form/);
  assert.match(app, /data-stay-unsplit="\$\{esc\(s\.checkin\)\}"/);
  assert.match(app, /const cuts=\(ed\?\.stopHotels\|\|\[\]\)\.filter\(h=>\/\^dest\\d\+\$\/\.test\(h\.key\|\|''\)&&h\.checkin\)\.map\(h=>h\.checkin\); if\(cuts\.length\) P\.staySplits=cuts;/);
  assert.match(app, /title:L2\('Zmiana noclegu','Change of stay'\)/);
  assert.match(app, /return \{home:dp\?\{lat:dp\.lat, lon:dp\.lon, label:dh\.name/);
});
