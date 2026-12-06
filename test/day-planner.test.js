"use strict";

// Stage 5: the hybrid AI day planner. The model only groups places, suggests visit times and extra places from the
// given list and explains; the server enforces the guarantees; the browser orders, times and previews.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createDayPlanner, cleanInput, sanitize } = require("../src/day-planner");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const D1 = "2026-12-03", D2 = "2026-12-04";
const BODY = {
  city: "Dubrownik", scope: "all", days: [{ day: D1, minutes: 300 }, { day: D2, minutes: 360 }],
  places: [
    { id: "a1", name: "Stradun", priority: "must", min: 30, lat: 42.64, lon: 18.11 },
    { id: "a2", name: "Lokrum", min: 180, lat: 42.62, lon: 18.12, fixed: { day: D2, time: "10:00" } },
    { id: "a3", name: "Mury", min: 90, lat: 42.642, lon: 18.107, visited: true, day: D1 },
    { id: "a4", name: "Cavtat", min: 120, day: "2026-12-10" },
  ],
  candidates: [{ id: "w9", name: "Lovrijenac", lat: 42.64, lon: 18.104 }, { id: "a1", name: "dup" }],
};

test("the server keeps bookings and visited places, only known ids, and loses nothing", () => {
  const input = cleanInput(BODY);
  assert.equal(input.candidates.length, 1, "a candidate that is already collected is dropped");
  const raw = { days: [{ day: D1, title: "Stare Miasto", why: "blisko", placeIds: ["a1", "a2", "zzz"], addIds: ["w9", "nope"] }, { day: "2030-01-01", title: "x", why: "", placeIds: ["a1"], addIds: [] }],
    unassigned: [], durations: [{ id: "a2", minutes: 150, why: "realnie" }, { id: "a1", minutes: 1000, why: "" }], summary: "OK" };
  const out = sanitize(raw, input);
  const d1 = out.days.find((d) => d.day === D1), d2 = out.days.find((d) => d.day === D2);
  assert.ok(d2.ids.includes("a2"), "the booking stays on its day even if the model moved it");
  assert.ok(d1.ids.includes("a3"), "a visited place stays on its day");
  assert.ok(d1.ids.includes("a1"));
  assert.ok(!d1.ids.includes("zzz"));
  assert.deepEqual(d1.add.map((a) => a.id), ["w9"]);
  assert.equal(out.days.length, 2, "no invented days");
  assert.deepEqual(out.unassigned, []);
  assert.deepEqual(out.durations.map((x) => x.id), ["a2"], "unrealistic durations are ignored");
  const empty = sanitize({ days: [], unassigned: [], durations: [], summary: "" }, input);
  assert.deepEqual(empty.unassigned.sort(), ["a1"], "what the model left out becomes unassigned; pinned places stay; other days untouched");
});

test("the planner needs a model, places and days, and limits how often it is asked", async () => {
  let calls = 0;
  const llm = { enabled: () => true, model: () => "m", askJson: async () => { calls += 1; return { days: [{ day: D1, title: "T", why: "W", placeIds: ["a1"], addIds: [] }], unassigned: ["a2"], durations: [], summary: "S" }; } };
  const p = createDayPlanner({ llm });
  const out = await p.plan("u1", BODY);
  assert.equal(out.summary, "S");
  assert.equal(calls, 1);
  await assert.rejects(p.plan("u1", { city: "X", days: [] }), /Podaj miasto i dni/);
  await assert.rejects(createDayPlanner({ llm: { enabled: () => false } }).plan("u", BODY), (e) => e.status === 503);
  const limited = createDayPlanner({ llm });
  for (let i = 0; i < 10; i += 1) await limited.plan("u2", BODY);
  await assert.rejects(limited.plan("u2", BODY), (e) => e.status === 429);
});

test("the app asks for all days, one day or the rest of today, and shows a proposal before changing anything", () => {
  const app = read("assets/app.js"), places = read("assets/app.places.js"), server = read("src/server.js");
  assert.match(server, /segments\[2\] === "day-plan"/);
  assert.match(app, /fetch\('\/api\/ai\/day-plan'/);
  assert.match(app, /EXP\.proposal=expAiProposal\(/);
  assert.match(app, /PVP\.optimise\(list, start\)/, "the order inside a day is the app's, not the model's");
  for (const scope of ["day", "rest"]) assert.match(places, new RegExp(`aiButton\\('${scope}'`));
  assert.match(app, /if\(!AIP\.agent\)\{ expAiPlan\(f,c,'day',src\|\|'mine'\)/, "without the agent, a day's AI button uses the day planner");
});
