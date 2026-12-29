"use strict";

// Stage 8: one map component - registry that closes maps whose container is gone (WebGL contexts), route styles by
// how a stretch is travelled, ferry stretches from the router, clustering, UI-aware fitting, and where it is used.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createTourRouter, parsePoints } = require("../src/driving");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function fakeL() {
  const layers = [];
  const layer = () => { const g = { items: [], addTo() { return this; }, clearLayers() { this.items = []; }, bindPopup() { return this; }, bindTooltip() { return this; }, on() { return this; }, setZIndexOffset() { return this; } }; return g; };
  const L = {
    map(el) { const m = { el, removed: false, zoom: 12, getContainer: () => el, remove() { this.removed = true; }, attributionControl: { setPrefix() {} }, getZoom() { return this.zoom; }, getMaxZoom: () => 19, project: ([lat, lon], z) => ({ x: lon * 2 ** z * 10, y: lat * 2 ** z * 10 }), on() {}, off() {}, fitBounds(b, o) { this.fitted = o; }, setView() {} }; el.classList = { add() {} }; return m; },
    control: { zoom: () => ({ addTo() {} }) },
    marker(at, o) { const m = layer(); m.at = at; m.o = o; m.addTo = function (g) { g.items.push(this); return this; }; return m; },
    divIcon: (o) => o, latLngBounds: (p) => p, polyline: (pts, st) => { const p = layer(); p.pts = pts; p.st = st; p.addTo = function (g) { g.items.push(this); layers.push(this); return this; }; return p; },
  };
  return { L, layers };
}
function load(L) { const ctx = { L, navigator: {} }; ctx.window = ctx; vm.runInNewContext(read("assets/app.map.js"), ctx); return ctx.PVMap; }

test("maps whose container left the page are closed (one live map per view, WebGL freed)", () => {
  const { L } = fakeL(), PVMap = load(L);
  const a = { isConnected: true }, b = { isConnected: true };
  const m1 = PVMap.create(a, { name: "plan" }), m2 = PVMap.create(b, { name: "discover" });
  assert.equal(PVMap.count(), 2);
  a.isConnected = false;
  assert.equal(PVMap.sweep(), 1);
  assert.equal(m1.removed, true);
  assert.equal(m2.removed, false);
  const kept = PVMap.create({ isConnected: false }, { persist: true });
  assert.equal(PVMap.sweep(), 0, "a persistent map is closed by its owner, not the registry");
  assert.equal(kept.removed, false);
});

test("each way of travelling has its own line; an estimate is dashed; a ferry is never drawn as walking", () => {
  const { L, layers } = fakeL(), PVMap = load(L);
  assert.equal(PVMap.routeStyle("walk", true).color, "#2b8a3e");
  assert.equal(PVMap.routeStyle("car", true).dashArray, null);
  assert.ok(PVMap.routeStyle("car", false).dashArray, "estimate");
  assert.notEqual(PVMap.routeStyle("ferry", true).color, PVMap.routeStyle("walk", true).color);
  const g = { items: [] };
  PVMap.drawRoute(g, [{ mode: "walk", points: [[1, 1], [1, 2]] }, { mode: "ferry", points: [[1, 2], [1, 3]] }]);
  assert.deepEqual(layers.map((l) => l.st.className), ["pv-route pv-route-walk", "pv-route pv-route-ferry"]);
});

test("the router splits a route into on-foot and boat stretches for the map", async () => {
  const tour = createTourRouter({ fetchSource: async () => ({ ok: true, json: async () => ({ routes: [{ geometry: { coordinates: [[18.11, 42.64], [18.12, 42.63], [18.122, 42.625]] }, legs: [{ distance: 2000, duration: 1800, steps: [
    { mode: "walking", distance: 300, geometry: { coordinates: [[18.11, 42.64], [18.112, 42.639]] } },
    { mode: "ferry", distance: 1500, name: "Lokrum", geometry: { coordinates: [[18.112, 42.639], [18.12, 42.63]] } },
    { mode: "walking", distance: 200, geometry: { coordinates: [[18.12, 42.63], [18.122, 42.625]] } }] }] }] }) }) });
  const out = await tour("walk", parsePoints("42.64,18.11|42.625,18.122"));
  assert.deepEqual(out.segments.map((s) => s.mode), ["walk", "ferry", "walk"]);
  assert.deepEqual(out.segments[1].points, [[42.639, 18.112], [42.63, 18.12]]);
  assert.match(read("src/server.js"), /keep\.wrap\("tour3"/);
});

test("dense points group into clusters; fitting leaves room for the toolbar and summary", () => {
  const { L } = fakeL(), PVMap = load(L);
  const map = L.map({ classList: {} }), layer = { items: [], clearLayers() { this.items = []; } };
  const pts = [{ lat: 42.640, lon: 18.110 }, { lat: 42.6401, lon: 18.1101 }, { lat: 42.6402, lon: 18.1102 }, { lat: 42.70, lon: 18.40 }];
  PVMap.cluster(map, layer, pts, { icon: () => ({}) });
  const clusters = layer.items.filter((m) => m.o.icon?.className === "pv-cluster");
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].o.icon.html, "<span>3</span>");
  assert.equal(layer.items.length, 2);
  const wrap = { querySelector: (s) => (s === ".xa-maptools" ? { offsetHeight: 50 } : s.includes("xa-mapsum") ? { offsetHeight: 30 } : null) };
  const m2 = L.map({ closest: () => wrap, classList: {} });
  PVMap.fitSmart(m2, [[1, 1], [2, 2]]);
  assert.deepEqual(JSON.parse(JSON.stringify(m2.fitted.paddingTopLeft)), [24, 70]);
  assert.deepEqual(JSON.parse(JSON.stringify(m2.fitted.paddingBottomRight)), [48, 54]);
});

test("the plan, mini, trip and discovery maps use the component; pages sweep old maps after each redraw", () => {
  const app = read("assets/app.js");
  assert.match(app, /XPMAP\.map=PVMap\.create\(el, \{name:'plan'/);
  assert.match(app, /PVMap\.create\(el, \{name:'mini', interactive:false\}\)/);
  assert.match(app, /TRIPMAP\.map=PVMap\.create\(TRIPMAP\.el/);
  assert.match(app, /XDMAP\.map=PVMap\.create\(el, \{name:'discover'\}\)/);
  assert.match(app, /PVMap\.cluster\(XDMAP\.map/);
  assert.match(app, /window\.PVMap\?\.sweep\(\)/);
  assert.match(app, /PVMap\.drawRoute\(XPMAP\.layer, ln\.segments/);
  assert.match(app, /PVMap\.select\(XPMAP\.marks/);
  assert.match(app, /line\(dep,arr,\{pts:exploreArc\(dep,arr,1\), mode:'flight'\}\)/);
  assert.match(read("index.html"), /app\.map\.js/);
});

test("a place to visit has Podavo's gold pin with its kind inside; a visited one a check", () => {
  const { L } = fakeL(), PVMap = load(L);
  assert.match(PVMap.placeIcon("church").html, /pv-place-drop[\s\S]*fa-church/);
  assert.match(PVMap.placeIcon("location-dot").html, /fa-star/, "no pin inside a pin");
  assert.match(PVMap.placeIcon("church", { done: true }).html, /fa-check/);
  const hotel = PVMap.placeIcon("bed", { hotel: true });
  assert.match(hotel.className, /^pv-place hotel$/, "the hotel is a pin of its own, not a visited place");
  assert.match(hotel.html, /fa-bed/);
});
