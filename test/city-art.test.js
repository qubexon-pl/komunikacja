"use strict";

// City pictures: every destination flown from south-east Poland has its own landmark illustration, matched by
// Polish, English or airport name, drawn as plain SVG (no filters/masks - those painted black on Android).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load(...files) { const ctx = { URLSearchParams, encodeURIComponent }; ctx.window = ctx; for (const f of files) vm.runInNewContext(read(f), ctx); return ctx; }

test("every airport in the built-in list has a picture", () => {
  const { PVCA } = load("assets/app.cityart.js");
  const rows = [...read("src/airports.js").matchAll(/^ {2}\["(\w{3})", "([^"]+)", "([^"]+)"/gm)];
  const missing = rows.filter((r) => !PVCA.has(r[2])).map((r) => r[2]);
  assert.deepEqual(missing, []);
});

test("airports that only the airlines' own lists add have a picture too, under the names those lists use", () => {
  const { PVCA } = load("assets/app.cityart.js");
  // Ryanair and Wizz Air names as the app receives them, stray spaces and line breaks included
  for (const [name, key] of [["Marrakesz", "marrakesz"], ["Agadir", "agadir"], ["Abu Zabi", "abu zabi"], [" Amman Jordania", "amman"], ["Marsa Alam\n", "marsa alam"],
    ["Szarm el-Szejk\n", "szarm el szejk"], ["Comiso (Sycylia)\n", "comiso"], ["Kair (Sfinks)", "kair"], ["Trapani-Marsala", "trapani"], ["Växjö-Småland", "vaxjo"], ["Ålesund", "alesund"],
    ["Poprad-Zakopane-Tatry", "poprad"], ["Salerno Costa d'Amalfi", "salerno"], ["Târgu Mureş", "targu mures"], ["Wadżda", "wadzda"], ["Dżudda", "dzudda"], ["Murcia International", "murcia"],
    ["Eindhoven / Maastricht", "eindhoven maastricht"], ["Maastricht", "maastricht"]]) assert.equal(PVCA.find(name)?.key, key, name);
});

test("cities no longer borrow a neighbour's landmark", () => {
  const { PVCA } = load("assets/app.cityart.js");
  for (const [a, b] of [["Kutaisi", "Tbilisi"], ["Tbilisi", "Batumi"], ["Dortmund", "Stuttgart"], ["Gran Canaria", "Fuerteventura"], ["Billund", "Aarhus"], ["Burgas", "Warna"], ["Bari", "Brindisi"]]) assert.notEqual(PVCA.find(a).def[0], PVCA.find(b).def[0], `${a} / ${b}`);
});

test("names in Polish, English and airport form find the same city", () => {
  const { PVCA } = load("assets/app.cityart.js");
  for (const [names, key] of [[["Rzym", "Rzym Fiumicino, Włochy", "Rome", "Rzym Ciampino"], "rzym"], [["Barcelona"], "barcelona"], [["Paryż Beauvais", "Paris"], "paryz"], [["Londyn Stansted", "London"], "londyn"], [["Tromsø"], "tromso"], [["Kluż-Napoka"], "kluz"], [["Bazylea-Miluza"], "bazylea"]]) {
    for (const n of names) assert.equal(PVCA.find(n)?.key, key, n);
  }
  assert.equal(PVCA.find("Kosice")?.key, "koszyce");
  assert.equal(PVCA.find("Kos")?.key, "kos");
  assert.equal(PVCA.has("Nowhere Town"), false);
  assert.equal(PVCA.url("Nowhere Town"), "");
});

test("pictures are plain SVG within the frame, each landmark drawn without errors", () => {
  const { PVCA } = load("assets/app.cityart.js");
  for (const [names] of PVCA.CITIES) {
    const s = PVCA.svg(names[0]);
    assert.ok(s.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300"'), names[0]);
    assert.doesNotMatch(s, /<filter|mask=|NaN|undefined/, names[0]);
  }
  assert.match(PVCA.url("Rzym"), /^data:image\/svg\+xml;charset=utf-8,/);
});

test("trip cards and the trip header use the city picture instead of the generic scene or photo", () => {
  const ctx = load("assets/app.cityart.js", "assets/app.dashboard.js");
  assert.equal(ctx.PVD.sceneSvg("city", "Rzym"), ctx.PVCA.url("Rzym"));
  assert.notEqual(ctx.PVD.sceneSvg("city", "Nowhere Town"), "");
  const app = read("assets/app.js");
  assert.match(app, /art:window\.PVCA\?\.has\(dest\)\?'':A\?\.image/);
  assert.match(app, /art:window\.PVCA\?\.has\(dest\)\?'':PVD\.artUrl\(about\?\.image\)/);
  assert.match(read("index.html"), /app\.cityart\.js[\s\S]*app\.dashboard\.js/);
});
