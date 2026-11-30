"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeFavorites } = require("../src/favorites");


test("a saved trip keeps its own name, the places in between and deep step details", () => {
  const leg = { kind: "flight", snap: { access: { steps: [{ icon: "car", text: "Jedź", link: { href: "https://maps.example/x", label: "Mapy" } }] } } };
  const [trip] = normalizeFavorites([{ type: "trip", view: "podroz", id: "m:1", from: "Rzeszów", to: "Wrocław", name: "Lot + pociąg", title: "  Majówka nad morzem  ",
    stops: ["Szczecin", "", "Gdańsk", 5], trip: { multi: true, legs: [leg] } }]);
  assert.equal(trip.title, "Majówka nad morzem");
  assert.deepEqual(trip.stops, ["Szczecin", "Gdańsk"]);
  assert.equal(trip.trip.legs[0].snap.access.steps[0].link.href, "https://maps.example/x");
});

test("a line of another city's public transport is kept with its city; without a city it is dropped", () => {
  const { normalizeFavorites } = require("../src/favorites");
  const kept = normalizeFavorites([
    { type: "line", view: "city", id: "Gdańsk|8", name: "8", city: "Gdańsk", kind: "tram", color: "#C9473A" },
    { type: "line", view: "city", id: "Kraków|52", name: "52", city: "Kraków", kind: "rocket", color: "red" },
    { type: "line", view: "city", id: "x|1", name: "1" },
    { type: "stop", view: "city", name: "Dworzec" },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), [
    { type: "line", view: "city", id: "Gdańsk|8", name: "8", city: "Gdańsk", kind: "tram", color: "#C9473A" },
    { type: "line", view: "city", id: "Kraków|52", name: "52", city: "Kraków" },
  ]);
});

test("Komunikacja in other cities: a star next to every line; saved lines are listed under Buses and open that city", () => {
  const app = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "assets/app.js"), "utf8");
  assert.match(app, /\$\{cityLineStar\(l\)\}<\/span>/);
  assert.match(app, /function cityLineFav\(l, city=TCITY\.name\)\{ return \{type:'line', view:'city', id:`\$\{city\}\|\$\{l\.line\}`/);
  assert.match(app, /f\.view==='pks'\|\|f\.view==='city' \? 'ztm'/);
  assert.match(app, /if\(f\.type==='line' && f\.view==='city'\)\{ if\(f\.city && TCITY\.name!==f\.city\) selectCity\(f\.city\); CITY\.lineFilter=f\.name;/);
});
