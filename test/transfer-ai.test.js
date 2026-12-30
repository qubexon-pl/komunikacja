"use strict";

// Z lotniska do noclegu → Plan AI (src/transfer-ai.js): the planner's model, no agent; stops with checked coordinates.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createTransferAi } = require("../src/transfer-ai");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

const answer = {
  summary: "Najszybciej: Stansted Express i linia Circle.",
  options: [{ title: "Stansted Express + Circle line", minMinutes: 65, maxMinutes: 80, cost: "od £9.90 + £2.80", steps: [
    { mode: "rail", from: "Stansted Airport", to: "Liverpool Street", line: "Stansted Express", direction: "London Liverpool Street", minutes: 48, howto: "Pociągi co 15 min.", fromLat: 51.888, fromLon: 0.262, toLat: 51.5178, toLon: -0.0823 },
    { mode: "metro", from: "Liverpool Street", to: "Edgware Road", line: "Circle line", direction: "zachód", minutes: 18, howto: "Żółta linia.", fromLat: null, fromLon: null, toLat: 48.85, toLon: 2.35 },
    { mode: "walk", from: "Edgware Road", to: "Hilton London Metropole", line: "", direction: "", minutes: 3, howto: "Hotel naprzeciwko.", fromLat: null, fromLon: null, toLat: null, toLon: null },
  ] }],
  tickets: ["Stansted Express od £9.90.", "Metro: zbliżeniowo."], tips: ["Oyster nie działa na lotnisko."],
};

test("the planner's base model (no agent) answers; stops keep plausible coordinates, others are looked up; cached", async () => {
  const asked = [], looked = [];
  const llm = { enabled: () => true, model: () => "m", label: () => "test", askJson: async (q) => { asked.push(q); return answer; } };
  const ai = createTransferAi({ llm, locate: async (q) => { looked.push(q); return q.startsWith("Edgware Road") ? [51.5199, -0.1679] : null; } });
  const body = { airport: { code: "STN", name: "London Stansted", city: "Londyn", lat: 51.885, lon: 0.235 }, target: { kind: "hotel", name: "Hilton London Metropole", address: "225 Edgware Rd", lat: 51.5197, lon: -0.1726 }, arrival: "2027-01-10T17:35", people: 2, wish: "Stansted Express", lang: "pl" };
  const r = await ai.plan("u1", body);
  assert.equal(asked.length, 1);
  assert.equal(JSON.parse(asked[0].user).wish, "Stansted Express");
  const [rail, metro, walk] = r.options[0].steps;
  assert.deepEqual(rail.fromAt, [51.885, 0.235], "starts at the airport");
  assert.deepEqual(rail.toAt, [51.5178, -0.0823], "model's coordinates kept when plausible");
  assert.deepEqual(metro.toAt, [51.5199, -0.1679], "Paris coordinates rejected, looked up by name near the city");
  assert.deepEqual(looked, ["Edgware Road, Londyn"]);
  assert.deepEqual(walk.toAt, [51.5197, -0.1726], "the last step ends at the hotel");
  assert.deepEqual(r.tickets, answer.tickets);
  const again = await ai.plan("u2", body);
  assert.equal(again.cached, true);
  assert.equal(asked.length, 1, "the same question is not asked twice");
});

test("limits and validation", async () => {
  const llm = { enabled: () => true, model: () => "m", label: () => "t", askJson: async () => answer };
  const ai = createTransferAi({ llm, now: () => 1 });
  await assert.rejects(ai.plan("u", { airport: { code: "STN" }, target: { lat: 51.5, lon: -0.1 } }), /lotniska/);
  await assert.rejects(ai.plan("u", { airport: { code: "STN", lat: 51.9, lon: 0.2 } }), /docelowego/);
  for (let i = 0; i < 12; i++) await ai.plan("u", { airport: { code: "STN", lat: 51.9, lon: 0.2 }, target: { lat: 51.5, lon: -0.1 }, wish: `w${i}` });
  await assert.rejects(ai.plan("u", { airport: { code: "STN", lat: 51.9, lon: 0.2 }, target: { lat: 51.5, lon: -0.1 }, wish: "x" }), (e) => e.status === 429);
  await assert.rejects(createTransferAi({ llm: { enabled: () => false } }).plan("u", {}), (e) => e.status === 503);
});

test("wired with the shared model and shown in the transfer step, with map stops and 'Wybierz ten dojazd'", () => {
  const server = read("src/server.js");
  assert.match(server, /transferAi: \(\(\) => \{ const geo = createGeocoder\(\); return createTransferAi\(\{ llm: aiAgents\.wrap\(llm, "ask"\), locate:/, "the same route to AI as Zapytaj and packing");
  assert.match(server, /segments\[2\] === "transfer"\) \{\n\s+await serveTransferAi\(req, res, transferAi\);/);
  const app = read("assets/app.js");
  assert.match(app, /airLegBody\(T,f\)\)\+xferAiHtml\(f,T\)\);/);
  assert.match(app, /fetch\('\/api\/ai\/transfer'/);
  assert.match(app, /shown=TRIPV\.xaiPreview\?\.tid===TRIPV\.id\?TRIPV\.xaiPreview:null, xai=shown&&!shown\.back\?shown\.option:T\.xferAi;/);
  assert.match(app, /f\.trip=\{\.\.\.T, xferAi:\{title:o\.title/);
});
