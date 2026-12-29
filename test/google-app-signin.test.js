"use strict";
// Google sign-in of the Android app: the phone's browser goes through Google and hands the app a single-use code.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");
const { createServer } = require("../src/server");
const { createAccounts } = require("../src/accounts");

const sha = (v) => crypto.createHash("sha256").update(v).digest("base64url");
const VERIFIER = "v".repeat(43), CHALLENGE = sha(VERIFIER);
const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8");

// Just enough of podavo-mdm and the app database for one Google account.
function fakeAccounts() {
  const states = new Map();
  const account = { AccountId: "acc-1", AccountGuid: "11111111-1111-1111-1111-111111111111", Email: "ola@example.com", Name: "Ola" };
  const request = () => {
    const v = {};
    const r = {
      input: (name, a, b) => { v[name] = b === undefined ? a : b; return r; },
      query: async (q) => {
        const key = Buffer.isBuffer(v.h) ? v.h.toString("hex") : "";
        if (/INSERT INTO mdm\.OAuthState/.test(q)) states.set(key, { CodeVerifier: v.v, ReturnTo: v.r, ExpiresAt: new Date(Date.now() + v.min * 60000) });
        if (/DELETE FROM mdm\.OAuthState OUTPUT/.test(q)) { const row = states.get(key); states.delete(key); return { recordset: row ? [row] : [] }; }
        if (/FROM mdm\.Account a WHERE a\.AccountId/.test(q)) return { recordset: v.id === account.AccountId ? [account] : [] };
        if (/dbo\.AppUser/.test(q)) return { recordset: [{ user_id: v.id, email: v.email, display_name: v.name, is_admin: false }] };
        return { recordset: [] };
      },
    };
    return r;
  };
  const accounts = createAccounts({ mdm: { request }, local: { request } });
  return { accounts, states };
}

test("the app's code works once, and only with the secret the app made", async () => {
  const { accounts, states } = fakeAccounts();
  const code = async () => { const c = crypto.randomBytes(32).toString("base64url"); await accounts.saveOAuthState(c, CHALLENGE, "account:acc-1", 5); return c; };
  const c = await code();
  assert.ok(![...states.keys()].includes(c), "only the hash of the code is stored");
  const signed = await accounts.signInWithAppCode({ code: c, verifier: VERIFIER });
  assert.equal(signed.user.email, "ola@example.com");
  assert.ok(signed.session.token);
  await assert.rejects(accounts.signInWithAppCode({ code: c, verifier: VERIFIER }), /wygasło/);
  await assert.rejects(accounts.signInWithAppCode({ code: await code(), verifier: "x".repeat(43) }), /wygasło/);
  await assert.rejects(accounts.signInWithAppCode({}), /wygasło/);
  // a sign-in state (what Google sees) is not a code
  await accounts.saveOAuthState("state", CHALLENGE, `app:${CHALLENGE}`);
  await assert.rejects(accounts.signInWithAppCode({ code: "state", verifier: VERIFIER }), /wygasło/);
});

async function start(t) {
  const env = { APP_BASE_URL: "https://voyage.example", GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret" };
  const previous = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "at" });
    if (String(url).startsWith("https://openidconnect.googleapis.com/")) return Response.json({ sub: "g-1", email: "ola@example.com", email_verified: true, name: "Ola" });
    return realFetch(url, init);
  };
  const states = new Map(), calls = [];
  const auth = {
    resolveSession: async () => null,
    saveOAuthState: async (s, codeVerifier, returnTo) => { states.set(s, { codeVerifier, returnTo }); },
    consumeOAuthState: async (s) => { const row = states.get(s) || null; states.delete(s); return row; },
    createAppCode: async (profile, challenge) => { calls.push({ profile, challenge }); return "one-time"; },
    signInWithAppCode: async (body) => { calls.push(body); return { user: { id: "u", email: "ola@example.com" }, session: { token: "session-token" } }; },
    signInWithGoogle: async () => assert.fail("the browser must not get a session of its own"),
  };
  const server = createServer({ database: {}, auth });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    global.fetch = realFetch;
    for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await new Promise((r) => server.close(r));
  });
  return { base: `http://127.0.0.1:${server.address().port}`, calls };
}

test("server: Google in the browser ends with a link that opens the app, and the app trades the code for a session", async (t) => {
  const { base, calls } = await start(t);
  const config = await (await fetch(`${base}/api/auth/config`)).json();
  assert.equal(config.googleAppUrl, "https://voyage.example/api/auth/google");
  assert.equal((await fetch(`${base}/api/auth/google?app=bad`, { redirect: "manual" })).status, 400);

  const begin = async () => {
    const r = await fetch(`${base}/api/auth/google?app=${CHALLENGE}`, { redirect: "manual" });
    const google = new URL(r.headers.get("location"));
    assert.equal(google.searchParams.get("prompt"), "select_account");
    return { state: google.searchParams.get("state"), headers: { Cookie: r.headers.get("set-cookie").split(";", 1)[0] } };
  };
  const one = await begin();
  const back = await fetch(`${base}/api/auth/google/callback?code=g&state=${one.state}`, { redirect: "manual", headers: one.headers });
  const html = await back.text();
  assert.equal(back.status, 200);
  assert.equal(back.headers.get("cache-control"), "no-store");
  assert.match(html, new RegExp(`href="intent://signin\\?code=one-time&amp;c=${CHALLENGE}#Intent;scheme=app\\.podavo\\.voyage;package=app\\.podavo\\.voyage;end"`));
  assert.doesNotMatch(String(back.headers.get("set-cookie")), /session/i);
  assert.deepEqual(calls[0], { profile: { subject: "g-1", email: "ola@example.com", displayName: "Ola" }, challenge: CHALLENGE });

  // the person refused at Google: also back to the app
  const two = await begin();
  const refused = await fetch(`${base}/api/auth/google/callback?error=access_denied&state=${two.state}`, { redirect: "manual", headers: two.headers });
  assert.match(await refused.text(), /intent:\/\/signin\?error=google&amp;c=/);

  const headers = { "Content-Type": "application/json", Origin: "https://localhost", "X-Auth-Mode": "token" };
  const done = await fetch(`${base}/api/auth/google/app`, { method: "POST", headers, body: JSON.stringify({ code: "one-time", verifier: VERIFIER }) });
  assert.equal((await done.json()).token, "session-token");
  assert.equal((await fetch(`${base}/api/auth/google/app`, { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body: "{}" })).status, 403);
});

// Runs assets/app.native.js as the Android app would.
function app({ stored = {}, launchUrl, page = "/login.html", answer = { token: "tok", user: { id: "u" } }, ok = true } = {}) {
  const noop = () => {}, on = {}, went = [], opened = [], posts = [], saved = {}, ready = [], bars = [];
  const store = new Map(Object.entries(stored));
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const el = { classList: { add: noop, remove: noop, toggle: noop }, style: { setProperty: noop }, appendChild: noop, addEventListener: noop };
  const listen = (name, fn) => { on[name] = fn; };
  const Plugins = {
    App: { addListener: listen, getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : undefined) },
    Browser: { addListener: listen, open: async ({ url }) => { opened.push(url); } },
    SecureStoragePlugin: { get: async () => { throw new Error("empty"); }, set: async ({ value }) => { saved.token = value; }, remove: noop },
    StatusBar: { setStyle: async (o) => { bars.push(o.style); }, setBackgroundColor: async (o) => { bars.push(o.color); } },
    SystemBars: { setStyle: async (o) => { bars.push(`${o.bar} ${o.style}`); } },
    SocialLogin: { initialize: () => assert.fail("Android must not need a Google client id") },
  };
  const window = {
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android", Plugins }, ONWARD_CONFIG: { apiBase: "https://api.example", google: { webClientId: "" } },
    fetch: async (url, init) => { posts.push({ url, body: JSON.parse(init.body) }); return Response.json(answer, { status: ok ? 200 : 400 }); },
    addEventListener: noop, location: { pathname: page, replace: (u) => went.push(u) }, history: {}, localStorage: storage, sessionStorage: storage,
    matchMedia: () => ({ matches: false, addEventListener: noop }), visualViewport: null, innerWidth: 390, innerHeight: 800, navigator: {},
  };
  const document = { documentElement: el, body: el, addEventListener: (n, fn) => { if (n === "DOMContentLoaded") ready.push(fn); }, querySelector: () => null, querySelectorAll: () => [], createElement: () => el };
  Object.assign(window, { window, document });
  vm.runInContext(read("assets", "app.native.js"), vm.createContext({ ...window, console: { warn: noop, log: noop, error: noop }, crypto: crypto.webcrypto, TextEncoder, URLSearchParams, Headers, btoa, setTimeout, clearTimeout }));
  return { ON: window.ONWARD, on, went, opened, posts, saved, store, bars, ready };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test("app: Google opens in the browser and the link back signs in, without a client id in the build", async () => {
  const a = app();
  assert.equal(a.ON.googleReady({ googleAppUrl: "https://voyage.example/api/auth/google" }), true);
  const done = a.ON.googleSignIn("https://voyage.example/api/auth/google");
  await settle();
  const challenge = new URL(a.opened[0]).searchParams.get("app");
  a.on.appUrlOpen({ url: "app.podavo.voyage://signin?code=stolen&c=someone-else" });
  await settle();
  assert.equal(a.posts.length, 0, "a link this app did not ask for is ignored");
  a.on.appUrlOpen({ url: `app.podavo.voyage://signin?code=abc&c=${challenge}` });
  await done;
  assert.equal(a.posts[0].url, "https://api.example/api/auth/google/app");
  assert.equal(a.posts[0].body.code, "abc");
  assert.equal(sha(a.posts[0].body.verifier), challenge);
  assert.equal(a.saved.token, "tok");
});

test("app: a refusal at Google and a closed browser give a readable message", async () => {
  const a = app();
  const refused = a.ON.googleSignIn("https://voyage.example/api/auth/google");
  await settle();
  a.on.appUrlOpen({ url: `app.podavo.voyage://signin?error=google&c=${new URL(a.opened[0]).searchParams.get("app")}` });
  await assert.rejects(refused, /Logowanie przez Google nie powiodło się/);
  const closed = a.ON.googleSignIn("https://voyage.example/api/auth/google");
  await settle();
  a.on.browserFinished();
  await assert.rejects(closed, /zostało przerwane/);
});

test("app: closed by Android while the browser was open, it signs in from the link that starts it again", async () => {
  const stored = { "onward.google": JSON.stringify({ verifier: VERIFIER, challenge: CHALLENGE }) };
  const a = app({ stored, page: "/index.html", launchUrl: `app.podavo.voyage://signin?code=abc&c=${CHALLENGE}` });
  await settle();
  assert.equal(a.saved.token, "tok");
  assert.deepEqual(a.went, ["/index.html"], "home, not the welcome page");
  const plain = app({ page: "/index.html" });
  await settle();
  assert.deepEqual(plain.went, ["/welcome.html"]);
});

test("app: dark status bar icons on the light sign-in page, white ones under the navy top bar", async () => {
  const login = app(), home = app({ page: "/index.html" });
  for (const a of [login, home]) a.ready.forEach((fn) => { try { fn(); } catch { /* needs more of a browser */ } });
  assert.deepEqual(login.bars, ["LIGHT", "#F4F7FB", "NavigationBar LIGHT"]);
  assert.deepEqual(home.bars, ["DARK", "#173B70", "NavigationBar DEFAULT"]);
  const manifest = read("android", "app", "src", "main", "AndroidManifest.xml");
  assert.match(manifest, /BROWSABLE" \/>\s*<data android:scheme="app\.podavo\.voyage" android:host="signin" \/>/);
});
