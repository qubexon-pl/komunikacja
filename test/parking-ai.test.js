"use strict";

// Car to the airport: is parking paid, and the average price for the trip's days (AI estimate in the background).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createParkingAi, SCHEMA } = require("../src/parking-ai");

test("estimate: days counted from the dates, average from the options when the model gives none, kept per airport and days", async () => {
  let calls = 0;
  const ai = createParkingAi({ llm: { enabled: () => true, askJson: async (ask) => { calls++; assert.equal(JSON.parse(ask.user).days, 3); return { averagePln: null, perDayPln: 45, options: [{ name: "P1 długoterminowy", pricePln: 120, note: "" }, { name: "Parking przy lotnisku", pricePln: 180, note: "shuttle" }], note: "Szacunek." }; } } });
  const r = await ai.estimate("u", { airport: { code: "krk" }, from: "2027-01-13", to: "2027-01-15", lang: "pl" });
  assert.equal(r.days, 3); assert.equal(r.averagePln, 150); assert.equal(r.perDayPln, 45); assert.equal(r.options.length, 2);
  const again = await ai.estimate("u", { airport: { code: "KRK" }, from: "2027-01-13", to: "2027-01-15", lang: "pl" });
  assert.equal(again.cached, true); assert.equal(calls, 1);
  await assert.rejects(ai.estimate("u", { airport: { code: "KRK" } }), /daty/);
  assert.deepEqual(SCHEMA.required, ["averagePln", "perDayPln", "options", "note"]);
});

test("wiring: endpoint through the Zapytaj route; question, costs row, saved answer", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "src", "server.js"), "utf8"), app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
  assert.match(server, /parkingAi: createParkingAi\(\{ llm: aiAgents\.wrap\(llm, "ask"\) \}\)/);
  assert.match(server, /segments\[2\] === "parking"\) \{\n\s+await serveParkingAi\(req, res, parkingAi\);/);
  assert.match(app, /Zostawiasz auto przy lotnisku \$\{f\.from\}\. Parking będzie płatny\?/);
  assert.match(app, /parkLoad\(P, f\); \/\/ szacunek liczy się w tle/);
  assert.match(app, /if\(P\.park==='paid'\) add\(g,'square-parking'/);
  assert.match(app, /\.\.\.\(P\.park\?\{park:P\.park\}:\{\}\)/);
  assert.match(app, /if\(R\.park\) P\.park=R\.park;/);
});
