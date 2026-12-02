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

const { createFoundryAgents, parseJsonText } = require("../src/foundry-agent");
const { normalizeFoundry } = require("../src/ai-agents");
const PROJECT = "https://podavo.services.ai.azure.com/api/projects/podavo";
const foundryFetch = (routes) => {
  const calls = [];
  const fetchSource = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    const r = routes(url, calls.length);
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  };
  return { calls, fetchSource };
};

test("a Foundry agent is called by name on its endpoint, as one typed user message carrying the app's rules", async () => {
  const { calls, fetchSource } = foundryFetch(() => ({ status: 200, body: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "```json\n{\"ok\":true}\n```" }] }] } }));
  const f = createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k1" }), env: {}, fetchSource });
  assert.deepEqual(await f.ask({ agent: "podavo-voyage-trip", version: "1", system: "Rules.", user: "{}", schema: { type: "object" } }), { ok: true });
  assert.equal(calls[0].url, `${PROJECT}/openai/v1/responses`);
  assert.equal(calls[0].headers["api-key"], "k1");
  assert.equal(calls[0].body.input.length, 1);
  assert.equal(calls[0].body.input[0].type, "message");
  assert.equal(calls[0].body.input[0].role, "user");
  assert.equal(calls[0].body.input[0].content[0].type, "input_text");
  assert.match(calls[0].body.input[0].content[0].text, /Rules\.[\s\S]*JSON schema[\s\S]*Request:\n\{\}$/);
  assert.equal(f.status().auth, "api-key");
  assert.equal(JSON.stringify(f.status()).includes("k1"), false);
});

test("a set version goes to the project route with the agent's name and version; without one the agent endpoint, then the project route on 404", async () => {
  const { calls, fetchSource } = foundryFetch(() => ({ status: 200, body: { output_text: "{\"a\":1}" } }));
  const f = createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource });
  assert.deepEqual(await f.ask({ agent: "podavo-voyage-trip", version: "2", user: "x" }), { a: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${PROJECT}/openai/v1/responses`);
  assert.deepEqual(calls[0].body.agent_reference, { type: "agent_reference", name: "podavo-voyage-trip", version: "2" });
  const missing = foundryFetch((url, n) => (n === 1 ? { status: 404, body: { error: { message: "nope" } } } : { status: 200, body: { output_text: "{\"a\":1}" } }));
  const g = createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: missing.fetchSource });
  assert.deepEqual(await g.ask({ agent: "podavo-voyage-trip", user: "x" }), { a: 1 });
  assert.match(missing.calls[0].url, /agents\/podavo-voyage-trip\/endpoint/);
  assert.equal(missing.calls[1].url, `${PROJECT}/openai/v1/responses`);
  assert.deepEqual(missing.calls[1].body.agent_reference, { type: "agent_reference", name: "podavo-voyage-trip" });
  const denied403 = foundryFetch((url, n) => (n === 1 ? { status: 403, body: { error: { message: "no agents/write" } } } : /\/conversations\?/.test(url) ? { status: 200, body: { id: "conv_1" } } : { status: 200, body: { output_text: "{\"a\":2}" } }));
  assert.deepEqual(await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: denied403.fetchSource }).ask({ agent: "a", version: "2", user: "" }), { a: 2 });
  assert.equal(denied403.calls[1].url, `${PROJECT}/agents/a/endpoint/protocols/openai/conversations?api-version=v1`, "without agents/write the agent endpoint answers, as in Foundry's sample");
  assert.deepEqual(denied403.calls[1].body, { items: [{ type: "message", role: "user", content: "" }] });
  assert.equal(denied403.calls[2].url, `${PROJECT}/agents/a/endpoint/protocols/openai/responses?api-version=v1`);
  assert.deepEqual(denied403.calls[2].body, { conversation: "conv_1" });
  await new Promise((r) => setImmediate(r));
  assert.equal(denied403.calls[3].method, "DELETE", "the conversation is deleted afterwards");
  assert.match(denied403.calls[3].url, /conversations\/conv_1\?api-version=v1$/);
  const refused = foundryFetch(() => ({ status: 400, body: { error: { message: "Unsupported parameter: 'reasoning.effort'" } } }));
  const e2 = await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: refused.fetchSource }).ask({ agent: "a", user: "" }).catch((e) => e);
  assert.equal(refused.calls.length, 1, "a 400 of the agent endpoint is the agent's own answer: no project route");
  assert.match(e2.message, /agent endpoint.*reasoning\.effort/);
  const { fetchSource: denied } = foundryFetch(() => ({ status: 401, body: { error: { message: "bad key" } } }));
  const err = await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: denied }).ask({ agent: "x", user: "" }).catch((e) => e);
  assert.equal(stepOf(err), "auth");
  assert.equal(parseJsonText("Here: {\"b\":2} done").b, 2);
});

test("an agent with a Foundry name answers through Foundry; the panel validates the project and keeps the key", async () => {
  const { calls, fetchSource } = foundryFetch(() => ({ status: 200, body: { output_text: "{\"answer\":\"Wawel\",\"places\":[]}" } }));
  const agents = createAiAgents({ env: {}, fetchSource });
  await agents.set({ ask: { foundryAgent: "podavo-voyage-trip", foundryVersion: "1" } }, {}, { endpoint: PROJECT, apiKey: "secret" });
  const llm = fakeLlm(new Error("the model must not be called"));
  const view = agents.wrap(llm, "ask");
  assert.equal(view.prefersData(), true);
  assert.equal(view.label(), "Foundry Agent (podavo-voyage-trip v1)");
  assert.deepEqual(await view.askJson({ name: "q", system: "Base.", user: "{}", schema: {} }), { answer: "Wawel", places: [] });
  assert.equal(llm.calls.length, 0);
  assert.equal(calls.length, 1);
  const r = agents.report();
  assert.equal(r.agents.find((a) => a.key === "ask").via, "foundry");
  assert.equal(r.foundry.hasPanelKey, true);
  assert.equal(JSON.stringify(r).includes("secret"), false);
  await agents.set({ ask: { foundryAgent: "podavo-voyage-trip" } }, {}, { endpoint: PROJECT });
  assert.equal(agents.report().foundry.hasPanelKey, true, "an empty key field keeps the saved key");
  assert.throws(() => normalizeFoundry({ endpoint: "http://x/api/projects/p" }), /Adres projektu/);
  await assert.rejects(agents.set({ ask: { foundryAgent: "zła nazwa!" } }, {}), /nieprawidłowe znaki/);
  const plain = createAiAgents({ env: {} });
  await plain.set({ ask: { foundryAgent: "podavo-voyage-trip" } }, {});
  assert.equal((await plain.test("ask", { cityAsk: { enabled: () => true } })).step, "config");
});

test("Sprawdź agenta sees a Foundry agent saved a moment ago on another instance, and without one says what to fill in", async () => {
  const db = new Map();
  const store = { read: async (k) => (db.has(k) ? { value: db.get(k), updatedAt: new Date() } : null), save: async (k, v) => { db.set(k, v); } };
  const { fetchSource } = foundryFetch(() => ({ status: 200, body: { output_text: "{\"answer\":\"Wawel\",\"places\":[]}" } }));
  const here = createAiAgents({ ...store, env: {}, fetchSource });
  const there = createAiAgents({ ...store, env: {} });
  const noModel = { enabled: () => false };
  const empty = await here.test("ask", { cityAsk: createCityAsk({ llm: here.wrap(noModel, "ask") }) });
  assert.equal(empty.ok, false);
  assert.match(empty.message, /nazwę agenta Foundry/);
  await there.set({ ask: { foundryAgent: "podavo-voyage-trip", foundryVersion: "1" } }, {}, { endpoint: PROJECT, apiKey: "k" });
  const r = await here.test("ask", { cityAsk: createCityAsk({ llm: here.wrap(noModel, "ask") }) });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /podavo-voyage-trip/);
});

test("with no model set, cards without their own Foundry agent use the plan card's agent; a model keeps them on the model", async () => {
  const { calls, fetchSource } = foundryFetch(() => ({ status: 200, body: { output_text: "{\"answer\":\"Wawel\",\"places\":[]}" } }));
  const agents = createAiAgents({ env: {}, fetchSource });
  await agents.set({ agent: { foundryAgent: "podavo-voyage-trip", foundryVersion: "1" } }, {}, { endpoint: PROJECT, apiKey: "k" });
  const r = await agents.test("ask", { cityAsk: createCityAsk({ llm: agents.wrap({ enabled: () => false }, "ask") }), llm: { enabled: () => false } });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /podavo-voyage-trip v1/);
  assert.deepEqual(calls[0].body.agent_reference, { type: "agent_reference", name: "podavo-voyage-trip", version: "1" });
  const card = agents.report({ enabled: () => false }).agents.find((a) => a.key === "ask");
  assert.equal(card.via, "foundry");
  assert.equal(card.sharedAgent, "podavo-voyage-trip v1");
  assert.deepEqual(agents.fallback(), { label: "Agent Foundry (z „Agenci AI”)", model: "podavo-voyage-trip v1" });
  const model = fakeLlm({ answer: "Model", places: [] });
  assert.equal(agents.wrap(model, "ask").prefersData(), false);
  assert.equal(agents.report(model).agents.find((a) => a.key === "ask").via, "model");
});

test("the app never sends reasoning; when the agent's model refuses its own reasoning setting, one retry clears it", async () => {
  let n = 0;
  const { calls, fetchSource } = foundryFetch((url) => {
    if (/\/conversations\?/.test(url)) return { status: 200, body: { id: "c" } };
    if (/\/responses\?/.test(url)) return ++n === 1 ? { status: 400, body: { error: { message: "Unsupported parameter: 'reasoning.effort' is not supported with this model." } } } : { status: 200, body: { output_text: "{\"ok\":true}" } };
    return { status: 200, body: {} };
  });
  const f = createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource });
  assert.deepEqual(await f.ask({ agent: "a", user: "x", schema: { type: "object" } }), { ok: true });
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.some((c, i) => i < 2 && "reasoning" in c.body), false, "nothing the app sends first has reasoning");
  assert.deepEqual(posts[2].body, { conversation: "c", reasoning: null });
  const always = foundryFetch((url) => (/\/conversations\?/.test(url) ? { status: 200, body: { id: "c" } } : { status: 400, body: { error: { message: "Unsupported parameter: 'reasoning.effort'" } } }));
  const err = await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: always.fetchSource }).ask({ agent: "a", user: "x" }).catch((e) => e);
  assert.match(err.message, /reasoning\.effort.*definicji agenta w Foundry/);
});

test("a card's output limit goes to Foundry as max_output_tokens; refused, the request goes again without it", async () => {
  const { calls, fetchSource } = foundryFetch(() => ({ status: 200, body: { output_text: "{\"answer\":\"Wawel\",\"places\":[]}" } }));
  const agents = createAiAgents({ env: {}, fetchSource });
  await agents.set({ ask: { foundryAgent: "podavo-voyage-trip", foundryVersion: "2", maxOutputTokens: "1500" } }, {}, { endpoint: PROJECT, apiKey: "k" });
  assert.equal(agents.current().ask.maxOutputTokens, 1500);
  await agents.wrap({ enabled: () => false }, "ask").askJson({ name: "q", system: "S", user: "{}", schema: {} });
  assert.equal(calls[0].body.max_output_tokens, 1500);
  assert.equal(normalizeAgents({ ask: { maxOutputTokens: "" } }).ask.maxOutputTokens, 0);
  await agents.set({ ask: { foundryAgent: "podavo-voyage-trip", foundryVersion: "2" } }, {}, { endpoint: PROJECT, apiKey: "k" });
  await agents.wrap({ enabled: () => false }, "ask").askJson({ name: "q", system: "S", user: "{}", schema: {}, maxOutputTokens: 5000 });
  assert.equal(calls.at(-1).body.max_output_tokens, 5000, "an empty card uses the feature's own limit");
  let n = 0;
  const refused = foundryFetch(() => (++n === 1 ? { status: 400, body: { error: { message: "Unsupported parameter: 'max_output_tokens'" } } } : { status: 200, body: { output_text: "{\"a\":1}" } }));
  assert.deepEqual(await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: refused.fetchSource }).ask({ agent: "a", version: "2", user: "", maxOutputTokens: 800 }), { a: 1 });
  assert.equal(refused.calls[0].body.max_output_tokens, 800);
  assert.equal("max_output_tokens" in refused.calls[1].body, false);
  const cut = foundryFetch(() => ({ status: 200, body: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: "{\"a\":" } }));
  const err = await createFoundryAgents({ project: () => ({ endpoint: PROJECT, apiKey: "k" }), env: {}, fetchSource: cut.fetchSource }).ask({ agent: "a", version: "2", user: "", maxOutputTokens: 300 }).catch((e) => e);
  assert.match(err.message, /ucięta przez limit 300/);
});
