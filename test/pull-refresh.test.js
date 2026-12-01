"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
function load() {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(read("assets/app.pull.js"), ctx);
  return ctx.PVPULL;
}

test("pulling down keeps the page: the browser reload is off and Voyage refreshes in place", () => {
  assert.match(read("assets/app.mobile.css"), /html,body\{overscroll-behavior-y:contain\}/);
  const html = read("index.html");
  assert.ok(html.indexOf("/assets/app.pull.js") > html.indexOf("/assets/app.ui.js"));
  assert.ok(html.indexOf("/assets/app.pull.js") < html.indexOf('/assets/app.js"'));
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.pull\.js'/);
  const app = read("assets/app.js");
  const fn = app.slice(app.indexOf("window.PVREFRESH="), app.indexOf("window.addEventListener('online'"));
  assert.ok(fn.length > 0, "app.js defines window.PVREFRESH");
  assert.doesNotMatch(fn, /location\.(reload|assign|replace|href)|pushState|setView\(|goPage\(/, "never navigates");
  assert.match(fn, /fetch\('\/api\/favorites'\)/);
  assert.match(fn, /renderTripPage\(\)/);
  assert.match(fn, /window\.scrollTo\(\{top:y/);
});

test("the pull follows the finger with resistance and arms past the line", () => {
  const P = load();
  assert.equal(P.pullDistance(-10), 0);
  assert.equal(P.pullDistance(50), 30);
  assert.ok(P.pullDistance(1000) <= 110);
  assert.equal(P.armed(40), false);
  assert.equal(P.armed(P.THRESHOLD), true);
});

test("the pull starts only at the top of the page with nothing open", () => {
  const P = load();
  const body = { nodeType: 1 };
  const node = (extra = {}) => ({ nodeType: 1, scrollTop: 0, parentElement: body, closest: () => null, ...extra });
  assert.equal(P.shouldStart({ scrollY: 0, target: node(), body }), true);
  assert.equal(P.shouldStart({ scrollY: 120, target: node(), body }), false);
  assert.equal(P.shouldStart({ scrollY: 0, layerOpen: true, target: node(), body }), false);
  assert.equal(P.shouldStart({ scrollY: 0, busy: true, target: node(), body }), false);
  assert.equal(P.shouldStart({ scrollY: 0, target: node({ closest: () => ({}) }), body }), false, "inside a sheet or the map");
  assert.equal(P.shouldStart({ scrollY: 0, target: node({ scrollTop: 30 }), body }), false, "an inner list scrolled down");
});

test("the loader's line under the title never repeats the title", () => {
  assert.match(read("assets/app.loader.js"), /msgs=msgs\.filter\(function\(m\)\{ return m\.replace\(\/\\s\+\/g,' '\)\.trim\(\)!==head; \}\)/);
});
