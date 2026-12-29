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
  // The day the hotel changes starts at last night's hotel and ends at the new one.
  assert.match(app, /return \{home:\(day&&stay\(addDays\(day,-1\)\)\)\|\|night\|\|xpStart\(c\), homeEnd:night\|\|xpStart\(c\)/);
});

test("saved trip: a second hotel splits the stay, both prices count, and removing the first keeps the dates", () => {
  const between = (a, b) => app.slice(app.indexOf(a), app.indexOf(b, app.indexOf(a)));
  const c = { addDays: (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10), dayOfTs: () => "", tidOf: () => "t", saveFavorites: async () => {}, TRIPMAP: {}, renderTripPage() {}, hotelFormDone() {}, L2: (pl) => pl, PVW: { nightsText: (n) => `${n} n` }, console };
  vm.runInNewContext([fn("hotelQuery"), between("const laterStays=", "const stayDates="), fn("tripCostsWithHotel")].join("\n") + ";this.start=editStay;", c);
  const f = { trip: { out: { day: "2027-01-13", arrDay: "2027-01-13" }, ret: { day: "2027-01-16" }, centre: { lat: 51.5, lon: -0.1, label: "Londyn" }, people: 3, hotel: { name: "Hilton", price: 2350, checkin: "2027-01-13", checkout: "2027-01-16" }, costs: { rows: [{ group: "Loty", value: 1000 }], total: 1000 } } };
  assert.equal(JSON.stringify(c.stayAddDays(f.trip)), JSON.stringify(["2027-01-14", "2027-01-15"]));
  c.start(f, "add");
  assert.match(c.putStay(f, { name: "Ibis", price: 400 }), /Hilton ma teraz 1 n/, "the first hotel's price was for more nights");
  assert.equal(JSON.stringify([f.trip.hotel, ...f.trip.stopHotels].map((h) => [h.name, h.key, h.checkin, h.checkout])), JSON.stringify([["Hilton", "dest", "2027-01-13", "2027-01-14"], ["Ibis", "dest2", "2027-01-14", "2027-01-16"]]));
  assert.equal(c.tripCostsWithHotel(f.trip).total, 3750);
  c.start(f, "change", "dest2"); c.putStay(f, { name: "Novotel", price: null });
  assert.equal(f.trip.stopHotels[0].name, "Novotel"); assert.equal(f.trip.hotel.name, "Hilton");
  assert.equal(c.tripCostsWithHotel(f.trip).missing, true, "an unknown price is said, not hidden");
  c.dropStay(f, "dest");
  assert.equal(JSON.stringify([f.trip.hotel.name, f.trip.hotel.checkin, f.trip.hotel.checkout, f.trip.stopHotels]), JSON.stringify(["Novotel", "2027-01-13", "2027-01-16", undefined]));
  c.dropStay(f, "dest"); assert.equal(f.trip.hotel, undefined);
});
