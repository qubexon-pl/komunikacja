"use strict";

// Zapytaj Pod.AI as a short chat: about one place the answer tells a bit about it and suggests a trip day, minutes
// and a tip; only days of the trip are kept, odd minutes are dropped.
const assert = require("node:assert/strict");
const test = require("node:test");
const { createCityAsk, SCHEMA } = require("../src/city-ask");

const llm = (raw, seen) => ({ enabled: () => true, model: () => "m", label: () => "l", askJson: async (ask) => { seen.push(JSON.parse(ask.user)); seen.system = ask.system; return raw; } });

test("a place gets a suggested day, minutes and a tip; the model sees the days with what is planned", async () => {
  const seen = [];
  const ask = createCityAsk({ llm: llm({ answer: "Notting Hill to kolorowa dzielnica… Dodać na czwartek?", places: [
    { id: "", name: "Notting Hill", why: "kolorowe domy", lat: 51.509, lon: -0.196, day: "2027-01-14", minutes: 90, tip: "rano, potem Hyde Park" },
    { id: "", name: "Gdzieś", why: "", lat: null, lon: null, day: "2030-01-01", minutes: 5000, tip: "" }] }, seen) });
  const r = await ask.ask("u", { question: "Czy warto zobaczyć Notting Hill?", city: "Londyn", history: [{ q: "a", a: "b" }],
    days: [{ date: "2027-01-14", planned: ["Hyde Park"] }, { date: "bad", planned: [] }] });
  assert.equal(r.places[0].day, "2027-01-14"); assert.equal(r.places[0].minutes, 90); assert.equal(r.places[0].tip, "rano, potem Hyde Park");
  assert.equal(r.places[1].day, undefined, "not a trip day"); assert.equal(r.places[1].minutes, undefined);
  assert.equal(JSON.stringify(seen[0].tripDaysPlan), JSON.stringify([{ date: "2027-01-14", planned: ["Hyde Park"] }]));
  assert.equal(seen[0].earlier.length, 1);
  assert.match(seen.system, /end the answer with one short question whether to add it to the plan/);
});

test("the schema asks for day, minutes and tip", () => {
  assert.deepEqual(SCHEMA.properties.places.items.required, ["id", "name", "why", "lat", "lon", "day", "minutes", "tip"]);
});

test("trip page: the Zapytaj button opens the Pod.AI chat; a suggestion adds the place to the suggested day", () => {
  const fs = require("node:fs"), path = require("node:path");
  const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8"), ex = fs.readFileSync(path.join(__dirname, "..", "assets", "app.explore.js"), "utf8");
  assert.match(app, /class="xa-fab" data-xp-chat-open/);
  assert.match(app, /\$\{XP\.chatOpen&&ask\?xpChatHtml\(f,c,plan,byId,inPlan,edit\):''\}/);
  assert.match(app, /days:\(\(\)=>\{ const pl=window\.PVP&&!f\.shared\?expPlan\(f,localKey\(c\)\):null; return xpTripDays\(f\)\.map\(d=>\(\{date:d\.value, planned:/);
  assert.match(app, /if\(day\) PVP\.assign\(plan, mine\.id, day\);/);
  assert.match(app, /const \[hi,pi,day\]=b\.dataset\.xpAskAdd\.split\(':'\); xpAskAdd\(f,\+hi,\+pi,day\|\|''\);/);
  assert.match(ex, /data-xp-ask-add="\$\{hi\}:\$\{pi\}:\$\{esc\(p\.day\)\}"/);
});
