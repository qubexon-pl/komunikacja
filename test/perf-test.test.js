"use strict";

// Admin → Wydajność: the read-only load test started from the browser (the same tool as in Podavo Clean).
const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createPerfTest, readPerfOptions, verdictOf, fitHistory, PERF_HEADER, ENDPOINTS } = require("../src/perf-test");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the form is clamped and ready-made profiles fill the numbers; only this app can be tested", () => {
  assert.deepEqual(plain(readPerfOptions({ profile: "custom", users: 5000, seconds: 1, thinkMs: -5 })), { target: "local", profile: "custom", users: 100, seconds: 10, rampSeconds: 3, thinkMs: 0 });
  assert.equal(readPerfOptions({ profile: "standard", users: 99 }).users, 25);
  const odd = readPerfOptions({ profile: "nonsense", target: "voyage" });
  assert.equal(odd.profile, "smoke");
  assert.equal(odd.target, "local", "no other app as a target");
  assert.equal(readPerfOptions({ target: "public" }).target, "public");
});

test("the verdict uses p95 and errors like Podavo Clean; the history fits in one setting", () => {
  assert.equal(verdictOf(300, 0, 100), "ok");
  assert.equal(verdictOf(1800, 0.02, 100), "warn");
  assert.equal(verdictOf(300, 0.2, 100), "bad");
  assert.equal(verdictOf(0, 0, 0), "bad");
  const one = { id: "x", status: "done", target: "local", profile: "smoke", users: 5, seconds: 30, startedAt: new Date().toISOString(), by: "Admin Testowy", requests: 1234, errors: 0, rps: 41.2, p95: 120, p99: 300, verdict: "ok", cpu: 30 };
  const kept = fitHistory(Array.from({ length: 40 }, (_, i) => ({ ...one, id: `r${i}` })));
  assert.ok(JSON.stringify(kept).length <= 3900);
  assert.equal(kept[0].id, "r0");
  assert.ok(ENDPOINTS.some((e) => e.path === "/api/live/ztm"), "the vehicles every open Komunikacja tab polls");
});

test("virtual users load a server, mark their own traffic, sign in where needed, can be stopped and save the history", async () => {
  let seenHeader = 0, signedIn = 0;
  const saved = [];
  const perf = createPerfTest({ readSetting: async () => [], saveSetting: async (key, value) => saved.push([key, value]) });
  const server = http.createServer((req, res) => {
    if (perf.isPerfRequest(req.headers[PERF_HEADER])) seenHeader++;
    if (req.headers.cookie === "rzbus_session=abc") signedIn++;
    res.writeHead(req.url === "/api/health" ? 503 : 200, { "content-type": "application/json" }).end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    const run = perf.start({ target: "local", profile: "custom", users: 3, seconds: 3, rampSeconds: 0, thinkMs: 20 }, { base: `http://127.0.0.1:${port}`, cookie: "rzbus_session=abc", by: "test" });
    assert.equal(run.status, "running");
    assert.throws(() => perf.start({ target: "local", profile: "smoke", users: 1, seconds: 10, rampSeconds: 0, thinkMs: 0 }, { base: `http://127.0.0.1:${port}`, by: "test" }), /już trwa/);
    await wait(1200);
    assert.equal(perf.stop(), true);
    await perf.finished();
    const r = perf.status();
    assert.equal(r.status, "stopped");
    assert.ok(r.requests > 10);
    assert.ok(seenHeader > 0);
    assert.ok(signedIn > 0, "/api/auth/me and /api/favorites carry the admin's session");
    const health = r.endpoints.find((e) => e.name === "health");
    assert.equal(health.errors, health.count, "503 counted as errors of that address only");
    assert.equal(r.endpoints.find((e) => e.name === "page").errors, 0);
    assert.ok(r.p95 >= r.p50);
    assert.notEqual(r.verdict, "pending");
    assert.equal(saved[0][0], "perf.history");
    assert.equal(saved[0][1][0].id, r.id);
    assert.equal(perf.isPerfRequest("anything"), false);
  } finally {
    server.close();
  }
});

test("answers are read whole but not unpacked, and a slow one is counted as a timeout", async (t) => {
  // Not real gzip: unpacking it would fail, so only a reader that leaves it alone counts it as an answer.
  const server = http.createServer((req, res) => {
    if (req.url === "/api/schedule/ztm?format=2") return; // never answers
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" }).end("not gzip");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", () => timeout(150));
  const perf = createPerfTest();
  perf.start({ target: "local", profile: "custom", users: 6, seconds: 2, rampSeconds: 0, thinkMs: 5 }, { base: `http://127.0.0.1:${server.address().port}`, by: "test" });
  await perf.finished();
  const { endpoints } = perf.status();
  const schedule = endpoints.find((e) => e.name === "schedule");
  assert.ok(schedule.count > 0);
  assert.deepEqual(schedule.codes, { timeout: schedule.count });
  for (const e of endpoints) if (e.name !== "schedule") assert.equal(e.errors, 0, e.name);
});

test("the server exposes it to admins only, exempts the test's traffic from the per-IP limits, and the admin panel has the tab", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "src/server.js"), "utf8");
  assert.match(server, /if \(segments\[1\] === "admin" && segments\[2\] === "perf" && segments\.length <= 4\)/);
  assert.match(server, /async function servePerf\(req, res, segments, perf\) \{\n  if \(!isAppAdmin\(req\.user\)\)/);
  assert.match(server, /function takePublicRequest\(req, name\) \{\n  if \(isPerfTraffic\(req\.headers\[PERF_HEADER\]\)\) return true;/);
  assert.match(server, /!isPerfTraffic\(req\.headers\[PERF_HEADER\]\)\) infra\.countVisit/);
  const html = fs.readFileSync(path.join(__dirname, "..", "admin.html"), "utf8");
  assert.match(html, /data-tab="perf"[^>]*>.*Wydajność<\/button>/);
  assert.match(html, /id="tab-perf"/);
  const js = fs.readFileSync(path.join(__dirname, "..", "assets/app.admin.js"), "utf8");
  assert.match(js, /api\('\/api\/admin\/perf\/start'/);
  assert.match(js, /setInterval\(loadPerf, 2000\)/);
  assert.doesNotMatch(js, /[^.\w]confirm\(/, "Podavo's own dialog, not the browser's confirm()");
  assert.match(js, /await confirmDialog\(\{\n\s+title: 'Uruchomić test wydajności\?'/);
});
