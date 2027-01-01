"use strict";

// Mapa podróży on the Podróże page: which country a trip's place is in, what is counted, and the card.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = { Intl }; vm.runInNewContext(read("assets/app.worldmap.js"), ctx); ctx.PVWorld.use(JSON.parse(read("assets/app.world.json"))); return ctx.PVWorld; }
const j = (x) => JSON.parse(JSON.stringify(x));
const W = load();
const place = (label, lat, lon) => ({ label, lat, lon });

test("a place is found by its position, also on the coast, on small islands and in Crimea", () => {
  const at = { PL: [50.04, 22.0], GB: [51.51, -0.13], ES: [41.39, 2.17], IT: [41.9, 12.5], HR: [42.65, 18.09], MT: [35.9, 14.51], SG: [1.35, 103.82], CZ: [50.08, 14.43], US: [40.71, -74.0], UA: [44.95, 34.1], PT: [32.65, -16.91], IS: [64.15, -21.94], AU: [-33.87, 151.21] };
  for (const [code, [lat, lon]] of Object.entries(at)) assert.equal(W.codeAt(lat, lon), code);
  assert.equal(W.codeAt(35, -40), "", "the middle of the ocean is no country");
  assert.equal(W.codeAt(null, null), "");
});

test("no outline runs across the map from one edge to the other", () => {
  const world = JSON.parse(read("assets/app.world.json"));
  for (const [code, , d] of world.c) for (const part of d.split("z").filter(Boolean)) {
    const steps = part.slice(part.indexOf("l") + 1).match(/-?\d+/g).map(Number);
    for (let i = 0; i < steps.length; i += 2) assert.ok(Math.abs(steps[i]) < world.w / 4, `${code} has a stripe`);
  }
  assert.equal(W.codeAt(66, -175), "RU", "Chukotka lies on the western edge");
});

test("the written country decides before the simplified border", () => {
  assert.equal(W.countryOf(place("Bratysława, Słowacja", 48.0, 17.3)), "SK");
  assert.equal(W.countryOf({ label: "Basel", country: "Switzerland", lat: 47.6, lon: 7.55 }), "CH");
  assert.equal(W.countryOf(place("Londyn (STN), Wielka Brytania")), "GB");
  assert.equal(W.countryOf(place("Floriańska 3, Kraków", 50.06, 19.94)), "PL");
});

test("trips and countries are counted once per trip; started trips are visited, the rest planned", () => {
  const s = j(W.summary([
    { started: true, places: [place("Rzym, Włochy", 41.9, 12.5), place("Watykan", 41.902, 12.453)] },
    { started: false, places: [place("Mediolan, Włochy", 45.46, 9.19)] },
    { started: false, places: [place("Barcelona, Hiszpania", 41.39, 2.17)] },
    { started: false, places: [place("Hongkong", 22.3, 114.17)] },
  ], "pl"));
  assert.equal(s.trips, 4);
  const by = Object.fromEntries(s.countries.map((c) => [c.code, c]));
  assert.deepEqual([by.IT.trips, by.IT.visited, by.IT.name], [2, true, "Włochy"]);
  assert.deepEqual([by.ES.trips, by.ES.visited], [1, false]);
  assert.ok(by.HK, "a territory is on the map");
  assert.equal(s.share, 2, "three countries (Italy, Vatican, Spain); Hong Kong is not in the share");
  assert.equal(W.summary([], "pl").share, 0);
});

test("the card: countries marked, three numbers, names escaped and in the chosen language", () => {
  const trips = [{ started: true, places: [place("Valletta, Malta", 35.9, 14.51)] }, { started: false, places: [place("Rzym, Włochy")] }];
  const html = W.cardHtml(trips, (pl) => pl, "pl");
  assert.match(html, /<path class="wm-on"[^>]*><title>Malta<\/title><\/path><circle class="wm-on"/, "a tiny country gets a dot");
  assert.match(html, /<dd>1%<\/dd><dt>świata<\/dt>[\s\S]*<dd>2<\/dd><dt>podróże<\/dt>[\s\S]*<dd>2<\/dd><dt>kraje<\/dt>/);
  assert.match(html, /Odwiedzone[\s\S]*Zaplanowane/);
  assert.match(W.cardHtml(trips, (_, en) => en, "en"), /Italy/);
  assert.match(W.cardHtml([], (pl) => pl, "pl"), /Tu zaznaczymy kraje/);
});

test("zoom stays on the map, keeps the point under the finger and fits the marked countries", () => {
  const all = { x: 0, y: 0, w: 7200 };
  assert.deepEqual(j(W.zoomView(all, 0.5, 100, 100)), all, "never smaller than the world");
  const v = W.zoomView(all, 4, 3600, 1000);
  assert.equal(v.w, 1800);
  assert.ok(Math.abs((3600 - v.x) / v.w - 0.5) < 1e-9);
  const f = W.fitView(["FR"]);
  assert.ok(f.x > 3000 && f.w < 1000, "France without French Guiana");
  assert.deepEqual(j(W.fitView([])), all);
});

test("a country's trips: its own places only, facts, loading and empty states, escaped", () => {
  const trip = { places: [place("Wiedeń, Austria"), place("Bratysława, Słowacja")] };
  const plans = [{ city: "Wiedeń", places: [{ name: "Hofburg" }, { name: "Prater", visited: true }, { name: "Hofburg" }, { name: "Opera", skipped: true }] }, { city: "Bratysława", places: [{ name: "Zamek" }] }];
  assert.deepEqual(j(W.placesIn("AT", trip, plans)), [{ name: "Prater", visited: true }, { name: "Hofburg", visited: false }]);
  const x = { key: "k", title: "<b>Lato", dates: "1 lip – 4 lip 2026", nights: 3, people: 2, budget: { total: 2400, missing: true }, cities: ["Wiedeń"], several: true, places: null, photos: null };
  const wait = W.countryHtml([x], (pl) => pl, "pl");
  assert.match(wait, /&lt;b&gt;Lato/);
  assert.match(wait, /od 2\s?400 zł <small>cała podróż/);
  assert.match(wait, /Wczytywanie/);
  const full = W.countryHtml([{ ...x, places: Array.from({ length: 12 }, (_, i) => ({ name: `M${i}` })), photos: Array.from({ length: 11 }, (_, i) => ({ key: `l:${i}` })) }], (pl) => pl, "pl");
  assert.match(full, /Pokaż jeszcze 2/);
  assert.equal(full.match(/data-wm-photo=/g).length, 8);
  assert.match(full, /<span>\+3<\/span>/);
  assert.match(W.countryHtml([{ ...x, places: [], photos: [], budget: null }], (pl) => pl, "pl"), /Brak miejsc[\s\S]*Brak zdjęć/);
});

test("the page has the map section, drawn from our own file", () => {
  const html = read("index.html"), app = read("assets/app.js");
  assert.match(html, /id="myTripsPage"[\s\S]*<h2>Mapa podróży<\/h2>[\s\S]*id="myMapPage" class="mytrips-part"/);
  assert.match(html, /\/assets\/app\.worldmap\.js/);
  assert.match(app, /PVWorld\?\.section\(document\.getElementById\('myMapPage'\), mtMapTrips\(\), mtMapCtx\(\)\)/);
  assert.doesNotMatch(read("assets/app.worldmap.js"), /https?:\/\//);
});
