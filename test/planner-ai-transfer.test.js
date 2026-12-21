"use strict";

// Planner, step "Na miejscu": the AI airport transfer plan (same endpoint and model as on the trip page) can be chosen
// like any other ride; the choice is saved with the trip and restored when the plan is opened again.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
const fn = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}\n", app.indexOf(`function ${name}(`)) + 3);

test("an AI option becomes a ride in the same shape as timetable options", () => {
  const ctx = { XAI_MODE: { rail: "rail", metro: "metro", bus: "bus", walk: "walk" } };
  vm.runInNewContext(fn("aiXferOpt"), ctx);
  const o = ctx.aiXferOpt({ title: "Stansted Express + metro", minMinutes: 60, maxMinutes: 75, cost: "ok. 25 GBP",
    steps: [{ mode: "walk", from: "Hala przylotów", to: "Peron", minutes: 5 }, { mode: "rail", from: "Stansted Airport", to: "Liverpool Street", line: "Stansted Express", minutes: 47, fromAt: [51.88, 0.25] }, { mode: "metro", from: "Liverpool Street", to: "Edgware Road", line: "Circle", minutes: 20 }] });
  assert.equal(o.id, "ai"); assert.equal(o.ai, true);
  assert.equal(o.name, "Stansted Express + metro");
  assert.equal(o.kind, "rail"); assert.equal(o.line, "Stansted Express");
  assert.equal(o.minutes, 75); assert.equal(o.transfers, 1);
  assert.deepEqual({ ...o.fare }, { text: "ok. 25 GBP", pln: null }, "no invented złoty price");
  assert.equal(o.board.name, "Stansted Airport"); assert.equal(o.alight, "Liverpool Street");
  assert.equal(o.steps.length, 3);
  assert.equal(ctx.aiXferOpt({ title: "x", steps: [] }), null);
});

test("the step shows the AI plan, every place that reads the chosen ride understands it, and it is saved and restored", () => {
  assert.match(app, /return `<div class="city-step">\$\{head\}\$\{d&&!d\.loading\?planXaiHtml\(P,f,d\):''\}\$\{body\}<\/div>`;/);
  assert.match(app, /fetch\('\/api\/ai\/transfer',\{method:'POST'[\s\S]{0,200}airport:\{code:f\.to/);
  assert.equal((app.match(/airportOptions\(P,f\)\?\.options\?\.find\(x=>x\.id===P\.xferPick\)/g) || []).length, 1, "only pickedXferOpt resolves the id");
  assert.match(app, /if\(P\.xferPick==='ai'\) return aiXferOpt\(P\.xferAiOpt\);/);
  assert.match(app, /xfer:xfer\?\{\.\.\.xfer, \.\.\.\(opt\?\.ai\?\{ai:true\}:\{\}\), toHotel:X\.kind==='hotel'/);
  assert.match(app, /\.\.\.\(opt\?\.ai&&P\.xferAiOpt\?\{xferAi:\{title:P\.xferAiOpt\.title/);
  assert.match(app, /if\(P\.xferPick==='ai'\)\{ const A=FAV\.items\.find\(x=>x\.tid===R\.tid\)\?\.trip\?\.xferAi;/);
  assert.match(app, /data-pxai-pick="\$\{i\}"/);
  assert.match(app, /const pxf=e\.target\.closest\('\[data-pxai-form\]'\); if\(pxf\)\{ e\.preventDefault\(\);/);
});
