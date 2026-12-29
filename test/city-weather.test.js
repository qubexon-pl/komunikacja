"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const app = readFileSync(join(__dirname, "..", "assets", "app.js"), "utf8").replace(/\r\n/g, "\n");
const part = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// Weather code of the page with a city bar that can be shown (Komunikacja) or hidden (every other page).
function page({ answer = async () => ({ current: { temperature_2m: 5 } }) } = {}) {
  const tabs = { hidden: false }, asked = [], drawn = [];
  const ctx = {
    CFG: {}, TCITY: { name: "Rzeszów" }, RZ_CITY: { name: "Rzeszów", centre: [50.0413, 21.999] },
    TXC: { byName: new Map([["Kraków", { name: "Kraków", centre: [50.0614, 19.9366] }], ["Gdańsk", { name: "Gdańsk", centre: [54.352, 18.6466] }]]) },
    RAIL_NAMES: new Map([[1, "Sanok"]]), RAIL_BY_NAME: new Map([["Sanok", [49.5607, 22.2076]]]), cityStations: (name) => (name === "Sanok" ? [{ name: "Sanok", id: 1 }] : []),
    WX: { local: true, data: { place: "Tyczyn" }, spot: {} }, L2: (pl) => pl, esc: (s) => s, URLSearchParams, TextDecoder, Date, clearTimeout, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; }, console: { warn() {} },
    document: { getElementById: () => tabs },
    fetchTimeout: async (url) => { asked.push(url); return new TextEncoder().encode(JSON.stringify(await answer(url))); }
  };
  ctx.renderWeather = () => drawn.push(ctx.weatherTitle());
  vm.createContext(ctx);
  vm.runInContext(part("const WXC=new Map()", "// Strona zainstalowana na ekranie głównym") + "\nwxReady=true; this.saved=WXC;", ctx);
  return { ctx, tabs, asked, drawn };
}

test("picking a city in Komunikacja shows that city's weather, and other pages keep the traveller's own place", async () => {
  const { ctx, tabs, asked, drawn } = page();
  ctx.TCITY.name = "Kraków"; ctx.followCityWeather(); await settle();
  assert.deepEqual(asked, ["/api/weather/now?lat=50.06&lon=19.94"]);
  assert.equal(drawn.at(-1), "Pogoda: Kraków");
  tabs.hidden = true; ctx.followCityWeather();
  assert.equal(drawn.at(-1), "Pogoda: Tyczyn");
  tabs.hidden = false; ctx.followCityWeather(); await settle();
  assert.equal(drawn.at(-1), "Pogoda: Kraków");
  assert.equal(asked.length, 1, "a fresh answer is used again");
});

test("a town with trains only takes its main station's position", async () => {
  const { ctx, asked } = page();
  ctx.TCITY.name = "Sanok"; ctx.followCityWeather(); await settle();
  assert.deepEqual(asked, ["/api/weather/now?lat=49.56&lon=22.21"]);
});

test("a slow answer for the previous city does not redraw the page, and a failure is said, not replaced by another town", async () => {
  let release;
  const { ctx, drawn } = page({ answer: (url) => (url.includes("lat=50.06") ? new Promise((r) => { release = () => r({ current: {} }); }) : Promise.reject(new Error("503"))) });
  ctx.TCITY.name = "Kraków"; ctx.followCityWeather(); await settle();
  ctx.TCITY.name = "Gdańsk"; ctx.followCityWeather(); await settle();
  const before = drawn.length;
  release(); await settle();
  assert.equal(drawn.length, before);
  assert.equal(ctx.saved.get("Gdańsk").err, "Brak danych pogodowych");
  assert.equal(ctx.saved.get("Gdańsk").data, null);
});

test("when our server fails, the browser asks Open-Meteo itself for the city", async () => {
  const { ctx, asked } = page({ answer: (url) => (url.startsWith("/api/") ? Promise.reject(new Error("502")) : { current: { temperature_2m: 3 } }) });
  ctx.TCITY.name = "Kraków"; ctx.followCityWeather(); await settle();
  assert.equal(asked.length, 2);
  assert.match(asked[1], /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=50\.06&longitude=19\.94&/);
  assert.equal(ctx.saved.get("Kraków").data.current.temperature_2m, 3);
  assert.equal(ctx.saved.get("Kraków").err, null);
});

test("the weather is checked on every page and city change", () => {
  assert.match(part("function syncNav(", "function transitHead("), /followCityWeather\(\)/);
  assert.match(part("function showCity(", "function nearestTransitCity("), /followCityWeather\(\)/);
});
