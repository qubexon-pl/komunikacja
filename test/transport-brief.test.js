"use strict";

// Route card in Komunikacja / Transport i okolica: where to board, change, get off and how far to walk at the end,
// visible without opening the details. AI suggestions open to show their whole description.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function pvt() { const c = { window: {} }; c.root = c.window; vm.runInNewContext(read("assets/app.transport.js"), c); return c.window.PVT || c.PVT; }

test("brief: walk to the stop, board, get off after N stops, walk with distance to the place", () => {
  const P = pvt();
  const html = P.routeBrief([
    { kind: "walk", minutes: 4, to: "Paddington", meters: 310 },
    { kind: "metro", line: "Bakerloo", headsign: "Elephant & Castle", from: "Paddington", to: "Charing Cross", dep: "12:05", arr: "12:16", stops: 7 },
    { kind: "walk", minutes: 10, meters: 780 }]);
  assert.match(html, /Najpierw 4 min pieszo \(310 m\) do: Paddington/);
  assert.match(html, /Wsiądź na <b>Paddington<\/b> o 12:05 · <b>Bakerloo<\/b> kier\. Elephant &amp; Castle/);
  assert.match(html, /Wysiądź na <b>Charing Cross<\/b> o 12:16 · po 7 przystankach/);
  assert.match(html, /Potem 10 min pieszo \(780 m\) do celu/);
  assert.equal(P.routeBrief([{ kind: "walk", minutes: 12 }]), "", "walk only: nothing to add");
});

test("a change shows where to change; distance estimated from minutes when unknown", () => {
  const html = pvt().routeBrief([{ kind: "bus", line: "36", from: "A", to: "B", dep: "10:00", arr: "10:10" }, { kind: "metro", line: "Victoria", from: "B", to: "C", dep: "10:15", arr: "10:25" }, { kind: "walk", minutes: 15 }]);
  assert.match(html, /Przesiądź się na <b>B<\/b> o 10:15 · <b>Victoria<\/b>/);
  assert.match(html, /\(1,2 km\) do celu/);
});

test("server sends walk distance; card, AI toggle and map fixes are wired", () => {
  assert.match(read("src/transitous.js"), /kind === "walk" && Number\.isFinite\(l\.distance\) \? \{ meters: Math\.round\(l\.distance\) \}/);
  assert.match(read("assets/app.transport.js"), /\$\{routeBrief\(trip\.steps,t\)\}\n      <details class="tr-more"/);
  assert.match(read("assets/app.explore.js"), /role="button" tabindex="0" data-xa-aiopen aria-expanded="false"/);
  const app = read("assets/app.js");
  assert.match(app, /function xaAiToggle\(el\)/);
  assert.match(app, /CITY\.el\.querySelector\('\.cp-map'\)\?\.scrollIntoView/);
  assert.match(app, /CITY\.map\.invalidateSize\(\); fitCityRoute\(\); \},400\);/);
  assert.match(app, /CITY\.map\.fitBounds\(CITY\.route\.getBounds\(\), full\?\{paddingTopLeft:[^}]*\}:\{padding:\[30,30\], maxZoom:16\}\);/);
});
