"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const app = readFileSync(join(__dirname, "..", "assets", "app.js"), "utf8").replace(/\r\n/g, "\n");
const part = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };

// A page where the tab bar sits navAt px from the top; the document is never reported shorter than the window.
function page({ scrollY, navAt, shell, hidden = false }) {
  const s = { scrollY, navAt, shell, min: 0 }, HEAD = 100;
  const tall = () => Math.max(s.shell, s.min) + HEAD;
  const nav = { hidden, getBoundingClientRect: () => ({ top: s.navAt - s.scrollY, bottom: s.navAt - s.scrollY + 120 }) };
  const main = { get offsetHeight() { return tall() - HEAD; }, style: { set minHeight(v) { s.min = parseFloat(v); } } };
  const ctx = {
    innerHeight: 800, Math,
    document: {
      getElementById: () => nav,
      querySelector: (q) => (q === "main.shell" ? main : { getBoundingClientRect: () => ({ bottom: 56 }) }),
      documentElement: { get scrollHeight() { return Math.max(800, tall()); } }
    },
    window: { get scrollY() { return s.scrollY; }, scrollTo: ({ top }) => { s.scrollY = Math.min(top, Math.max(800, tall()) - 800); } }
  };
  vm.createContext(ctx);
  vm.runInContext(part("function stayInPlace(", "// Dolny pasek:"), ctx);
  return { s, nav, go: (change) => ctx.stayInPlace(() => { change(s); s.scrollY = 0; }) };
}

test("switching a Komunikacja tab keeps the tab bar where it was on the screen", () => {
  const { s, go } = page({ scrollY: 250, navAt: 380, shell: 2000 });
  go((x) => { x.navAt = 360; });
  assert.equal(s.navAt - s.scrollY, 130);
});

test("a shorter page keeps enough height, even when it is lower than the window", () => {
  const { s, go } = page({ scrollY: 250, navAt: 380, shell: 2000 });
  go((x) => { x.shell = 300; });
  assert.equal(s.scrollY, 250);
  assert.equal(s.min + 100, 1050, "exactly as tall as needed");
});

test("opened from deep in a list, the tabs come just under the top bar; other pages are left alone", () => {
  const deep = page({ scrollY: 2400, navAt: 380, shell: 5000 });
  deep.go(() => {});
  assert.equal(deep.s.navAt - deep.s.scrollY, 68);
  const other = page({ scrollY: 500, navAt: 0, shell: 5000, hidden: true });
  other.go(() => {});
  assert.equal(other.s.scrollY, 0);
});

test("every way of changing the view inside Komunikacja stays in place, and no field takes the cursor", () => {
  assert.equal((part("document.getElementById('transitTabs')?.addEventListener('click'", "function syncNav(").match(/stayInPlace\(\(\)=>goPage\(/g) || []).length, 2);
  assert.match(app, /function selectCity\(name, auto=false\)\{ stayInPlace\(/);
  assert.match(part("const ln=e.target.closest('[data-ctx-line]')", "data-ctx-unfilter"), /stayInPlace\(/);
  assert.match(part("const b=e.target.closest('[data-trl-to]')", "requestSubmit"), /stayInPlace\(/);
  assert.doesNotMatch(part("function goPage(", "function stayInPlace("), /\.focus\(/);
});

test("Wiele miejsc opens without the cursor in a field", () => {
  assert.doesNotMatch(part("function enterMultiForm(", "function setPlanModes("), /\.focus\(/);
});
