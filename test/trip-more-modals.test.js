"use strict";

// Transport i okolica in Więcej as a window, the route map as a window with X, banner headers on trip windows.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("Transport i okolica opens as a trip window from the Plan tab (under the map), not as a view inside Zwiedzanie", () => {
  const app = read("assets/app.js");
  assert.match(app, /get transit\(\)\{ return \['bus',L2\('Transport i okolica','Transport and nearby'\)\]; \}/);
  assert.match(app, /if\(k==='transit'\) return TRIPV\.transitFn\?/);
  assert.match(app, /link\('data-tp-sheet="transit"','bus',L2\('Transport i okolica','Transport and nearby'\)/);
  // every old way in (Transport in sightseeing mode, route to a place, W pobliżu) lands in the window
  assert.match(app, /if\(window\.PVW && XP\.tab==='more'\)\{ XP\.tab='plan';[^}]*TRIPV\.sheet='transit';/);
  assert.match(app, /if\(TRIPV\.city && !window\.PVW\) XP\.tab='more';/);
  assert.match(app, /function xpShown\(\)\{ if\(\['city','transit','dayplan'\]\.includes\(TRIPV\.sheet\)\) return true;/);
  assert.match(app, /const done=\(\)=>\{[^\n]*if\(TRIPV\.sheet==='transit'\) TRIPV\.city=false;/, "closing the window stops the transit search");
  assert.doesNotMatch(read("assets/app.places.js"), /t\('Komunikacja lokalna','Local transport'\)/);
});

test("the route map opens as a window with a title bar and X instead of a bare full-screen map", () => {
  const ex = read("assets/app.explore.js");
  assert.match(ex, /class="xa-mapx" data-xp-mapfull aria-label="\$\{esc\(t\('Zamknij mapę','Close the map'\)\)\}"/);
  assert.match(ex, /data-xa-mapwrap\$\{full\?' role="dialog" aria-modal="true" aria-labelledby="xaMapTitle"':''\}/);
  assert.doesNotMatch(ex, /xa-mapclose/);
  const css = read("assets/app.explore.css");
  assert.match(css, /\.xa-mapwrap\.full\{position:fixed;[^}]*border-radius:18px;[^}]*box-shadow:0 0 0 100vmax/);
  assert.match(css, /:is\(\.xp-mapcol, \.xp-split\):has\(\.xa-mapwrap\.full\)\{z-index:3001\}/);
});

test("trip windows have the Alert cenowy style banner, the prep window its own background, and the view tabs a distinct bar", () => {
  const app = read("assets/app.js");
  assert.match(app, /<span class="tp-sheet-kicker">\$\{esc\(f\.title\|\|`\$\{f\.from\} → \$\{f\.to\}`\)\}<\/span>/);
  const css = read("assets/app.tripdash.css");
  assert.match(css, /\.tp-sheet:not\(\.tp-sheet-step\) \.tp-sheet-bar\{[^}]*background:linear-gradient\(140deg,var\(--navy\),var\(--navy-3\)\); border-bottom:3px solid var\(--tp-accent\)/);
  assert.match(css, /\.tp-sheet-prep\{--tp-accent:#F2A43A; --tp-sheet-bg:#F2F4F7\}/);
  assert.match(css, /\.tw-tabs button\.on\{background:var\(--navy\); color:#fff/);
  assert.match(read("assets/app.sw.js"), /const VERSION = 'onward-v(?:1[3-9]|[2-9]\d)\d';/);
});

test("every option of the ⋮ menu opens its own window", () => {
  const app = read("assets/app.js"), ws = app.slice(app.indexOf("function twWorkspace(")), menu = ws.slice(ws.indexOf("const menu="), ws.indexOf("const art="));
  for (const a of ['data-tm-open="edit"', "data-dash-rename", "data-tp-share", "data-where-open", 'data-tm-open="memories"', "facts.alertAttrs", "data-dash-state", 'data-tp-book="ask"', "data-tp-remove"]) assert.ok(menu.includes(a), a);
  assert.doesNotMatch(menu, /data-dash-tab|data-tp-plan/, "nothing leaves the page without a window first");
  for (const k of ["edit", "rename", "stage", "memories"]) assert.match(app, new RegExp(`if\\(k==='${k}'\\) return`));
  assert.match(menu, /locked&&\(f\.archived\|\|!v\.life\.manual\)\?\[\]/, "a trip finished by hand can go back to its stage");
  assert.match(app, /t==='memories'&&!twMemTab\(f\)\?'overview':t/, "on phones memories are a window, never a page without a tab");
});
