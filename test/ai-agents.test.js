"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createAiAgents, normalizeAgents, stepOf } = require("../src/ai-agents");
const { createCityAsk } = require("../src/city-ask");

const fakeLlm = (answer) => {
  const calls = [];
  return { calls, enabled: () => true, model: () => "claude-opus-5-5", label: () => "Claude API", provider: () => "claude",
    askJson: async (ask) => { calls.push(ask); if (answer instanceof Error) throw answer; return answer; } };
};

test("agent settings: a name, a switch, a time limit and the admin's instructions, each checked", () => {
  const a = normalizeAgents({ agent: { name: "  Kasia\n przewodniczka ", timeoutSec: 9999, instructions: "x".repeat(2000), enabled: false } });
  assert.equal(a.agent.name, "Kasia przewodniczka");
  assert.equal(a.agent.timeoutSec, 150);
  assert.equal(a.agent.instructions.length, 1000);
  assert.equal(a.agent.enabled, false);
  assert.equal(a.ask.name, "Podavo AI");
  assert.equal(stepOf(new Error("HTTP 401 unauthorized")), "auth");
  assert.equal(stepOf(new Error("request timed out")), "timeout");
  assert.equal(stepOf(Object.assign(new Error("x"), { refusal: true })), "refused");
});

test("a feature uses its agent's name, instructions and time limit; switched off it is hidden; calls and errors are counted", async () => {
  const agents = createAiAgents({});
  await agents.set({ ask: { name: "Kuba", instructions: "Odpowiadaj krótko.", timeoutSec: 20 } }, { email: "boss@example.invalid" });
  const llm = fakeLlm({ answer: "Wawel i Rynek.", places: [] });
  const view = agents.wrap(llm, "ask");
  assert.equal(view.enabled(), true);
  await view.askJson({ name: "q", system: "Base.", user: "{}", schema: {} });
  assert.match(llm.calls[0].system, /called "Kuba"/);
  assert.match(llm.calls[0].system, /Odpowiadaj krótko\./);
  assert.equal(llm.calls[0].timeoutMs, 20000);
  const failing = agents.wrap(fakeLlm(new Error("HTTP 403 forbidden")), "day");
  await assert.rejects(failing.askJson({ system: "" }));
  const report = agents.report();
  const ask = report.agents.find((a) => a.key === "ask"), day = report.agents.find((a) => a.key === "day");
  assert.equal(ask.stats.ok, 1);
  assert.equal(day.stats.errors, 1);
  assert.equal(day.lastError.step, "auth");
  assert.deepEqual(agents.names(), { agent: "Przewodnik Podavo", ask: "Kuba", day: "Planer Podavo" });
  await agents.set({ ask: { enabled: false } }, {});
  assert.equal(view.enabled(), false);
});

test("Sprawdź agenta runs the real feature once and names the failing step", async () => {
  const agents = createAiAgents({});
  const ok = await agents.test("ask", { cityAsk: createCityAsk({ llm: agents.wrap(fakeLlm({ answer: "Zobacz Wawel i Sukiennice.", places: [] }), "ask") }) });
  assert.equal(ok.ok, true, ok.message);
  assert.match(ok.message, /Wawel/);
  const bad = await agents.test("ask", { cityAsk: createCityAsk({ llm: agents.wrap(fakeLlm(new Error("HTTP 401 invalid x-api-key")), "ask") }) });
  assert.equal(bad.ok, false);
  assert.equal(bad.step, "auth");
  assert.match(bad.message, /401/);
  await agents.set({ day: { enabled: false } }, {});
  assert.equal((await agents.test("day", { dayPlanner: { enabled: () => true } })).step, "off");
});
