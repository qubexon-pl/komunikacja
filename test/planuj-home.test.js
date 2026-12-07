"use strict";
// Phase 2a (docs/DESKTOP_MODERNIZATION.md): sections under the Planuj search form, from stored data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function load() { const ctx = {}; vm.runInNewContext(read("assets/app.home.js"), ctx); return ctx.PVH; }
const mk = (code, city, country, price, o = {}) => ({ code, city, country, flightPln: price, outbound: { from: "KRK", to: code, day: "2026-12-10" }, ret: o.ret ? { day: "2026-12-12" } : null, weather: o.max != null ? { min: o.max - 5, max: o.max, code: 1 } : null });

test("warm places need a real forecast and are sorted warmest first; Poland and cold places stay out", () => {
  const H = load();
  const got = H.warm({ destinations: [mk("CPH", "Kopenhaga", "Dania", 87, { max: 4 }), mk("TFS", "Teneryfa", "Hiszpania", 199, { max: 23 }), mk("PFO", "Pafos", "Cypr", 149, { max: 19 }), mk("LIS", "Lizbona", "Portugalia", 121), mk("GDN", "Gdańsk", "Polska", 99, { max: 20 })] });
  assert.deepEqual(got.map((d) => d.code), ["TFS", "PFO"]);
});

test("deals skip places already shown as warm; Poland has its own section", () => {
  const H = load();
  const near = { destinations: [mk("CPH", "Kopenhaga", "Dania", 87), mk("TFS", "Teneryfa", "Hiszpania", 199, { max: 23 }), mk("GDN", "Gdańsk", "Polska", 99)] };
  assert.deepEqual(H.deals(near, new Set(["TFS"])).map((d) => d.code), ["CPH"]);
  assert.deepEqual(H.poland(near).map((d) => d.code), ["GDN"]);
});

test("weekend in Europe: return flights only, outside Europe left out", () => {
  const H = load();
  const got = H.weekend({ destinations: [mk("BGY", "Mediolan", "Włochy", 289, { ret: true }), mk("TLV", "Tel Awiw", "Izrael", 500, { ret: true }), mk("CPH", "Kopenhaga", "Dania", 87)] });
  assert.deepEqual(got.map((d) => d.code), ["BGY"]);
});

test("next Friday from any day, and Friday itself", () => {
  const H = load();
  assert.equal(H.nextFriday("2026-12-07"), "2026-12-11"); // Monday
  assert.equal(H.nextFriday("2026-12-11"), "2026-12-11"); // Friday
  assert.equal(H.nextFriday("2026-12-12"), "2026-12-18"); // Saturday
  assert.equal(H.nextFriday("bad"), "");
});

test("no data, no sections: nothing is rendered rather than an empty shell", () => {
  const H = load();
  assert.equal(H.home({ near: null, weekend: null, trips: [], recent: [] }), "");
  assert.equal(H.home({ near: { destinations: [] }, weekend: { destinations: [] }, trips: [], recent: [] }), "");
});

test("cards say where the price comes from, one-way or return, per person; HTML is escaped", () => {
  const H = load();
  const html = H.home({ near: { collectedAt: "2026-12-07T06:00:00Z", originAirports: [{ code: "KRK" }], destinations: [mk("CPH", "<b>K</b>", "Dania", 87)] }, weekend: null, trips: [], recent: [] }, { t: (pl) => pl });
  assert.match(html, /Okazje z Twojej okolicy/);
  assert.match(html, /87 zł<\/b> <small>w jedną stronę · 1 os\./);
  assert.match(html, /Ceny z zapisanych wyszukiwań linii lotniczych/);
  assert.match(html, /&lt;b&gt;K&lt;\/b&gt;/);
  assert.doesNotMatch(html, /Gdzie jest teraz ciepło/, "no forecast, no warm section");
});

test("saved trips and recent searches; a trip without dates says Termin do ustalenia", () => {
  const H = load();
  const html = H.home({ near: null, weekend: null, trips: [{ title: "Rzym 2027", to: "Rzym", day: "", back: "", booked: true, tid: "t1", inDays: null }], recent: [{ from: "Rzeszów", to: "Kraków", day: "" }] }, { t: (pl) => pl });
  assert.match(html, /Kontynuuj planowanie/);
  assert.match(html, /data-trip-open="t1" href="\/trip\?id=t1"/);
  assert.match(html, /Termin do ustalenia/);
  assert.match(html, /Ostatnie wyszukiwania[\s\S]*data-home-recent="0"[\s\S]*Rzeszów → Kraków/);
  assert.match(html, /data-home-clear/);
});

test("wiring: desktop only, loaded before app.js, cached offline, searches remembered", () => {
  const html = read("index.html"), js = read("assets/app.js");
  assert.ok(html.indexOf("/assets/app.home.js") > 0 && html.indexOf("/assets/app.home.js") < html.indexOf("/assets/app.js"));
  assert.match(html, /<div id="planHome" class="pv-home only-plan" hidden><\/div>/);
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.home\.js'/);
  assert.match(js, /var HOME_MQ=matchMedia\('\(min-width:1024px\)'\)/);
  assert.match(js, /const on=HOME_MQ\.matches && S\.agency==='podroz' && !S\.sub;/);
  assert.match(js, /rememberSearch\(\{from:places\[0\]\.label, to:last\.to/);
  const css = read("assets/app.shell.css");
  assert.match(css, /^\.pv-home\{ display:none; \}/m, "phones never show it");
  assert.match(css, /#planResults:not\(:empty\) ~ \.pv-home\{ display:none !important; \}/, "results replace the sections");
});
