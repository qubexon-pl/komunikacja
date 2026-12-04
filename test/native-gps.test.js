"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "app.native.js"), "utf8");

// Runs app.native.js as the Android app would, with a fake Geolocation plugin; returns the page's geolocation.
function app(Geolocation, web) {
  const noop = () => {};
  const el = { classList: { add: noop, remove: noop }, style: {}, appendChild: noop, addEventListener: noop };
  const window = {
    Capacitor: web ? undefined : { isNativePlatform: () => true, getPlatform: () => "android", Plugins: { Geolocation } },
    ONWARD_CONFIG: {}, fetch: async () => ({}), addEventListener: noop, location: {}, history: {},
    matchMedia: () => ({ matches: false, addEventListener: noop }), visualViewport: null,
  };
  const navigator = { geolocation: { getCurrentPosition: web || (() => assert.fail("the web GPS must not be used")) }, userAgent: "Android" };
  const document = { documentElement: el, body: el, addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], createElement: () => el, getElementById: () => null };
  window.window = window; window.navigator = navigator; window.document = document;
  const context = vm.createContext({ ...window, window, console: { warn: noop, log: noop, error: noop }, setTimeout, clearTimeout, Promise, URL, Error, String, Math, JSON, Object, Array, RegExp, Number, Boolean });
  try { vm.runInContext(source, context); } catch (e) { /* later, unrelated parts may need more of a browser */ }
  return navigator.geolocation;
}
const where = (geo, opts) => new Promise((res) => geo.getCurrentPosition((p) => res({ ok: p }), (e) => res({ fail: e }), opts));
const fix = { coords: { latitude: 50.04, longitude: 22.0, accuracy: 20 }, timestamp: 1 };

test("phone location switched off: the GPS is still asked, so Android can offer to turn it on", async () => {
  let asked = 0;
  const geo = app({
    checkPermissions: async () => { throw Object.assign(new Error("Location services are not enabled."), { code: "OS-PLUG-GLOC-0007" }); },
    requestPermissions: async () => assert.fail("not needed"),
    getCurrentPosition: async () => { asked++; return fix; },
  });
  const r = await where(geo, { timeout: 5000 });
  assert.equal(asked, 1);
  assert.equal(r.ok.coords.latitude, 50.04);
});

test("a GPS timeout is tried once more with the other accuracy and a recent fix", async () => {
  const calls = [];
  const geo = app({
    checkPermissions: async () => ({ location: "granted", coarseLocation: "granted" }),
    getCurrentPosition: async (o) => { calls.push(o); if (calls.length === 1) throw Object.assign(new Error("Could not obtain location in time."), { code: "OS-PLUG-GLOC-0010" }); return fix; },
  });
  const r = await where(geo, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  assert.ok(r.ok);
  assert.equal(calls[1].enableHighAccuracy, false);
  assert.ok(calls[1].maximumAge >= 600000);
});

test("a refused permission is a refusal (code 1) and is not asked again", async () => {
  let asked = 0;
  const geo = app({
    checkPermissions: async () => ({ location: "prompt", coarseLocation: "prompt" }),
    requestPermissions: async () => ({ location: "denied", coarseLocation: "denied" }),
    getCurrentPosition: async () => { asked++; return fix; },
  });
  const r = await where(geo, {});
  assert.equal(r.fail.code, 1);
  assert.equal(asked, 0);
});

test("refusing to turn location on does not show the dialog twice", async () => {
  let asked = 0;
  const geo = app({
    checkPermissions: async () => ({ location: "granted", coarseLocation: "granted" }),
    getCurrentPosition: async () => { asked++; throw Object.assign(new Error("Request to enable location was denied."), { code: "OS-PLUG-GLOC-0009" }); },
  });
  const r = await where(geo, {});
  assert.equal(r.fail.code, 2);
  assert.equal(asked, 1);
});

test("browser / home-screen app: a timeout is tried once more the other way; a refusal is not", async () => {
  const calls = [];
  let answer = (ok, fail, o) => { calls.push(o); if (calls.length === 1) fail({ code: 3, message: "Timeout expired" }); else ok(fix); };
  const geo = app(null, (ok, fail, o) => answer(ok, fail, o));
  const r = await where(geo, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  assert.ok(r.ok);
  assert.equal(calls[1].enableHighAccuracy, false);
  assert.ok(calls[1].maximumAge >= 600000);
  calls.length = 0;
  answer = (ok, fail, o) => { calls.push(o); fail({ code: 1, message: "User denied Geolocation" }); };
  const no = await where(geo, {});
  assert.equal(no.fail.code, 1);
  assert.equal(calls.length, 1);
});
