"use strict";

// Przygotowanie do wyjazdu → Propozycje AI (src/packing-ai.js) and W okolicy → Szukaj / Zapytaj AI / actions.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createPackingAi, weatherLine } = require("../src/packing-ai");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

const fakeLlm = (reply, seen) => ({ enabled: () => true, model: () => "m", label: () => "test", askJson: async (q) => { seen.push(JSON.parse(q.user)); return reply; } });

test("the server reads the forecast for the trip days, sends the facts and drops items already on the list", async () => {
  const seen = [], asked = [];
  const forecast = async (q) => { asked.push(q); return { days: [{ day: "2027-04-07", min: 9.4, max: 20.6, rainChance: 70, rainMm: 4, windKmh: 12 }, { day: "2027-04-08", min: 11, max: 21, rainChance: 10, rainMm: 0, windKmh: 45 }] }; };
  const ai = createPackingAi({ forecast, llm: fakeLlm({ note: "Ciepło w dzień, chłodno wieczorem.", items: [
    { group: "clothes", text: "Lekki sweter", why: "9°C wieczorem" }, { group: "clothes", text: "Piżama", why: "dup" }, { group: "weird", text: "Parasolka", why: "deszcz" }, { group: "docs", text: "Parasolka", why: "dup in answer" }] }, seen) });
  const r = await ai.suggest("u1", { city: "Rzym", country: "Włochy", lat: 41.89, lon: 12.48, day: "2027-04-07", back: "2027-04-11", nights: 4, plane: true, have: ["Piżama", "Telefon i ładowarka"], places: ["Koloseum"], lang: "pl" });
  assert.deepEqual(asked[0], { lat: 41.89, lon: 12.48, from: "2027-04-07", to: "2027-04-11" });
  assert.equal(seen[0].forecast.length, 2);
  assert.deepEqual(seen[0].alreadyOnList, ["Piżama", "Telefon i ładowarka"]);
  assert.deepEqual(r.items.map((x) => [x.group, x.text]), [["clothes", "Lekki sweter"], ["other", "Parasolka"]]);
  assert.equal(r.weather, "9–21°C · deszcz możliwy w 1 z 2 dni · wietrznie");
});

test("without a forecast yet the answer says from when it will exist; limits and switches", async () => {
  const seen = [];
  const ai = createPackingAi({ forecast: async () => ({ days: [], availableFrom: "2027-03-27" }), llm: fakeLlm({ note: "x", items: [] }, seen), now: () => 1 });
  const r = await ai.suggest("u", { city: "Rzym", lat: 41.9, lon: 12.5, day: "2027-04-07", back: "2027-04-11" });
  assert.equal(r.forecastFrom, "2027-03-27");
  assert.equal(seen[0].forecastFrom, "2027-03-27");
  await assert.rejects(ai.suggest("u", {}), /Podaj miejsce/);
  for (let i = 0; i < 9; i++) await ai.suggest("u", { city: "Rzym" });
  await assert.rejects(ai.suggest("u", { city: "Rzym" }), (e) => e.status === 429);
  await assert.rejects(createPackingAi({ llm: { enabled: () => false } }).suggest("u", { city: "Rzym" }), (e) => e.status === 503);
  assert.equal(weatherLine([], "pl"), "");
});

test("the server exposes POST /api/ai/packing for signed-in users, using the 'ask' model", () => {
  const s = read("src/server.js");
  assert.match(s, /segments\[2\] === "packing"\) \{\n\s+await servePackingAi\(req, res, packingAi\);/);
  assert.match(s, /packingAi: createPackingAi\(\{ llm: aiAgents\.wrap\(llm, "ask"\), forecast:/);
});

test("Packing has one way to ask the AI: the Zapytaj chat, which suggests packing for the weather and adds items to the list", () => {
  const app = read("assets/app.js");
  assert.doesNotMatch(app, /prepAiHtml|data-prepai/, "no separate AI card on the packing tab");
  assert.match(app, /fetch\('\/api\/ai\/packing'/);
  assert.match(app, /pack:edit&&f\.trip\?\{q:packQ\(\), first:twTabOf\(f\)==='docs'\}:null/);
  assert.match(app, /x\.group==='docs'\?\(prep\.docs=/);
  assert.match(read("assets/app.tripdash.css"), /\.tp-sheet-prep\{--tp-accent:#F2A43A; --tp-sheet-bg:#F2F4F7\}/);
});

test("the chat offers packing first on the packing tab, last elsewhere, and lists the items with Add buttons", () => {
  const ctx = {}; require("node:vm").runInNewContext(read("assets/app.explore.js"), ctx);
  const ask = (o) => ctx.PVX.askHtml({ chat: true, t: (pl) => pl, ...o }), q = "Co jeszcze zabrać?";
  assert.match(ask({ pack: { q, first: true } }), /<div class="xp-ex"><button[^>]*data-xp-ask-pack/);
  assert.match(ask({ pack: { q } }), /data-xp-ask-ex[\s\S]*data-xp-ask-pack/);
  assert.doesNotMatch(ask({}), /data-xp-ask-pack/);
  const turn = { q, a: "Zimno.", pack: [{ text: "<b>Czapka", why: "mróz" }, { text: "Szalik", on: true }, { text: "Parasol" }] };
  const got = ask({ pack: { q, first: true }, thread: [turn] });
  assert.match(got, /&lt;b&gt;Czapka[\s\S]*data-xp-pack-add="0:0"[\s\S]*Na liście[\s\S]*data-xp-pack-add="0:2"[\s\S]*data-xp-pack-add="0:all"[^>]*>[\s\S]*Dodaj wszystkie \(2\)/);
  assert.doesNotMatch(got, /data-xp-ask-pack/, "not offered again right under its own answer");
  assert.match(ask({ pack: { q, first: true }, thread: [turn, { q: "a", a: "b" }] }), /data-xp-ask-pack/);
  assert.doesNotMatch(ask({ edit: false, thread: [turn] }), /data-xp-pack-add/);
});

test("the weather badge in the trip header is white on dark; the top bar's chip style stays in the top bar", () => {
  assert.match(read("assets/app.ref.css"), /\.tw-head \.tw-wx \.wx-chip :is\(b,small,i\)\{color:#fff\}/);
  assert.doesNotMatch(read("assets/app.shell.css"), /^\s*\.wx-chip/m);
});

test("W okolicy: nothing before Szukaj, Zapytaj AI, and Google Maps / Ustaw jako cel at every place", () => {
  const app = read("assets/app.js");
  assert.doesNotMatch(app, /if\(!TRN\.asked\)\{ setTimeout\(\(\)=>trSearch\(f,c\),0\); \}/, "no automatic search");
  assert.match(app, /if\(key==='transit' && TRIPV\.sheet!=='transit'\) trReset\(\);/);
  assert.match(app, /data-trn-ai/);
  assert.match(app, /https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=\$\{encodeURIComponent\(query\)\}/);
  assert.match(app, /function trSetDest\(f, c, place\)\{\n  XP\.moreTab='transit'; TRIPV\.city=true;/);
  assert.match(app, /if\(place\.lat!=null\) setEnd\('to', \[\+place\.lat, \+place\.lon\], place\.name, true\);/);
});

test("AI places carry GPS (kept only near the chosen point); no city transport → on foot and by taxi instead of an error", () => {
  const { SCHEMA } = require("../src/city-ask");
  assert.deepEqual(SCHEMA.properties.places.items.required, ["id", "name", "why", "lat", "lon", "day", "minutes", "tip"]);
  const app = read("assets/app.js");
  assert.match(app, /const reach=Math\.max\(TRN\.radius\*3, 15\)\*1000, near=/);
  assert.match(app, /trSetDest\(f,c,p\.lat!=null\?\{name:p\.name, lat:p\.lat, lon:p\.lon\}:\{name:p\.name\}\)/);
  assert.match(app, /Pieszo ok\. \$\{fmtDuration\(wm\)\}/);
  assert.match(app, /Nie mamy rozkładów komunikacji miejskiej w tym mieście\./);
  assert.match(app, /class="btn-ghost tr-askai" data-trn-ai/, "not the .tr-ai class that adds a top margin");
});
