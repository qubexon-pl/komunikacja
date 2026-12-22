"use strict";

// Planner without a flight (trains, buses): "Wybierz powrót" works before the outbound is picked; unpicking the
// outbound clears the return as before.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");

test("return pick is kept without an outbound", () => {
  assert.match(app, /const had=!!P\.groundPick; P\[slot\]=P\[slot\]\?\.key===x\.key\?null:groundSnap\(P,x\); if\(slot==='groundPick' && had && !P\.groundPick\) P\.groundBack=null;/);
  assert.doesNotMatch(app, /groundSnap\(P,x\); if\(!P\.groundPick\) P\.groundBack=null;/);
  assert.match(app, /Wybierz jeszcze połączenie „tam”/);
});
