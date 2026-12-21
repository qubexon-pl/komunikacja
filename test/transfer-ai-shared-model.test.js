"use strict";

// The airport transfer plan uses the planner's model: the one set in Admin → AI, or the shared Foundry agent when no
// model is set (production answers through the Foundry agent).
const assert = require("node:assert/strict");
const test = require("node:test");
const { sharedModel } = require("../src/server");

test("no model set: the shared Foundry agent answers", async () => {
  const calls = [];
  const m = sharedModel({ enabled: () => false, askJson: () => { throw new Error("model used"); } },
    { fallback: () => ({ label: "x", model: "agent v1" }), askShared: async (ask) => { calls.push(ask.name); return { ok: true }; } });
  assert.equal(m.enabled(), true);
  assert.deepEqual(await m.askJson({ name: "airport_transfer" }), { ok: true });
  assert.deepEqual(calls, ["airport_transfer"]);
});

test("a model is set: the model answers", async () => {
  const m = sharedModel({ enabled: () => true, askJson: async () => ({ model: true }) }, { fallback: () => ({}), askShared: async () => { throw new Error("agent used"); } });
  assert.deepEqual(await m.askJson({}), { model: true });
});

test("neither: off", () => {
  assert.equal(sharedModel({ enabled: () => false }, { fallback: () => null }).enabled(), false);
});
