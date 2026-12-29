"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createServer } = require("../src/server");
const { createPhotoApi } = require("../src/photos");
const { DRIVE_CODE } = require("../src/travelpayouts");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
async function start(t, options = {}) {
  const server = createServer({ database: {}, auth: { resolveSession: async () => null }, ...options });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("the privacy page is public, linked from every entry page and shipped with the apps", async (t) => {
  const base = await start(t);
  const res = await fetch(`${base}/privacy`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>Prywatność i cookies/);
  const old = await fetch(`${base}/prywatnosc`, { redirect: "manual" });
  assert.equal(old.headers.get("location"), "/privacy");
  for (const page of ["index.html", "login.html", "welcome.html"]) assert.match(read(page), /href="\/privacy"/, page);
  assert.match(read("assets/app.account.js"), /act:'privacy'/);
  assert.match(read("scripts/build-web.mjs"), /'privacy\.html'/);
  assert.match(read(".github/workflows/build-after-merge.yml"), /cp -r src .* privacy\.html /);
});

test("both languages name the controller, the cookies the server sets, the recipients and the rights", () => {
  const html = read("privacy.html");
  const parts = { pl: html.split('<article class="pp-pl"')[1].split("</article>")[0], en: html.split('<article class="pp-en"')[1].split("</article>")[0] };
  for (const [lang, text] of Object.entries(parts)) {
    for (const word of ["JIT Jakub Miasik", "8133307581", "administrator@podavo.pl", "35-312 Rzeszów", "https://maps.google.com/help/terms_maps/", "https://policies.google.com/privacy", "rzbus_session", "rzbus_oauth_state", "podavo.consent", "Travelpayouts", "Microsoft Azure", "PayU", "Google", "uodo.gov.pl"])
      assert.ok(text.includes(word), `${lang}: ${word}`);
  }
  const rows = (s) => (s.match(/<tr>/g) || []).length, items = (s) => (s.match(/<li>/g) || []).length, heads = (s) => (s.match(/<h2/g) || []).length;
  assert.deepEqual([rows, items, heads].map((f) => f(parts.pl)), [rows, items, heads].map((f) => f(parts.en)), "the same rows, points and sections in both");
});

function consentPage({ stored = null, native = false } = {}) {
  const store = new Map(stored ? [["podavo.consent", JSON.stringify(stored)]] : []);
  const ran = [], body = [], state = { reloads: 0, events: [] };
  let click;
  const code = { textContent: DRIVE_CODE };
  const ctx = {
    Date, JSON, String,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { reload: () => { state.reloads += 1; } },
    document: {
      readyState: "complete", documentElement: { lang: "pl" },
      head: { appendChild: (s) => ran.push(s) },
      body: { appendChild: (b) => body.push(b) },
      createElement: () => ({ setAttribute() {}, remove() {} }),
      getElementById: (id) => (id === "pvConsent" && body.length ? { remove: () => body.pop() } : null),
      querySelector: () => code,
      querySelectorAll: (q) => (q.startsWith("script[") ? [code] : []),
      addEventListener: (type, f) => { click = f; },
    },
  };
  ctx.Event = class { constructor(type) { this.type = type; } };
  ctx.window = { ONWARD: { native }, dispatchEvent: (e) => state.events.push(e.type) };
  vm.runInNewContext(read("assets/app.consent.js"), ctx);
  const press = (answer, kind = "partner") => click({ target: { closest: () => ({ dataset: { consentKind: kind, consentSet: answer } }) } });
  return { ran, body, state, press, has: ctx.window.PVCONSENT.has, saved: () => JSON.parse(store.get("podavo.consent") || "null") };
}

test("Drive's code cannot run by itself and runs only after the visitor agrees", () => {
  assert.match(DRIVE_CODE, /^<script type="text\/plain" data-consent="partner"/);
  const p = consentPage();
  assert.equal(p.body.length, 1, "asked");
  assert.equal(p.ran.length, 0, "nothing before the answer");
  p.press("yes");
  assert.equal(p.ran.length, 1);
  assert.equal(p.body.length, 0);
  assert.equal(p.saved().yes, true);
  p.press("no");
  assert.equal(p.saved().yes, false);
  assert.equal(p.state.reloads, 1, "withdrawn: the page opens again without it");
});

test("a refusal is remembered for 6 months, an agreement starts Drive without asking, the apps never ask", () => {
  const now = Date.now(), day = 86400000;
  const no = consentPage({ stored: { v: 1, yes: false, at: now - 100 * day } });
  assert.deepEqual([no.body.length, no.ran.length], [0, 0]);
  const yes = consentPage({ stored: { v: 1, yes: true, at: now - 100 * day } });
  assert.deepEqual([yes.body.length, yes.ran.length], [0, 1]);
  const old = consentPage({ stored: { v: 1, yes: true, at: now - 200 * day } });
  assert.deepEqual([old.body.length, old.ran.length], [1, 0]);
  const app = consentPage({ native: true });
  assert.deepEqual([app.body.length, app.ran.length], [0, 0]);
});

test("Google Maps has its own consent: it does not start Drive, and Drive's does not allow the map", () => {
  const p = consentPage();
  assert.equal(p.has("maps"), false);
  p.press("yes");
  assert.equal(p.has("maps"), false);
  const q = consentPage();
  q.press("yes", "maps");
  assert.deepEqual([q.has("maps"), q.has("partner"), q.ran.length, q.body.length], [true, false, 0, 1]);
  assert.deepEqual(q.state.events, ["pv-maps-consent"]);
  q.press("no", "maps");
  assert.deepEqual([q.has("maps"), q.state.reloads], [false, 1]);
  const app = read("assets/app.js"), index = read("index.html");
  assert.ok(index.indexOf("app.consent.js") < index.indexOf('"/assets/app.js"'), "app.js asks for the consent when it starts");
  assert.match(app, /function gmFrame[\s\S]*?if\(!mapsAllowed\(\)\) return[\s\S]*?<iframe class="gm-frame"/);
  assert.equal((app.match(/ensureGoogle\(CFG\.gkey\)/g) || []).length, 2, "both Google base maps are behind mapsAllowed()");
});

test("fonts come from Voyage itself, with their licences, and no page asks Google for them", async (t) => {
  for (const file of ["index.html", "login.html", "welcome.html", "admin.html", "privacy.html", "assets/app.sw.js"]) assert.doesNotMatch(read(file), /fonts\.(googleapis|gstatic)/, file);
  const base = await start(t);
  const files = [...read("assets/app.fonts.css").matchAll(/url\((\/assets\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.equal(files.length, 14);
  for (const file of files) {
    const res = await fetch(base + file);
    assert.equal(res.status, 200, file);
    assert.equal(res.headers.get("content-type"), "font/woff2");
    assert.match(res.headers.get("cache-control"), /immutable/);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), "wOF2");
  }
  for (const name of ["archivo", "inter", "plus-jakarta-sans"]) assert.match(read(`assets/fonts/OFL-${name}.txt`), /SIL OPEN FONT LICENSE/i);
});

test("deleting an account deletes its photo files, but only once the code was right", async (t) => {
  const deleted = [], log = [];
  const storage = { kind: "local", delete: async (p) => { if (p.startsWith("bad")) throw new Error("no access"); deleted.push(p); } };
  const photos = createPhotoApi({ repo: { paths: async () => ["u-1/a/one.jpg", "bad/two.jpg"] }, storage, log: { error: (m) => log.push(m), warn() {} } });
  const base = await start(t, {
    photos,
    auth: {
      resolveSession: async () => ({ id: "user-1", email: "a@example.com" }),
      confirmAccountDeletion: async (_user, code) => { if (code !== "123456") throw Object.assign(new Error("Kod jest nieprawidłowy."), { statusCode: 400 }); },
    },
  });
  const confirm = (code) => fetch(`${base}/api/auth/account/delete/confirm`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: "rzbus_session=x" }, body: JSON.stringify({ code }) });
  assert.notEqual((await confirm("000000")).status, 200);
  assert.deepEqual(deleted, []);
  assert.equal((await confirm("123456")).status, 200);
  assert.ok(deleted.includes("u-1/a/one.jpg"));
  assert.equal(log.length, 1, "a file left behind is logged, and the account is still deleted");
});
