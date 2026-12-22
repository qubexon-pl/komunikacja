"use strict";

// Editing a flight trip: its number of people comes back and can be changed next to the cost; flights are always
// searched; no ground steps or ZTM / suburban timetable notes in a flight plan; clearer day-strip note.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("people: restored on edit, stepper at the cost, link in the trip budget", () => {
  const app = read("assets/app.js"), td = read("assets/app.tripdash.js");
  assert.match(app, /const n=\+f\.trip\?\.people, sel=document\.getElementById\('plPeople'\); if\(sel && n>=1 && n<=9\) sel\.value=String\(n\);/);
  assert.match(app, /data-plan-people="-1"[\s\S]{0,200}data-plan-people="1"/);
  assert.match(app, /sel\.value=String\(v\); sel\.dispatchEvent\(new Event\('change'\)\)/);
  assert.match(td, /t\('Zmień liczbę osób','Change the number of people'\)/);
});

test("flight trip: plane always on when editing; no ground wizard or timetable notes", () => {
  const app = read("assets/app.js");
  assert.match(app, /if\(f\.trip\?\.out\?\.airline \|\| f\.trip\?\.airport\)\{ const cb=document\.querySelector\('\.mode-check input\[value="plane"\]'\)/);
  assert.match(app, /groundWizard\(P\)&&P\.single&&!flightTrip\?groundStepBar\(P\):''/);
  assert.match(app, /\$\{flightTrip\?'':stageEstimate\(P,R\)\}/);
  assert.match(app, /L2\('Ceny tych dni nie są jeszcze sprawdzone','Prices for these days are not checked yet'\)/);
});
