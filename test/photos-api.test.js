"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../src/server");
const { createPhotoApi, createLocalStorage, createAdlsStorage, photoStorageFromEnv } = require("../src/photos");

const USER = { id: "0b0e7f3a-9a1c-4d7e-9f00-1234567890ab", email: "a@example.com" };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);

function memoryRepo() {
  const rows = new Map();
  return {
    rows,
    async create(p) { rows.set(p.id, { ...p, received: 0, status: "uploading", takenAt: p.takenAt ? p.takenAt.toISOString() : null, createdAt: new Date().toISOString() }); },
    async get(userId, id) { const r = rows.get(id); return r && r.userId === userId ? { ...r } : null; },
    async progress(id, n) { rows.get(id).received = n; },
    async ready(id) { rows.get(id).status = "ready"; },
    async list(userId, tripId) { return [...rows.values()].filter((r) => r.userId === userId && r.tripId === tripId); },
    async all(userId) { return [...rows.values()].filter((r) => r.userId === userId && r.status === "ready"); },
    async usage(userId) { const mine = [...rows.values()].filter((r) => r.userId === userId); return { used: mine.reduce((s, r) => s + r.size, 0), count: mine.length }; },
    async remove(userId, id) { rows.delete(id); },
  };
}

async function start(t, { storage, repo = memoryRepo() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "photos-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const readBody = async (req, max) => { const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) { const e = new Error("big"); e.statusCode = 413; throw e; } chunks.push(c); } return Buffer.concat(chunks); };
  const photos = createPhotoApi({ repo, storage: storage === undefined ? createLocalStorage(dir) : storage, getFavorites: async () => [{ type: "trip", tid: "trip0001" }], readBody, log: { error() {}, warn() {} } });
  const server = createServer({ database: {}, auth: { resolveSession: async (token) => (token === "tok" ? USER : null) }, photos,
    fetchSource: async () => { throw new Error("FastAPI must not be asked"); } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  // As the Android app sends it: its own origin and the session as a bearer token.
  const call = (p, init = {}) => fetch(base + p, { ...init, headers: { Origin: "https://localhost", Authorization: "Bearer tok", ...(init.headers || {}) } });
  return { base, call, repo, dir };
}

test("Node takes a photo from the app in chunks, keeps it and its preview, and lists it (no FastAPI needed)", async (t) => {
  const { call, dir } = await start(t);
  const started = await call("/api/photos", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tripId: "trip0001", contentType: "image/jpeg", size: JPEG.length, placeId: "p1", placeName: "Wawel", takenAt: "2026-12-01T10:00:00Z" }) });
  assert.equal(started.status, 201);
  const { photo, chunkSize } = await started.json();
  assert.equal(photo.status, "uploading");
  assert.equal(chunkSize, 4 * 1024 * 1024);

  const part = (from, to) => call(`/api/photos/${photo.id}/content`, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "Upload-Offset": String(from) }, body: JPEG.subarray(from, to) });
  assert.equal((await part(0, 100)).status, 200);
  const wrong = await part(0, 100);
  assert.equal(wrong.status, 409);
  assert.equal((await wrong.json()).received, 100);
  const last = await part(100, JPEG.length);
  assert.equal((await last.json()).photo.status, "ready");

  const file = await call(`/api/photos/${photo.id}/file`);
  assert.equal(file.status, 200);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), JPEG);
  const stored = path.join(dir, `u-${USER.id}`, "trip0001", "place-p1", `${photo.id}.jpg`);
  assert.ok(fs.existsSync(stored));
  assert.equal(JSON.parse(fs.readFileSync(`${stored}.meta.json`, "utf8")).place_name, "Wawel");

  assert.equal((await call(`/api/photos/${photo.id}/thumb`)).status, 404); // no preview yet: an icon, never the photo
  assert.equal((await call(`/api/photos/${photo.id}/thumb`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: JPEG })).status, 200);
  assert.equal((await call(`/api/photos/${photo.id}/thumb`)).status, 200);

  const list = await (await call("/api/photos?tripId=trip0001")).json();
  assert.deepEqual(list.photos.map((p) => [p.id, p.placeName]), [[photo.id, "Wawel"]]);
  const lib = await (await call("/api/photos/library")).json();
  assert.equal(lib.usage.used, JPEG.length);

  assert.equal((await call(`/api/photos/${photo.id}`, { method: "DELETE" })).status, 200);
  assert.ok(!fs.existsSync(stored));
  assert.equal((await call(`/api/photos/${photo.id}`)).status, 404);
});

test("a photo for a trip not on the account, the wrong type or no session gets the answers the app expects", async (t) => {
  const { call, base } = await start(t);
  const post = (body) => call("/api/photos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const noTrip = await post({ tripId: "other", contentType: "image/jpeg", size: 10 });
  assert.equal(noTrip.status, 404);
  assert.equal((await noTrip.json()).code, "trip-not-found");
  assert.equal((await post({ tripId: "trip0001", contentType: "text/html", size: 10 })).status, 415);
  assert.equal((await post({ tripId: "trip0001", contentType: "image/jpeg", size: 30 * 1024 * 1024 })).status, 413);
  const started = await (await post({ tripId: "trip0001", contentType: "image/jpeg", size: 10 })).json();
  const fake = await call(`/api/photos/${started.photo.id}/content`, { method: "PUT", headers: { "Upload-Offset": "0" }, body: Buffer.from("<html>....") });
  assert.equal(fake.status, 415);
  assert.equal((await fetch(`${base}/api/photos?tripId=trip0001`)).status, 401);
});

test("without photo storage (Azure with no ADLS) uploads get a retryable 503, so the photo waits on the phone", async (t) => {
  const { call } = await start(t, { storage: null });
  const r = await call("/api/photos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tripId: "trip0001", contentType: "image/jpeg", size: 10 }) });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).code, "photo-storage-off");
});

test("a missing photo table is reported plainly, not as a bare 500", async (t) => {
  const repo = memoryRepo();
  repo.usage = async () => { throw new Error("Invalid object name 'dbo.TripPhoto'."); };
  const { call } = await start(t, { repo });
  const r = await call("/api/photos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tripId: "trip0001", contentType: "image/jpeg", size: 10 }) });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).code, "photo-db-missing");
});

test("photo storage: ADLS when configured, off in Azure without it, a folder in development", () => {
  assert.equal(photoStorageFromEnv({ WEBSITE_SITE_NAME: "app-x" }), null);
  assert.equal(photoStorageFromEnv({ WEBSITE_SITE_NAME: "app-x", PHOTO_STORAGE: "local" }), null);
  assert.equal(photoStorageFromEnv({ WEBSITE_SITE_NAME: "app-x", ADLS_ACCOUNT_URL: "https://a.dfs.core.windows.net" }).kind, "adls");
  assert.equal(photoStorageFromEnv({ LOCAL_PHOTO_DIR: path.join(os.tmpdir(), "photos-env") }).kind, "local");
});

function fakeAdls({ mayCreate }) {
  const calls = [];
  const fetchSource = async (url, init) => {
    calls.push(`${init.method} ${url.replace("https://a.dfs.core.windows.net", "")}`);
    assert.equal(init.headers.Authorization, "Bearer t1");
    if (url.endsWith("?resource=filesystem")) return new Response("", { status: mayCreate ? 201 : 403, headers: { "x-ms-error-code": mayCreate ? "" : "AuthorizationPermissionMismatch" } });
    return new Response("", { status: init.method === "PUT" ? 201 : init.method === "PATCH" ? 202 : 200 });
  };
  const credential = { getToken: async () => ({ token: "t1", expiresOnTimestamp: Date.now() + 3600e3 }) };
  return { calls, storage: createAdlsStorage({ accountUrl: "https://a.dfs.core.windows.net/", credential, fetchSource, log: { warn() {} } }) };
}

test("ADLS: one container per user when the identity may create it", async () => {
  const { calls, storage } = fakeAdls({ mayCreate: true });
  const p = `u-${USER.id}/trip0001/no-place/x.jpg`;
  assert.equal(await storage.create(p, "image/jpeg", { place_name: "Kraków" }), p);
  await storage.append(p, 0, JPEG);
  await storage.flush(p, JPEG.length, "image/jpeg");
  assert.deepEqual(calls, [
    `PUT /u-${USER.id}?resource=filesystem`,
    `PUT /u-${USER.id}/trip0001/no-place/x.jpg?resource=file`,
    `PATCH /u-${USER.id}/trip0001/no-place/x.jpg?action=append&position=0`,
    `PATCH /u-${USER.id}/trip0001/no-place/x.jpg?action=flush&position=${JPEG.length}`,
  ]);
});

test("ADLS: without rights to make containers the photo goes to the shared file system under users/", async () => {
  const { calls, storage } = fakeAdls({ mayCreate: false });
  const p = `u-${USER.id}/trip0001/no-place/x.jpg`;
  const stored = await storage.create(p, "image/jpeg");
  assert.equal(stored, `users/${p}`);
  await storage.append(stored, 0, JPEG);
  assert.deepEqual(calls.slice(1), [`PUT /trip-photos/users/${p}?resource=file`, `PATCH /trip-photos/users/${p}?action=append&position=0`]);
});

test("with storage off a cloud photo listed from the database can still be deleted (it would stay broken otherwise)", async (t) => {
  const repo = memoryRepo();
  const id = "11111111-2222-4333-8444-555555555555";
  repo.rows.set(id, { id, userId: USER.id, tripId: "trip0001", path: `u-${USER.id}/trip0001/no-place/${id}.jpg`, contentType: "image/jpeg", size: 10,
    received: 10, status: "ready", caption: "", takenAt: "2026-12-01T10:00:00Z", createdAt: null, placeId: "", placeName: "" });
  const { call } = await start(t, { storage: null, repo });
  assert.equal((await (await call("/api/photos/library")).json()).photos.length, 1);
  assert.equal((await call(`/api/photos/${id}/file`)).status, 503);
  assert.equal((await call(`/api/photos/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await (await call("/api/photos/library")).json()).photos.length, 0);
});
