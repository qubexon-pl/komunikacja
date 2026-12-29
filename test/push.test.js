"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const { createPush, tripReminders, tripDays } = require("../src/push");
const { createServer } = require("../src/server");

const KEYS = { PODAVO_VAPID_PUBLIC_KEY: "pub", PODAVO_VAPID_PRIVATE_KEY: "priv", PODAVO_VAPID_SUBJECT: "mailto:test@example.com" };
const USER = "11111111-1111-1111-1111-111111111111";

function memoryDb(favorites = []) {
  const rows = new Map();
  let claimed = "";
  return {
    rows,
    async save(userId, s) { rows.set(s.endpoint, { userId, hash: s.endpoint, ...s }); },
    async remove(userId, endpoint) { if (rows.get(endpoint)?.userId === userId) rows.delete(endpoint); },
    async drop(hash) { rows.delete(hash); },
    async devices(ids) { return [...rows.values()].filter((r) => ids.includes(r.userId)); },
    async tripsOfSubscribers() { return [...new Set([...rows.values()].map((r) => r.userId))].map((userId) => ({ userId, favorites: JSON.stringify(favorites) })); },
    async claimDay(day) { if (claimed >= day) return false; claimed = day; return true; },
  };
}
function fakeWebpush(fail = {}) {
  const sent = [];
  return {
    sent,
    setVapidDetails(subject, pub, priv) { this.vapid = { subject, pub, priv }; },
    async sendNotification(sub, payload) {
      const f = fail[sub.endpoint];
      if (f) { const e = new Error(f.body); e.statusCode = f.status; e.body = f.body; throw e; }
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    },
  };
}
const sub = (endpoint) => ({ endpoint, keys: { p256dh: "k".repeat(20), auth: "a".repeat(10) } });

test("push is off without VAPID keys and says so", async () => {
  const push = createPush({ db: memoryDb(), env: {} });
  assert.equal(push.enabled(), false);
  assert.equal(push.publicKey(), null);
  await assert.rejects(push.subscribe(USER, sub("https://push.example/1")), /nie są jeszcze włączone/);
  assert.equal((await push.send([USER], { title: "x", body: "y" })).available, false);
});

test("subscribe validates the subscription and sends to every device of the user", async () => {
  const db = memoryDb(), wp = fakeWebpush();
  const push = createPush({ db, env: KEYS, webpush: wp });
  await assert.rejects(push.subscribe(USER, sub("http://insecure.example/1")), /Niepoprawna/);
  await push.subscribe(USER, sub("https://push.example/1"));
  await push.subscribe(USER, sub("https://push.example/2"));
  const r = await push.send([USER], { title: "Tytuł", body: "Treść", url: "/trip?id=abc", tag: "t" });
  assert.deepEqual([r.devices, r.sent], [2, 2]);
  assert.equal(wp.vapid.subject, "mailto:test@example.com");
  assert.deepEqual(wp.sent[0].payload, { title: "Tytuł", body: "Treść", url: "/trip?id=abc", tag: "t" });
});

test("a subscription the push service no longer accepts is removed; other failures are kept", async () => {
  const db = memoryDb(), wp = fakeWebpush({ "https://push.example/gone": { status: 410, body: "Gone" }, "https://push.example/busy": { status: 503, body: "busy" } });
  const push = createPush({ db, env: KEYS, webpush: wp });
  for (const e of ["gone", "busy", "ok"]) await push.subscribe(USER, sub(`https://push.example/${e}`));
  const r = await push.send([USER], { title: "x", body: "y" });
  assert.deepEqual([r.sent, r.removed], [1, 1]);
  assert.deepEqual([...db.rows.keys()].sort(), ["https://push.example/busy", "https://push.example/ok"]);
});

test("trip reminders: booked trips leaving or returning tomorrow, nothing for plans or other days", () => {
  const favs = [
    { type: "trip", status: "booked", tid: "a1", from: "Rzeszów", to: "Rzym", flight: { from: "RZE", to: "FCO", day: "2026-12-04", back: "2026-12-07" }, trip: { out: { dep: "06:10" } } },
    { type: "trip", status: "booked", tid: "b2", title: "Weekend w Krakowie", trip: { ground: { out: { day: "2026-12-01" }, back: { day: "2026-12-04" } } } },
    { type: "trip", status: "planned", tid: "c3", from: "A", to: "B", flight: { from: "RZE", to: "STN", day: "2026-12-04" } },
    { type: "trip", status: "booked", tid: "d4", from: "A", to: "B", flight: { from: "RZE", to: "STN", day: "2026-12-10" } },
  ];
  const out = tripReminders(JSON.stringify(favs), "2026-12-04");
  assert.deepEqual(out.map((m) => [m.title, m.url, m.tag]), [
    ["Jutro wyjazd o 06:10", "/trip?id=a1", "trip:a1:out"],
    ["Jutro powrót", "/trip?id=b2", "trip:b2:back"],
  ]);
  assert.match(out[0].body, /Rzeszów → Rzym/);
  assert.deepEqual(tripDays({ id: "f:RYANAIR|x|RZE|FCO|2026-12-28", detail: "powrót 03.01" }), { day: "2026-12-28", back: "2027-01-03" });
  assert.deepEqual(tripReminders("not json", "2026-12-04"), []);
});

test("daily reminders go out once a day at 8:00 Warsaw time", async () => {
  const favs = [{ type: "trip", status: "booked", tid: "a1", from: "Rzeszów", to: "Rzym", flight: { from: "RZE", to: "FCO", day: "2026-12-04" } }];
  const db = memoryDb(favs), wp = fakeWebpush();
  const push = createPush({ db, env: KEYS, webpush: wp });
  await push.subscribe(USER, sub("https://push.example/1"));
  const at = Date.parse("2026-12-03T07:00:00Z"); // 8:00 in Warsaw
  assert.equal((await push.sendDailyReminders(at)).sent, 1);
  assert.equal((await push.sendDailyReminders(at + 3600000)).skipped, true, "not twice the same day");
  assert.equal(wp.sent[0].payload.title, "Jutro wyjazd");
});

test("a reached price alert sends a push to the alert's owner", async () => {
  const db = memoryDb(), wp = fakeWebpush();
  const push = createPush({ db, env: KEYS, webpush: wp });
  await push.subscribe(USER, sub("https://push.example/1"));
  const r = await push.priceAlert({ id: "x", userId: USER, from: "RZE", to: "STN", day: "2026-12-04", back: "", maxPrice: 200 }, 149);
  assert.equal(r.sent, 1);
  assert.equal(wp.sent[0].payload.title, "Cena na celu: RZE → STN 149 zł");
  assert.equal(wp.sent[0].payload.url, "/favourites");
});

test("/api/push: key is public to signed-in users, writes need the same origin, off servers answer clearly", async () => {
  const db = memoryDb(), wp = fakeWebpush();
  const push = createPush({ db, env: KEYS, webpush: wp });
  const auth = { resolveSession: async () => ({ id: USER, email: "u@example.com" }) };
  const server = createServer({ database: {}, auth, push });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/push`;
  const post = (path, body, origin = base.replace(/\/api\/push$/, "")) => fetch(`${base}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
  try {
    assert.deepEqual(await (await fetch(`${base}/key`)).json(), { publicKey: "pub", app: false });
    assert.equal((await post("subscribe", sub("https://push.example/1"), "https://evil.example")).status, 403);
    assert.equal((await post("subscribe", { endpoint: "nope" })).status, 400);
    assert.equal((await post("subscribe", sub("https://push.example/1"))).status, 200);
    const t = await (await post("test", {})).json();
    assert.deepEqual([t.devices, t.sent], [1, 1]);
    assert.equal((await post("unsubscribe", { endpoint: "https://push.example/1" })).status, 200);
    assert.equal(db.rows.size, 0);
  } finally {
    server.close();
  }
  const off = createServer({ database: {}, auth, push: createPush({ db: memoryDb(), env: {} }) });
  off.listen(0, "127.0.0.1");
  await once(off, "listening");
  const ob = `http://127.0.0.1:${off.address().port}`;
  try {
    assert.deepEqual(await (await fetch(`${ob}/api/push/key`)).json(), { publicKey: null, app: false });
    const r = await fetch(`${ob}/api/push/subscribe`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ob }, body: JSON.stringify(sub("https://push.example/1")) });
    assert.equal(r.status, 503);
  } finally {
    off.close();
  }
});

/* ---------- the Android app, through Firebase ---------- */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { generateKeyPairSync, createVerify } = require("node:crypto");
const { createFcm, CHANNEL } = require("../src/fcm");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ACCOUNT = JSON.stringify({ type: "service_account", project_id: "demo-project", client_email: "push@demo.example", private_key: pair.privateKey.export({ type: "pkcs8", format: "pem" }) });
const PHONE = "phone-token_1:APA91b".padEnd(60, "x");
const quiet = { warn() {} };

function google(answer = () => Response.json({ name: "ok" })) {
  const calls = { token: [], send: [] };
  const fetchSource = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") { calls.token.push(init.body); return Response.json({ access_token: `at${calls.token.length}`, expires_in: 3600 }); }
    const message = JSON.parse(init.body).message;
    calls.send.push({ url, auth: init.headers.Authorization, message });
    return answer(message);
  };
  return { calls, fetchSource };
}
const refusal = (status, errorCode, message = "") => Response.json({ error: { status: "X", message, details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }] } }, { status });

test("a phone gets the same message through Firebase, with one signed request for the access token per hour", async () => {
  const g = google(), clock = { t: 1.8e12 }, db = memoryDb(), wp = fakeWebpush();
  for (const value of [ACCOUNT, Buffer.from(ACCOUNT).toString("base64")]) assert.equal(createFcm({ env: { PODAVO_FCM_SERVICE_ACCOUNT: value } }).ready(), true);
  const fcm = createFcm({ env: { PODAVO_FCM_SERVICE_ACCOUNT: ACCOUNT }, fetchSource: g.fetchSource, now: () => clock.t });
  const push = createPush({ db, env: KEYS, webpush: wp, fcm });
  await push.subscribe(USER, { token: PHONE });
  await push.subscribe(USER, { token: `${PHONE}2` });
  await push.subscribe(USER, sub("https://push.example/1"));
  const r = await push.send([USER], { title: "Tytuł", body: "Treść", url: "/trip?id=abc", tag: "t" });
  assert.deepEqual([r.devices, r.sent, wp.sent.length], [3, 3, 1]);
  assert.equal(g.calls.token.length, 1, "both phones share one token request");
  const [head, claims, signature] = g.calls.token[0].get("assertion").split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(pair.publicKey, signature, "base64url"));
  const c = JSON.parse(Buffer.from(claims, "base64url"));
  assert.deepEqual([c.iss, c.scope, c.exp - c.iat], ["push@demo.example", "https://www.googleapis.com/auth/firebase.messaging", 3600]);
  assert.deepEqual(g.calls.send[0], { url: "https://fcm.googleapis.com/v1/projects/demo-project/messages:send", auth: "Bearer at1", message: {
    token: PHONE, notification: { title: "Tytuł", body: "Treść" }, data: { url: "/trip?id=abc" },
    android: { priority: "HIGH", ttl: "86400s", notification: { channel_id: "podavo", tag: "t" } } } });
  clock.t += 3600e3;
  await push.send([USER], { title: "x", body: "y" });
  assert.equal(g.calls.token.length, 2, "an old token is replaced");
  await push.unsubscribe(USER, { token: PHONE });
  assert.equal(db.rows.has(`fcm:${PHONE}`), false);
});

test("only a phone Firebase calls gone is removed; a wrong message or project keeps everybody's phones", async () => {
  const answers = { a: () => refusal(404, "UNREGISTERED"), b: () => refusal(400, "INVALID_ARGUMENT", "The registration token is not a valid FCM registration token"),
    c: () => refusal(400, "INVALID_ARGUMENT", "Invalid value at 'message.android'"), d: () => refusal(403, "SENDER_ID_MISMATCH"), e: () => new Response("down", { status: 503 }) };
  const g = google((m) => answers[m.token.at(-1)]());
  const db = memoryDb(), push = createPush({ db, env: {}, fcm: createFcm({ env: { PODAVO_FCM_SERVICE_ACCOUNT: ACCOUNT }, fetchSource: g.fetchSource }) });
  for (const k of Object.keys(answers)) await push.subscribe(USER, { token: PHONE + k });
  const r = await push.send([USER], { title: "x", body: "y" });
  assert.deepEqual([r.sent, r.removed], [0, 2]);
  assert.deepEqual([...db.rows.keys()].map((k) => k.at(-1)), ["c", "d", "e"]);
});

test("the app and the browser are switched on separately; an unreadable key turns only the app off and is not logged", async () => {
  const logged = [];
  const env = { ...KEYS, PODAVO_FCM_SERVICE_ACCOUNT: "@Microsoft.KeyVault(SecretUri=https://secret-place)" };
  const web = createPush({ db: memoryDb(), env, webpush: fakeWebpush(), fcm: createFcm({ env, log: { warn: (m) => logged.push(m) } }) });
  assert.deepEqual([web.enabled(), web.appEnabled(), web.publicKey()], [true, false, "pub"]);
  assert.equal(logged.length, 1);
  assert.doesNotMatch(logged[0], /secret-place/);
  await assert.rejects(web.subscribe(USER, { token: PHONE }), /nie są jeszcze włączone/);
  const app = createPush({ db: memoryDb(), env: { PODAVO_FCM_SERVICE_ACCOUNT: ACCOUNT } });
  assert.deepEqual([app.enabled(), app.appEnabled(), app.publicKey()], [true, true, null]);
  await assert.rejects(app.subscribe(USER, sub("https://push.example/1")), /nie są jeszcze włączone/);
  for (const token of ["", "short", "x y".repeat(20), { a: 1 }, "x".repeat(901)]) await assert.rejects(app.subscribe(USER, { token }), /Niepoprawna/);
});

// assets/app.push.js inside the Android app
function phone({ config = { push: true }, permission = "prompt", answer = "granted", serverApp = true, stored = {}, platform = "android" } = {}) {
  const on = {}, calls = [], posts = [], went = [], store = new Map(Object.entries(stored));
  let next = "token-1";
  const plugin = {
    addListener: (name, fn) => { on[name] = fn; },
    checkPermissions: async () => ({ receive: permission }),
    requestPermissions: async () => { calls.push("ask"); permission = answer; return { receive: answer }; },
    createChannel: async (c) => { calls.push(`channel ${c.id}`); },
    register: async () => { calls.push("register"); setTimeout(() => on.registration({ value: next })); },
    unregister: async () => { calls.push("unregister"); },
  };
  const window = { Capacitor: { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { PushNotifications: plugin } }, ONWARD_CONFIG: config,
    location: { assign: (u) => went.push(u) }, dispatchEvent() {} };
  vm.runInNewContext(read("assets/app.push.js"), { window, navigator: { userAgent: "Android" }, Event, setTimeout, clearTimeout, console: quiet,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: async (url, init) => {
      if (url === "/api/push/key") return Response.json({ publicKey: null, app: serverApp });
      posts.push([url.replace("/api/push/", ""), JSON.parse(init.body).token]);
      return Response.json({ ok: true });
    } });
  return { push: window.PVPUSH, on, calls, posts, went, store, rotate: (t) => { next = t; } };
}

test("Android app: turning on asks, registers the phone, and turning off or signing out removes it", async () => {
  const p = phone();
  assert.equal(await p.push.state(), "off");
  assert.equal(await p.push.enable(true), true);
  assert.deepEqual(p.calls, ["ask", `channel ${CHANNEL}`, "register"]);
  assert.deepEqual(p.posts, [["subscribe", "token-1"]]);
  assert.equal(await p.push.state(), "on");
  p.rotate("token-2");
  assert.equal(await p.push.enable(false), true); // the next start of the app, with a new Firebase address
  assert.deepEqual(p.posts.slice(1), [["subscribe", "token-2"], ["unsubscribe", "token-1"]]);
  await p.push.disable(false);
  assert.deepEqual(p.posts.at(-1), ["unsubscribe", "token-2"]);
  assert.equal(p.calls.at(-1), "unregister");
  assert.equal(await p.push.state(), "off");
});

test("Android app: refused, switched off on the server, or built without Firebase", async () => {
  const no = phone({ answer: "denied" });
  assert.equal(await no.push.enable(true), false);
  assert.equal(no.push.error(), "blocked");
  assert.equal(await no.push.state(), "blocked");
  assert.ok(!no.calls.includes("register"));
  assert.equal(await phone({ serverApp: false }).push.state(), "off-server");
  for (const o of [{ config: {} }, { platform: "ios" }]) {
    const p = phone({ ...o, stored: { "podavo.push": "1" } });
    assert.equal(await p.push.state(), "native");
    p.push.resume();
    assert.equal(await p.push.enable(true), false);
    await p.push.disable(true);
    assert.deepEqual(p.calls, [], "register() without a Firebase file would crash the app");
  }
});

test("Android app: a tapped notification opens a page of the app and nothing else", () => {
  const p = phone();
  const tap = (url) => p.on.pushNotificationActionPerformed({ notification: { data: { url } } });
  for (const url of ["https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)", undefined]) tap(url);
  assert.deepEqual(p.went, []);
  tap("/trip?id=a1");
  assert.deepEqual(p.went, ["/trip?id=a1"]);
});

test("the Android project: one app id everywhere, only Voyage in the Firebase file, the location service untouched", () => {
  const id = /applicationId "([^"]+)"/.exec(read("android/app/build.gradle"))[1];
  const manifest = read("android/app/src/main/AndroidManifest.xml"), firebase = JSON.parse(read("android/app/google-services.json"));
  assert.deepEqual(firebase.client.map((c) => c.client_info.android_client_info.package_name), [id]);
  assert.equal(JSON.parse(read("capacitor.config.json")).appId, id);
  assert.ok(manifest.includes(`android:scheme="${id}"`));
  assert.ok(read("src/server.js").includes(`scheme=${id};package=${id};`));
  assert.ok(read(".github/workflows/build-after-merge.yml").includes(`packageName: ${id}`));
  assert.ok(manifest.includes(`default_notification_channel_id" android:value="${CHANNEL}"`));
  assert.match(manifest, /firebase_messaging_auto_init_enabled" android:value="false"/);
  assert.match(manifest, /android:name="\.TripTrackerService"[\s\S]*?foregroundServiceType="location"/);
  assert.notEqual(/CHANNEL = "([^"]+)"/.exec(read("android/app/src/main/java/app/podavo/voyage/TripTrackerService.java"))[1], CHANNEL);
});
