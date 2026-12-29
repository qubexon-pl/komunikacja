"use strict";

// Stage 5: the hybrid AI day planner. The model only groups places, suggests visit times and extra places from the
// given list and explains; the server enforces the guarantees; the browser orders, times and previews.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createDayPlanner, cleanInput, sanitize, sanitizeOrder } = require("../src/day-planner");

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

test("order: every place of the day stays, bookings follow their times, visited places stay first", async () => {
  const body = { city: "Londyn", scope: "order", days: [{ day: D1 }], from: { name: "Hotel", lat: 51.5, lon: -0.1 }, shortest: ["c", "zzz", "a", "d", "b", "v"],
    places: [{ id: "a", name: "A", fixed: { day: D1, time: "15:00" } }, { id: "b", name: "B", fixed: { day: D1, time: "11:00" } }, { id: "c", name: "C" }, { id: "d", name: "D" }, { id: "v", name: "V", visited: true }] };
  const input = cleanInput(body);
  assert.deepEqual(input.shortest, ["c", "a", "d", "b", "v"]);
  const out = sanitizeOrder({ order: ["a", "a", "nope", "c", "b"], why: "Bo tak.", reasons: [{ id: "c", why: "blisko" }, { id: "nope", why: "x" }] }, input);
  assert.deepEqual(out.order.slice().sort(), ["a", "b", "c", "d", "v"], "nothing added, dropped or repeated");
  assert.equal(out.order[0], "v");
  assert.ok(out.order.indexOf("b") < out.order.indexOf("a"), "the 11:00 booking comes before the 15:00 one");
  assert.deepEqual(out.reasons, [{ id: "c", why: "blisko" }]);
  assert.deepEqual(sanitizeOrder({}, input).order, ["v", "c", "b", "d", "a"], "no answer: the shortest order, bookings by time");
  let asked;
  const p = createDayPlanner({ llm: { enabled: () => true, model: () => "m", askJson: async (ask) => { asked = ask; return { order: ["c", "d", "b", "a", "v"], why: "W", reasons: [] }; } } });
  assert.deepEqual((await p.plan("u", body)).order, ["v", "c", "d", "b", "a"]);
  assert.equal(asked.name, "day_order");
  await assert.rejects(p.plan("u", { ...body, places: body.places.slice(0, 1) }), /co najmniej dwóch/);
});

test("the app asks for all days, one day or the rest of today, and shows a proposal before changing anything", () => {
  const app = read("assets/app.js"), places = read("assets/app.places.js"), server = read("src/server.js");
  assert.match(server, /segments\[2\] === "day-plan"/);
  assert.match(app, /fetch\('\/api\/ai\/day-plan'/);
  assert.match(app, /EXP\.proposal=expAiProposal\(/);
  assert.match(app, /PVP\.optimise\(list, start, end\)/, "the order inside a day is the app's, not the model's");
  for (const scope of ["day", "rest"]) assert.match(places, new RegExp(`aiButton\\('${scope}'`));
  assert.match(app, /if\(!AIP\.agent\)\{ expAiPlan\(f,c,'day',src\|\|'mine'\)/, "without the agent, a day's AI button uses the day planner");
});
