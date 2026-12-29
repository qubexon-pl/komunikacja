"use strict";

// Where a trip's participants are and have been: src/trip-trail.js, assets/app.where.js and the Android service.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createServer } = require("../src/server");
const { createTripTrail, metres, trailStep } = require("../src/trip-trail");
const { createTripInvites } = require("../src/trip-invites");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const OWNER = "11111111-1111-4111-8111-111111111111";
const ANIA = "22222222-2222-4222-8222-222222222222";
const TID = "trip0001";
const MIN = 60 * 1000;
const RYNEK = { lat: 50.0375, lon: 22.0047 };
const north = (m) => ({ lat: RYNEK.lat + m / 111195, lon: RYNEK.lon });

function setup() {
  let clock = Date.parse("2027-03-05T10:00:00Z");
  const rows = [];
  const queries = { last: 0, stay: 0 };
  const grants = new Map(); // "person|viewer" → since
  const shared = new Set([ANIA]);
  const repo = {
    async last(o, t, u) { queries.last += 1; const r = rows.filter((x) => x.u === u && x.t === t).at(-1); return r ? { id: r.id, lat: r.lat, lon: r.lon, at: r.at, seen: r.seen } : null; },
    async add(o, t, u, p, at) { if (!shared.has(u)) return null; const id = `${rows.length + 1}`; rows.push({ id, o, t, u, ...p, at, seen: at }); return id; },
    async stay(id, at) { queries.stay += 1; const r = rows.find((x) => x.id === id); if (r) r.seen = at; return Boolean(r); },
    async allowedFrom(o, t, u, v) { return u === v ? new Date(0) : grants.get(`${u}|${v}`) || null; },
    async points(o, t, u, since) { return rows.filter((x) => x.u === u && x.seen >= since).map((x) => ({ lat: x.lat, lon: x.lon, accuracy: x.accuracy, at: new Date(x.at), until: new Date(x.seen) })); },
    async sharing(u) { return shared.has(u) ? [{ owner: OWNER, tid: TID, until: "2027-03-10T00:00:00Z", at: null }] : []; },
    async forget(o, t, u) { for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].u === u && rows[i].t === t) rows.splice(i, 1); },
    async forgetAll(u) { for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].u === u) rows.splice(i, 1); },
    async clean() {},
  };
  const errors = [];
  const trail = createTripTrail({ repo, now: () => clock, log: { error: (...a) => errors.push(a.join(" ")) } });
  const at = (minutes, place, extra = {}) => { clock = Date.parse("2027-03-05T10:00:00Z") + minutes * MIN; return trail.record(ANIA, OWNER, TID, { ...place, accuracy: 10, history: true, ...extra }); };
  return { trail, repo, rows, queries, grants, shared, errors, at };
}

test("a new place is saved at most every 15 minutes and only a few hundred metres away", async () => {
  const s = setup();
  assert.equal(await s.at(0, RYNEK), "add");
  assert.equal(await s.at(5, north(900)), "skip"); // moved, but too soon
  assert.equal(await s.at(16, north(200)), "stay"); // long enough, but not far enough
  assert.equal(await s.at(20, north(350)), "add");
  assert.equal(await s.at(34, north(5000)), "skip");
  assert.equal(await s.at(35, north(5000)), "add");
  assert.equal(s.rows.length, 3);
  assert.equal(Math.round(metres(RYNEK, north(300))), 300);
});

test("staying in one place is one row whose end moves on, without a query every minute", async () => {
  const s = setup();
  for (let m = 0; m <= 120; m += 1) await s.at(m, north(m % 3 * 40));
  assert.equal(s.rows.length, 1);
  assert.equal(s.rows[0].seen - s.rows[0].at, 120 * MIN);
  assert.equal(s.queries.last, 1);
  assert.equal(s.queries.stay, 24); // every 5 minutes
});

test("rough positions do not invent a journey", () => {
  const last = { ...RYNEK, at: 0 };
  assert.equal(trailStep(last, { ...north(800), accuracy: 900 }, 60 * MIN), "stay");
  assert.equal(trailStep(last, { ...north(9000), accuracy: 1500 }, 60 * MIN), "skip");
  assert.equal(trailStep(null, { ...RYNEK, accuracy: 1500 }, 0), "skip");
});

test("nothing is saved without the person's own consent, or once they stopped sharing", async () => {
  const s = setup();
  assert.equal(await s.at(0, RYNEK, { history: undefined }), "off");
  assert.equal(await s.at(0, RYNEK, { history: "true" }), "off");
  s.shared.clear();
  await s.at(1, RYNEK);
  assert.equal(s.rows.length, 0);
});

test("only people allowed to see the location see the history, and only from when they were allowed", async () => {
  const s = setup();
  await s.at(0, RYNEK);
  await s.at(60, north(4000));
  await assert.rejects(s.trail.read({ id: OWNER }, OWNER, TID, ANIA), (e) => e.statusCode === 404);
  const since = new Date("2027-03-05T10:30:00Z");
  s.grants.set(`${ANIA}|${OWNER}`, since);
  const seen = await s.trail.read({ id: OWNER }, OWNER, TID, ANIA);
  assert.deepEqual(seen.points.map((p) => p.lat), [north(4000).lat]);
  assert.equal((await s.trail.read({ id: ANIA }, OWNER, TID, ANIA)).points.length, 2); // one's own
  await assert.rejects(s.trail.read({ id: ANIA }, "x' OR 1=1", TID, ANIA), (e) => e.statusCode === 404);
});

test("switching history off deletes it, and the next position starts a new one", async () => {
  const s = setup();
  await s.at(0, RYNEK);
  await s.trail.forgetAll({ id: ANIA });
  assert.equal(s.rows.length, 0);
  assert.equal(await s.at(1, RYNEK), "add");
});

test("before the migration the live position still works and the history says it is not ready", async () => {
  const s = setup();
  const missing = Object.assign(new Error("Invalid object name 'dbo.TripLocationPoint'."), { number: 208 });
  s.repo.last = async () => { throw missing; };
  s.repo.points = async () => { throw missing; };
  assert.equal(await s.at(0, RYNEK), "error");
  assert.deepEqual(s.errors, []);
  assert.deepEqual(await s.trail.read({ id: ANIA }, OWNER, TID, ANIA), { ready: false, points: [] });
});

test("the server keeps history after FastAPI accepts a position and deletes it when sharing ends", async (t) => {
  const s = setup();
  let answer = { status: 200, body: { saved: true } };
  const auth = { resolveSession: async (token) => (token === "ania" ? { id: ANIA } : null) };
  const server = createServer({ auth, tripTrail: s.trail, fetchSource: async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }) });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  // As the Android service calls it: a bearer token and the app's origin.
  const call = async (method, url, body, token = "ania") => {
    const r = await new Promise((resolve, reject) => {
      const q = http.request(base + url, { method, headers: { "content-type": "application/json", origin: "https://localhost", authorization: `Bearer ${token}` } }, (res) => { let out = ""; res.on("data", (d) => { out += d; }); res.on("end", () => resolve({ status: res.statusCode, body: out && JSON.parse(out) })); });
      q.on("error", reject); q.end(body ? JSON.stringify(body) : undefined);
    });
    await new Promise((x) => { setTimeout(x, 20); });
    return r;
  };
  const url = `/api/trips/${OWNER}/${TID}`;
  assert.equal((await call("PUT", `${url}/location`, { ...RYNEK, accuracy: 5, history: true })).status, 200);
  assert.equal(s.rows.length, 1);
  answer = { status: 409, body: { error: "off" } };
  await s.trail.forgetAll({ id: ANIA });
  await call("PUT", `${url}/location`, { ...RYNEK, history: true });
  assert.equal(s.rows.length, 0, "FastAPI refused the position");
  answer = { status: 200, body: { saved: true } };
  await call("PUT", `${url}/location`, { ...RYNEK, history: true });
  assert.equal((await call("GET", `/api/trip-trail?owner=${OWNER}&tid=${TID}&user=${ANIA}`)).body.points.length, 1);
  assert.deepEqual((await call("GET", "/api/trip-trail/sharing")).body.trips.map((x) => x.tid), [TID]);
  assert.equal((await call("GET", "/api/trip-trail/sharing", null, "nobody")).status, 401);
  answer = { status: 200, body: { sharing: true, viewers: [OWNER] } };
  await call("PUT", `${url}/location-sharing`, { viewerId: OWNER, enabled: true });
  assert.equal(s.rows.length, 1);
  answer = { status: 200, body: { sharing: false, viewers: [] } };
  await call("PUT", `${url}/location-sharing`, { viewerId: OWNER, enabled: false });
  assert.equal(s.rows.length, 0);
  answer = { status: 200, body: { saved: true } };
  await call("PUT", `${url}/location`, { ...RYNEK, history: true });
  answer = { status: 200, body: { removed: true } };
  await call("DELETE", `${url}/members/${ANIA}`);
  assert.equal(s.rows.length, 0);
});

test("the location choice of a waiting invitation can be changed without another e-mail", async () => {
  const token = "a".repeat(43);
  const calls = [];
  const service = createTripInvites({ repo: { async setLocation(...a) { calls.push(a); return a[0] === OWNER; } }, getFavorites: async () => [], sendEmail: async () => assert.fail("no e-mail") });
  assert.deepEqual(await service.setLocation({ id: OWNER }, token, true), { offersLocation: true });
  assert.deepEqual(calls, [[OWNER, token, true]]);
  await assert.rejects(service.setLocation({ id: ANIA }, token, true), (e) => e.statusCode === 404); // someone else's
  await assert.rejects(service.setLocation({ id: OWNER }, "x", true), (e) => e.statusCode === 404);
});

test("the timeline groups places by day, newest first, and shows how long somebody stayed", () => {
  const w = {}; vm.runInNewContext(read("assets/app.where.js"), { window: w, Date, Math });
  const local = (d, h, m) => new Date(2027, 2, d, h, m).toISOString();
  const days = w.PVWhere.days([
    { ...RYNEK, at: local(5, 9, 0), until: local(5, 9, 5) },
    { ...north(3000), at: local(5, 22, 10), until: local(6, 7, 30) },
    { ...north(4000), at: local(6, 8, 0), until: local(6, 9, 15) },
  ]);
  assert.deepEqual([...days].map((d) => d.day), ["2027-03-06", "2027-03-05"]);
  assert.deepEqual([...days[1].rows].map(w.PVWhere.rowTime), ["22:10-07:30 (+1)", "09:00"]);
  assert.equal(w.PVWhere.rowTime(days[0].rows[0]), "08:00-09:15");
  assert.equal(Math.round(days[1].metres), 3000);
  const html = w.PVWhere.detailHtml({ id: ANIA, name: "<b>Ania", initials: "A", color: "#000", seen: "2 min temu", place: "" }, { points: [{ ...RYNEK, at: local(5, 9, 0), until: local(5, 9, 5) }] }, { names: new Map([[0, "Rynek <1>"]]) });
  assert.ok(html.includes("&lt;b&gt;Ania") && html.includes("Rynek &lt;1&gt;") && !html.includes("<b>Ania"));
});

test("sharing has one button, and every person gets a location switch, also before they accept", () => {
  const js = read("assets/app.js");
  assert.doesNotMatch(js, /data-with-location|Udostępnij z moją lokalizacją/);
  assert.match(js, /locSwitch\(`data-loc-pending=/);
  assert.match(js, /locSwitch\(`data-loc-invite=/);
  assert.match(js, /locSwitch\(`data-loc-viewer=/);
  assert.match(js, /if\(!list\.length \|\| document\.hidden \|\| !navigator\.geolocation \|\| !FAV\.user\) return;/, "without sharing the position is not read");
});

test("Android sends the location from a foreground service, without the background location permission", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:name="\.TripTrackerService"[\s\S]{0,160}android:exported="false"[\s\S]{0,120}android:foregroundServiceType="location"/);
  assert.match(manifest, /FOREGROUND_SERVICE_LOCATION/);
  assert.doesNotMatch(manifest, /uses-permission[^>]*ACCESS_BACKGROUND_LOCATION/);
  assert.match(read("android/app/src/main/java/app/podavo/voyage/MainActivity.java"), /registerPlugin\(TripTrackerPlugin\.class\)/);
});
