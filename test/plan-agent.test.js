"use strict";

// The AI agent that writes the whole sightseeing plan of a city from the form (src/plan-agent.js) and the agent
// loop of src/llm.js (tool calls on Claude and on OpenAI-style chat completions).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createPlanAgent, cleanInput, cleanForm, sanitize, tools, SCHEMA } = require("../src/plan-agent");
const { createLlm } = require("../src/llm");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const D1 = "2026-12-03", D2 = "2026-12-04";
const BODY = {
  city: "Kraków", lang: "pl", centre: { lat: 50.0614, lon: 19.9372 }, home: { lat: 50.058, lon: 19.94 },
  days: [D1, D2],
  form: { interests: ["history", "food", "nope"], pace: "normal", budget: "low", walking: "some", modes: ["walk"], start: "09:00", end: "18:00", mustSee: "Wawel" },
  attractions: [
    { id: "pl:1", name: "Wawel", kind: "castle", lat: 50.054, lon: 19.935, about: "Zamek" },
    { id: "pl:2", name: "Sukiennice", kind: "building", lat: 50.0617, lon: 19.9373 },
    { id: "pl:3", name: "Kazimierz", kind: "area", lat: 50.051, lon: 19.945 },
  ],
  keep: [
    { id: "k1abcd", name: "Muzeum Czartoryskich", lat: 50.064, lon: 19.941, min: 90, fixed: { day: D2, time: "11:00" } },
    { id: "k2abcd", name: "Kopiec Kościuszki", lat: 50.055, lon: 19.893, visited: true, day: D1 },
  ],
};
const OSM = { places: [{ id: "n77", name: "Pod Wawelem", cat: "food", lat: 50.0555, lon: 19.937, km: 0.3, openingHours: "Mo-Su 12:00-22:00" }] };

test("the form is cleaned to known values and sane defaults", () => {
  const f = cleanForm({ interests: ["art", "x"], pace: "warp", modes: [], start: "25:00", people: 99 });
  assert.deepEqual(f.interests, ["art"]);
  assert.equal(f.pace, "normal");
  assert.deepEqual(f.modes, ["walk", "transit"]);
  assert.equal(f.start, "09:00");
  assert.equal(f.people, 1);
  assert.throws(() => cleanInput({ ...BODY, days: [] }), /Wybierz dni/);
  assert.throws(() => cleanInput({ ...BODY, form: { start: "10:00", end: "10:30" } }), /co najmniej godzinę/);
});

test("tools answer from the app's data and check_day orders and times a day", async () => {
  const input = cleanInput(BODY), registry = new Map();
  const list = tools(input, registry, { nearby: async () => OSM, forecast: async () => ({ days: [{ day: D1, min: 1, max: 5, rainChance: 80 }] }) });
  const by = Object.fromEntries(list.map((t) => [t.name, t]));
  for (const t of list) assert.equal(t.schema.additionalProperties, false, `${t.name}: strict schema`);
  const a = await by.list_attractions.run({ kind: "all" });
  assert.equal(a.count, 3);
  assert.equal(a.places[0].ref, "w:pl:1");
  const o = await by.search_places.run({ categories: ["food"], lat: 50.058, lon: 19.94, radius_m: 1000 });
  assert.equal(o.places[0].ref, "o:n77");
  assert.match((await by.search_places.run({ categories: ["food"], lat: 52.2, lon: 21, radius_m: 1000 })).error, /not in this city/);
  assert.equal((await by.get_weather.run({})).days[0].rainChance, 80);
  const day = await by.check_day.run({ day: D1, stops: [{ ref: "w:pl:2", minutes: 30 }, { ref: "w:pl:1", minutes: 120 }, { ref: "o:n77", minutes: 60 }, { ref: "zzz", minutes: 10 }] });
  assert.equal(day.order.length, 3);
  assert.deepEqual(day.unknownRefs, ["zzz"]);
  assert.ok(day.walkKm > 0);
  assert.equal(day.fits, true);
  assert.match((await by.check_day.run({ day: "2031-01-01", stops: [] })).error, /Not a day/);
});

test("the server keeps only known places, each once, bookings on their day, visited places out", async () => {
  const input = cleanInput(BODY), registry = new Map();
  const list = tools(input, registry, { nearby: async () => OSM });
  await list[0].run({ kind: "all" });
  await list[1].run({ categories: ["food"], lat: 50.058, lon: 19.94, radius_m: 1000 });
  assert.ok(!registry.has("k:k2abcd"), "a visited place is not offered again");
  const raw = {
    summary: "S", tips: ["a", "b", "c", "d", "e"],
    days: [
      { day: D1, title: "Wawel", why: "blisko", stops: [{ ref: "w:pl:1", minutes: 120, priority: "must", note: "" }, { ref: "invented", minutes: 60, priority: "pref", note: "" }, { ref: "k:k1abcd", minutes: 90, priority: "pref", note: "" }, { ref: "o:n77", minutes: 60, priority: "pref", note: "obiad" }] },
      { day: D2, title: "Rynek", why: "", stops: [{ ref: "w:pl:1", minutes: 60, priority: "pref", note: "" }, { ref: "w:pl:2", minutes: 30, priority: "pref", note: "" }] },
      { day: "2030-01-01", title: "x", why: "", stops: [{ ref: "w:pl:3", minutes: 60, priority: "pref", note: "" }] },
    ],
    ideas: [{ ref: "w:pl:3", note: "dzielnica" }, { ref: "w:pl:1", note: "dup" }],
  };
  const out = sanitize(raw, input, registry);
  const d1 = out.days.find((d) => d.day === D1), d2 = out.days.find((d) => d.day === D2);
  assert.deepEqual(d1.stops.map((s) => s.name).sort(), ["Pod Wawelem", "Wawel"], "invented refs dropped, booking not on the wrong day");
  assert.ok(d2.stops.some((s) => s.planId === "k1abcd"), "the booking goes back to its day");
  assert.ok(!d2.stops.some((s) => s.name === "Wawel"), "a place is used once");
  assert.equal(out.days.length, 2, "no invented days");
  assert.deepEqual(out.ideas.map((x) => x.name), ["Kazimierz"]);
  assert.equal(out.tips.length, 4);
  assert.ok(d1.stops.every((s) => /^\d{2}:\d{2}$/.test(s.time)), "times are the app's");
  assert.equal(d1.stops.find((s) => s.name === "Wawel").wiki, "pl:1");
  assert.equal(d1.stops.find((s) => s.name === "Pod Wawelem").key, "osm:n77");
});

test("the agent needs a model, is rate limited and reports the tools it used", async () => {
  const llm = {
    enabled: () => true, model: () => "claude-opus-5-5", label: () => "Claude API",
    runAgent: async (ask) => {
      assert.equal(ask.schema, SCHEMA);
      const ctx = JSON.parse(ask.user);
      assert.equal(ctx.form.mustSee, "Wawel");
      const t = Object.fromEntries(ask.tools.map((x) => [x.name, x]));
      await t.list_attractions.run({ kind: "all" });
      return { result: { summary: "S", tips: [], ideas: [], days: [{ day: D1, title: "T", why: "", stops: [{ ref: "w:pl:1", minutes: 90, priority: "must", note: "" }] }] }, trace: [{ tool: "list_attractions", ms: 1 }] };
    },
  };
  const agent = createPlanAgent({ llm });
  const plan = await agent.generate("u1", BODY);
  assert.equal(plan.days[0].stops[0].name, "Wawel");
  assert.equal(plan.steps[0].tool, "list_attractions");
  assert.equal(plan.provider, "Claude API");
  await assert.rejects(createPlanAgent({ llm: { enabled: () => false } }).generate("u", BODY), (e) => e.status === 503);
  for (let i = 0; i < 5; i += 1) await agent.generate("u1", BODY);
  await assert.rejects(agent.generate("u1", BODY), (e) => e.status === 429);
  const refusing = createPlanAgent({ llm: { ...llm, runAgent: async () => { throw Object.assign(new Error("r"), { refusal: true }); } } });
  await assert.rejects(refusing.generate("u", BODY), (e) => e.status === 422);
});

test("the Claude agent loop runs tools, sends results back and returns the structured answer", async () => {
  const calls = [];
  const replies = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "echo", input: { x: 2 } }, { type: "tool_use", id: "t2", name: "boom", input: {} }] },
    { stop_reason: "end_turn", model: "claude-opus-5-5", content: [{ type: "text", text: '{"ok":true}' }] },
  ];
  const anthropic = { beta: { messages: { create: async (req) => { calls.push(JSON.parse(JSON.stringify(req))); return replies.shift(); } } } };
  const llm = createLlm({ env: { ANTHROPIC_API_KEY: "k" }, anthropic });
  const out = await llm.runAgent({ name: "t", system: "s", user: "u", schema: { type: "object" }, tools: [
    { name: "echo", description: "", schema: { type: "object", additionalProperties: false, required: ["x"], properties: { x: { type: "integer" } } }, run: async ({ x }) => ({ y: x * 2 }) },
    { name: "boom", description: "", schema: { type: "object", additionalProperties: false, required: [], properties: {} }, run: async () => { throw new Error("down"); } },
  ] });
  assert.deepEqual(out.result, { ok: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].tools[0].strict, true);
  assert.equal(calls[0].output_config.format.type, "json_schema");
  assert.deepEqual(calls[0].fallbacks, "default");
  const results = calls[1].messages.at(-1).content;
  assert.deepEqual(results.map((r) => r.tool_use_id), ["t1", "t2"], "all results in one user message");
  assert.equal(results[0].content, '{"y":4}');
  assert.match(results[1].content, /down/, "a failing tool answers with its error");
  assert.deepEqual(out.trace.map((x) => x.tool), ["echo", "boom"]);
});

test("the agent loop stops calling tools after maxSteps and on OpenAI uses function calls", async () => {
  let n = 0;
  const anthropic = { beta: { messages: { create: async (req) => { n += 1; return req.tool_choice.type === "none" ? { stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] } : { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${n}`, name: "echo", input: {} }] }; } } } };
  const tool = { name: "echo", description: "", schema: { type: "object", additionalProperties: false, required: [], properties: {} }, run: async () => ({}) };
  const out = await createLlm({ env: { ANTHROPIC_API_KEY: "k" }, anthropic }).runAgent({ name: "t", system: "s", user: "u", schema: {}, tools: [tool], maxSteps: 3 });
  assert.equal(n, 4);
  assert.equal(out.trace.length, 3);

  const bodies = [];
  const answers = [
    { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "echo", arguments: "{}" } }] } }] },
    { choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"done":1}' } }] },
  ];
  const fetchSource = async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => answers.shift() }; };
  const o = await createLlm({ env: { VOYAGE_OPENAI_API_KEY: "k", VOYAGE_OPENAI_MODEL: "m" }, fetchSource }).runAgent({ name: "t", system: "s", user: "u", schema: {}, tools: [tool] });
  assert.deepEqual(o.result, { done: 1 });
  assert.equal(bodies[0].tools[0].function.strict, true);
  assert.equal(bodies[1].messages.at(-1).role, "tool");
});

test("the app offers the agent on the sightseeing plan, with a form and a proposal applied only on request", () => {
  const app = read("assets/app.js"), server = read("src/server.js"), css = read("assets/app.explore.css");
  assert.match(server, /segments\[2\] === "plan-agent"/);
  assert.match(server, /agent: !!planAgent\?\.enabled\(\)/);
  assert.match(app, /fetch\('\/api\/ai\/plan-agent'/);
  assert.match(app, /data-agent-open/);
  assert.match(app, /data-agent-apply/);
  assert.match(app, /function agentApply\(pl, P\)/);
  assert.match(app, /AIP\.agent=!!b\.agent/);
  assert.match(css, /\.ag-modal/);
  assert.ok(fs.existsSync(path.join(__dirname, "..", "docs", "AI_PLAN_AGENT.md")));
});

test("with a Foundry prompt agent the app gathers attractions, places and weather first and sends them as data", async () => {
  const seen = [];
  const llm = {
    enabled: () => true, model: () => "podavo-voyage-trip v1", label: () => "Foundry Agent (podavo-voyage-trip v1)", prefersData: () => true,
    runAgent: async () => { throw new Error("must not run the tool loop"); },
    askJson: async (ask) => {
      seen.push(ask);
      return { summary: "S", tips: [], ideas: [], days: [{ day: D1, title: "T", why: "", stops: [{ ref: "w:pl:1", minutes: 90, priority: "must", note: "" }, { ref: "o:n77", minutes: 60, priority: "nice", note: "" }] }] };
    },
  };
  const agent = createPlanAgent({ llm, nearby: async () => OSM, forecast: async () => ({ days: [{ day: D1, min: 1, max: 5, rainChance: 10 }] }) });
  const plan = await agent.generate("u1", BODY);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].schema, SCHEMA);
  const ctx = JSON.parse(seen[0].user);
  assert.equal(ctx.data.attractions.length, 3);
  assert.equal(ctx.data.places[0].ref, "o:n77");
  assert.equal(ctx.data.weather[0].rainChance, 10);
  assert.match(seen[0].system, /check_day/);
  assert.equal(seen[0].maxOutputTokens, BODY.days.length <= 3 ? 5000 : 8000, "the output limit follows the number of days");
  assert.deepEqual(plan.days[0].stops.map((s) => s.name).sort(), ["Pod Wawelem", "Wawel"]);
  assert.ok(plan.steps.some((s) => s.tool === "search_places"));
});

test("only chosen places: no search tools, no new places, no ideas", () => {
  const input = cleanInput({ ...BODY, form: { ...BODY.form, onlyMine: true } });
  assert.equal(input.form.onlyMine, true);
  assert.equal(cleanForm({}).onlyMine, false);
  const registry = new Map();
  const names = tools(input, registry, { nearby: async () => OSM, forecast: null }).map((x) => x.name);
  assert.deepEqual(names.sort(), ["check_day", "get_weather"]);
  registry.set("w:pl:1", { name: "Wawel", lat: 50.054, lon: 19.935, source: "wikipedia" });
  const out = sanitize({ days: [{ day: D2, stops: [{ ref: "w:pl:1", minutes: 60 }, { ref: "k:k1abcd", minutes: 90 }] }], ideas: [{ ref: "w:pl:1", note: "" }] }, input, registry);
  assert.deepEqual(out.days[0].stops.map((s) => s.name), ["Muzeum Czartoryskich"]);
  assert.equal(out.ideas.length, 0);
});

test("a proposed day that runs past the end loses its last stops (never a booking) and reports the spare time", () => {
  const input = cleanInput({ ...BODY, form: { ...BODY.form, end: "13:00" } });
  const registry = new Map();
  tools(input, registry, { nearby: null, forecast: null });
  for (const [i, n] of ["A", "B", "C"].entries()) registry.set(`w:${n}`, { name: n, lat: 50.058 + i * 0.001, lon: 19.94, source: "wikipedia" });
  const out = sanitize({ days: [{ day: D1, stops: [{ ref: "w:A", minutes: 90 }, { ref: "w:B", minutes: 90 }, { ref: "w:C", minutes: 90 }] }] }, input, registry);
  const d = out.days[0];
  assert.deepEqual(d.stops.map((s) => s.name), ["A", "B"]);
  assert.deepEqual(d.dropped.map((x) => x.name), ["C"]);
  assert.equal(d.fits, true);
  assert.ok(d.spare >= 0 && d.spare < 60);
});
