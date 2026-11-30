"use strict";

// Stage 7: shared place catalogue, provider guard (rate limit, shared requests, retries with backoff, circuit
// breaker), discovery that uses the catalogue first and degrades to stored data, and custom places from map links.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { fromAttraction, fromOsm, dedupe, norm, createPlaceCatalog } = require("../src/place-catalog");
const { createProviderGuard } = require("../src/provider-guard");
const { createDiscoverPlaces, markHidden } = require("../src/discover-places");
const { kindOf } = require("../src/nearby");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const j = (x) => JSON.parse(JSON.stringify(x));

test("one place from two providers becomes one record with a Wikidata key and the OSM id kept", () => {
  const wiki = fromAttraction({ id: "pl:1", wikidata: "Q1", title: "Twierdza Lovrijenac", lat: 42.6406, lon: 18.1037, kind: "castle", views: 900, url: "https://pl.wikipedia.org/wiki/L", image: "https://upload.wikimedia.org/x.jpg" }, "pl");
  const osm = fromOsm({ id: "w55", name: "Twierdza Lovrijenac", cat: "sight", lat: 42.6407, lon: 18.1038, openingHours: "Mo-Su 08:00-19:00", wheelchair: "no" }, "pl");
  const [one, ...rest] = dedupe([osm, wiki]);
  assert.equal(rest.length, 0);
  assert.equal(one.key, "wd:Q1");
  assert.equal(one.altKey, "osm:w55");
  assert.equal(one.openingHours, "Mo-Su 08:00-19:00");
  assert.equal(one.category, "history");
  assert.equal(norm("Šetalište Łazienki"), "setaliste lazienki");
  assert.equal(dedupe([osm, fromOsm({ id: "n9", name: "Twierdza Lovrijenac", cat: "sight", lat: 42.70, lon: 18.2 }, "pl")]).length, 2, "same name far away is another place");
});

test("before the migration the catalogue says it is not there instead of failing", async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => { throw new Error("Invalid object name 'dbo.Place'."); } }) };
  const c = createPlaceCatalog(pool);
  assert.equal(await c.near({ lat: 1, lon: 1 }), null);
  assert.equal(c.available(), false);
  assert.equal(await c.upsert([fromOsm({ id: "n1", name: "A", cat: "sight", lat: 1, lon: 1 }, "pl")]), 0);
  assert.match(read("database/schema.sql"), /CREATE TABLE dbo\.Place/);
});

test("the provider guard limits, shares, retries with backoff and switches off a failing provider", async () => {
  let t = 0, calls = 0; const waits = [];
  const g = createProviderGuard("x", { perMinute: 3, retries: 2, backoffMs: 100, failures: 2, openMs: 1000, now: () => t, sleep: async (ms) => { waits.push(ms); } });
  const slow = () => { calls += 1; return new Promise((r) => setTimeout(() => r("ok"), 5)); };
  const [a, b] = await Promise.all([g.run("k", slow), g.run("k", slow)]);
  assert.equal(a, "ok"); assert.equal(b, "ok"); assert.equal(calls, 1, "the same request in flight is shared");
  await assert.rejects(g.run("bad", async () => { throw Object.assign(new Error("down"), { status: 503 }); }));
  assert.deepEqual(waits, [100, 200], "exponential backoff");
  await assert.rejects(g.run("bad2", async () => { throw new Error("down"); }), /down/);
  await assert.rejects(g.run("any", async () => "x"), /switched off/);
  t = 5000;
  await assert.rejects(g.run("rate", async () => "x"), /too many/, "3 calls already this minute");
  t = 70000;
  assert.equal(await g.run("later", async () => "x"), "x");
});

test("discovery answers from the catalogue when it is fresh, asks the provider otherwise, and degrades to stored data", async () => {
  const stored = Array.from({ length: 9 }, (_, i) => ({ key: `osm:n${i}`, name: `P${i}`, category: "history", lat: 42.64, lon: 18.11, source: "osm", fetchedAt: new Date().toISOString(), km: 0.2 }));
  let asked = 0;
  const catalog = { near: async () => stored, upsert: async () => 0 };
  const nearby = async () => { asked += 1; return { places: [] }; };
  const d = createDiscoverPlaces({ catalog, nearby });
  const r1 = await d.discover({ lat: 42.64, lon: 18.11, cats: ["history"] });
  assert.equal(asked, 0, "fresh catalogue — no provider call");
  assert.equal(r1.places.length, 9);
  await d.discover({ lat: 42.64, lon: 18.11, cats: ["history"], refresh: true });
  assert.equal(asked, 1, "refresh asks the provider");
  const down = createDiscoverPlaces({ catalog: { near: async () => stored.slice(0, 3), upsert: async () => 0 }, nearby: async () => { throw new Error("busy"); }, guard: createProviderGuard("osm", { retries: 0 }) });
  const r2 = await down.discover({ lat: 42.64, lon: 18.11, cats: ["history", "beach"] }); // no beach stored → provider asked (none stored ≠ none there)
  assert.equal(r2.freshness.stale, true);
  assert.equal(r2.places.length, 3);
  assert.match(r2.message, /Wyświetlamy wcześniej zapisane miejsca/);
  const none = createDiscoverPlaces({ catalog: { near: async () => [], upsert: async () => 0 }, nearby: async () => { throw new Error("busy"); }, guard: createProviderGuard("osm", { retries: 0 }) });
  await assert.rejects(none.discover({ lat: 1, lon: 1, cats: ["beach"] }), (e) => e.status === 503 && /Nie udało się odświeżyć miejsc/.test(e.message));
});

test("hidden gems are the lesser-known ones, never food or shopping; the new kinds classify when asked", () => {
  const list = markHidden([...Array.from({ length: 6 }, (_, i) => ({ source: "wikipedia", category: "history", popularity: (i + 1) * 100 })), { source: "osm", category: "food" }]);
  assert.equal(list.filter((p) => p.hidden).length, 3);
  assert.equal(list.at(-1).hidden, false);
  assert.equal(kindOf({ tourism: "zoo" }), "park", "unchanged for existing callers");
  assert.equal(kindOf({ tourism: "zoo" }, ["family"]), "family");
  assert.equal(kindOf({ natural: "beach" }), "beach");
});

test("custom places from map links and coordinates; the discovery screen", () => {
  const ctx = { URLSearchParams, encodeURIComponent };
  vm.runInNewContext(read("assets/app.explore.js"), ctx); vm.runInNewContext(read("assets/app.places.js"), ctx);
  const { PVP } = ctx, t = (pl) => pl;
  assert.deepEqual(j(PVP.parseMapLink("https://www.google.com/maps/place/Lokrum/@42.6260,18.1210,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d42.6255!4d18.1222")), { lat: 42.6255, lon: 18.1222 });
  assert.deepEqual(j(PVP.parseMapLink("https://maps.google.com/?q=42.64,18.11")), { lat: 42.64, lon: 18.11 });
  assert.deepEqual(j(PVP.parseMapLink("https://www.openstreetmap.org/#map=17/42.64103/18.10862")), { lat: 42.64103, lon: 18.10862 });
  assert.deepEqual(j(PVP.parseMapLink("geo:42.64,18.11")), { lat: 42.64, lon: 18.11 });
  assert.deepEqual(j(PVP.parseMapLink("42.6411, 18.1100")), { lat: 42.6411, lon: 18.11 });
  assert.equal(PVP.parseMapLink("Stare Miasto"), null);
  const html = PVP.discoverHtml({ cats: ["history"], data: { places: [{ key: "wd:Q1", name: "Lovrijenac", category: "history", visitMin: 45, km: 0.4, openingHours: "08-19", source: "wikipedia", sourceUrl: "https://pl.wikipedia.org/x" }], freshness: { oldest: new Date().toISOString(), stale: false }, attribution: "© OSM" }, open: "wd:Q1", saved: new Set(), hasHome: true, t });
  for (const s of ["data-disc-from=\"me\"", "data-disc-radius", "data-disc-cat=\"beach\"", "data-disc-cat=\"hidden\"", "data-disc-save=\"wd:Q1\"", "Odśwież informacje", "Informacje z dziś", "sprawdź przed wyjściem"]) assert.ok(html.includes(s), s);
  const app = read("assets/app.js");
  assert.match(app, /\/api\/places\/discover\?/);
  assert.match(app, /XDISC\.ctl\?\.abort\(\)/, "an outdated request is cancelled");
  assert.match(app, /parseMapLink\(name\)/);
  assert.match(read("src/server.js"), /catalogue\(\(answer\?\.attractions/, "attraction answers fill the shared catalogue");
});
