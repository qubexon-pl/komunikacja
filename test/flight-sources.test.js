"use strict";

// A day of the date strip counts as checked only when every airline flying the route answered. Before: Ryanair paused
// (HTTP 429) or failing while Wizz Air answered still marked the days checked for 12 hours, and the strip showed "—"
// at a flight Ryanair sells (Kraków → Santorini, 2 June).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createServer } = require("../src/server");

test("trip search and strip fill tell the app which airline was really asked", async (t) => {
  const users = { rider: { id: "3", email: "rider@example.invalid", isAdmin: false } };
  const pairs = [{ from: "KRK", to: "JTR", airlines: ["RYANAIR"] }, { from: "KRK", to: "HER", airlines: ["WIZZ"] }];
  const server = createServer({
    database: {},
    auth: { resolveSession: async (token) => users[token] || null },
    flights: { tripPairs: () => pairs, returnPairs: (p) => p, apiPairs: () => [] },
    wizz: { searchRoutes: () => "started", fillRange: () => "started", status: () => ({ available: true, running: false }) },
    ryanair: { searchRoutes: () => "unavailable", fillRange: () => "unavailable", status: () => ({ available: true, running: false, pausedUntil: "2099-01-01T00:00:00Z" }) },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const post = (url, body) => fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: "rzbus_session=rider" }, body: JSON.stringify(body) });
  const trip = await post("/api/flights/trip", { origin: "50.03,21.99", dest: "36.42,25.43", date: day(30), back: day(34) });
  assert.equal(trip.status, 202);
  assert.deepEqual((await trip.json()).sources, { WIZZ: "started", RYANAIR: "unavailable" });
  const fill = await post("/api/flights/fill", { origin: "50.03,21.99", dest: "36.42,25.43", start: day(25), end: day(28), dir: "out" });
  assert.equal(fill.status, 202);
  assert.deepEqual((await fill.json()).sources, { WIZZ: "started", RYANAIR: "unavailable" });
});

test("the app does not mark days checked when an airline did not answer, and says so after Aktualizuj", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "assets/app.js"), "utf8");
  assert.match(app, /const missedSource=b=>Object\.values\(b\?\.sources\|\|\{\}\)\.includes\('unavailable'\);/);
  assert.match(app, /const sourceFailed=\(st,since\)=>\['ryanair','wizz'\]\.some\(k=>st\?\.\[k\]\?\.ok===false/);
  assert.match(app, /let failed=!answered \|\| missedSource\(body\);/);
  assert.match(app, /failed=failed\|\|!!st\?\.error\|\|sourceFailed\(st,since\)/);
  assert.match(app, /if\(P\.fetch==='fresh' && !P\.srcMiss\) markTripChecked\(P\);/);
  assert.match(app, /if\(P\.fetch==='done' && !P\.srcMiss && !sourceFailed\(st, P\.askAt\|\|0\)\) markTripChecked\(P\);/);
  assert.match(app, /CHECKED_STORE='rzbus\.flights\.checked2'/, "old marks from before the fix are dropped");
});
