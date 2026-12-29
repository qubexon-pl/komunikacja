"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

function runEmbed({ framed = false, href = "https://voyage.podavo.pl/start", config = { groupUrl: "https://podavo.pl" }, referrer = "https://podavo.pl/", navType = "navigate" } = {}) {
  const sent = [], listeners = {}, docListeners = {}, timers = [], classes = new Set();
  const loc = new URL(href);
  const parent = { postMessage: (m, o) => sent.push([JSON.parse(JSON.stringify(m)), o]) };
  let resolveConfig;
  const configLoaded = new Promise((r) => { resolveConfig = r; });
  const ctx = {
    URL, sent,
    setTimeout: (f, ms) => { if (!ms) f(); else timers.push(f); },
    fetch: async (url) => { assert.equal(url, "/api/auth/config"); await configLoaded; return { ok: true, json: async () => config }; },
    location: { get pathname() { return loc.pathname; }, get search() { return loc.search; }, href: loc.href, origin: loc.origin },
    performance: { getEntriesByType: () => [{ type: navType }] },
    history: { pushState(_s, _t, u) { const n = new URL(u, loc.href); loc.pathname = n.pathname; loc.search = n.search; }, replaceState(_s, _t, u) { const n = new URL(u, loc.href); loc.pathname = n.pathname; loc.search = n.search; } },
    document: { readyState: "complete", referrer, documentElement: { classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (c) => classes.delete(c) } }, addEventListener: (t, f) => { docListeners[t] = f; } },
    addEventListener: (t, f) => { listeners[t] = f; },
  };
  ctx.window = ctx;
  ctx.window.parent = framed ? parent : ctx.window;
  vm.runInNewContext(read("assets/app.embed.js"), ctx);
  const flush = async () => { resolveConfig(); for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  return { ctx, sent, docListeners, timers, classes, flush, loc };
}

test("standalone Voyage is not framed, posts nothing and keeps its loaders", () => {
  const { ctx, sent, classes } = runEmbed();
  assert.equal(ctx.PVEMBED.embedded, false);
  assert.equal(ctx.PVEMBED.post({ type: "x" }), false);
  ctx.PVEMBED.ready();
  assert.equal(sent.length, 0);
  assert.equal(classes.size, 0, "no pv-embedded / pv-booting outside the frame");
});

test("every message goes to Podavo's exact origin (never '*'), and hello waits for it instead of going to anyone", async () => {
  const { sent, flush } = runEmbed({ framed: true });
  assert.equal(sent.length, 0, "nothing before the origin is known");
  await flush();
  assert.deepEqual(sent, [[{ type: "podavo:hello" }, "https://podavo.pl"]]);
  assert.ok(sent.every(([, origin]) => origin === "https://podavo.pl"));
});

test("no podavo:path before the first page is ready; then the page, then every route change", async () => {
  const { ctx, sent, flush, classes } = runEmbed({ framed: true, href: "https://voyage.podavo.pl/my-trips?x=1" });
  await flush();
  assert.ok(classes.has("pv-booting"), "an empty #f3f6fa screen while Podavo's loader covers the frame");
  ctx.history.pushState(null, "", "/trip?id=a1");
  assert.deepEqual(sent.map(([m]) => m.type), ["podavo:hello"], "no path while the first page is loading");
  ctx.PVEMBED.ready();
  assert.equal(classes.has("pv-booting"), false);
  assert.deepEqual(sent.at(-1), [{ type: "podavo:path", path: "/trip?id=a1" }, "https://podavo.pl"]);
  ctx.history.pushState(null, "", "/favourites");
  assert.deepEqual(sent.at(-1), [{ type: "podavo:path", path: "/favourites" }, "https://podavo.pl"]);
  ctx.PVEMBED.ready();
  ctx.history.replaceState(null, "", "/favourites");
  assert.equal(sent.filter(([m]) => m.type === "podavo:path").length, 2, "ready twice or the same path does not repeat it");
});

test("a page opened from inside Voyage is never left blank: Podavo's loader covers only the first page", () => {
  const booting = (o) => runEmbed({ framed: true, href: "https://voyage.podavo.pl/plan?account=1", ...o }).classes.has("pv-booting");
  assert.equal(booting({}), true, "opened by Podavo");
  assert.equal(booting({ referrer: "" }), true, "unknown: as opened by Podavo");
  assert.equal(booting({ referrer: "https://voyage.podavo.pl/sso" }), true, "Podavo's loader is still up after the sign-in ticket");
  assert.equal(booting({ referrer: "https://voyage.podavo.pl/admin" }), false, "back from the admin panel");
  assert.equal(booting({ navType: "back_forward" }), false, "the phone's Back button");
  assert.equal(booting({ navType: "reload" }), false, "the language switch");
  assert.equal(booting({ href: "https://voyage.podavo.pl/sso", navType: "reload" }), true, "/sso stays empty");
});

test("/sso never sends podavo:path, even when marked ready or after the fallback timer; no Voyage loader in the frame", async () => {
  const { ctx, sent, flush, timers } = runEmbed({ framed: true, href: "https://voyage.podavo.pl/sso" });
  await flush();
  timers.forEach((f) => f());
  ctx.PVEMBED.ready();
  assert.deepEqual(sent.map(([m]) => m.type), ["podavo:hello"]);
  const loader = read("assets/app.loader.js");
  assert.match(loader, /if\(!\(window\.PVEMBED && window\.PVEMBED\.embedded\)\)\{ if\(document\.body\) start\(\);/);
  const css = read("assets/app.loader.css");
  assert.match(css, /html\.pv-embedded\.pv-booting, html\.pv-embedded\.pv-booting body\{background:#f3f6fa !important\}/);
  assert.match(css, /html\.pv-embedded\.pv-booting \.pvl\{display:none !important\}/);
});

test("a page that never finishes loading still reports itself after the fallback, so Podavo's loader goes", async () => {
  const { sent, flush, timers } = runEmbed({ framed: true, href: "https://voyage.podavo.pl/start" });
  await flush();
  assert.equal(sent.some(([m]) => m.type === "podavo:path"), false);
  timers.forEach((f) => f());
  assert.deepEqual(sent.at(-1), [{ type: "podavo:path", path: "/start" }, "https://podavo.pl"]);
});

test("links to Podavo Clean switch the outer app instead of navigating the frame", async () => {
  const { sent, docListeners, flush } = runEmbed({ framed: true });
  await flush();
  let prevented = false;
  const a = { id: "cleanBtn", getAttribute: () => "/api/auth/sso/clean?dalej=%2Fclean", hasAttribute: () => false };
  docListeners.click({ target: { closest: () => a }, preventDefault() { prevented = true; }, stopPropagation() {}, button: 0 });
  assert.equal(prevented, true);
  assert.deepEqual(sent.at(-1), [{ type: "podavo:switch", app: "clean", path: "/clean" }, "https://podavo.pl"]);
});

test("the sign-in page and a failed ticket say podavo:signin-needed, to Podavo's origin only", async () => {
  const { sent, flush } = runEmbed({ framed: true, href: "https://voyage.podavo.pl/login" });
  await flush();
  assert.deepEqual(sent, [[{ type: "podavo:hello" }, "https://podavo.pl"], [{ type: "podavo:signin-needed" }, "https://podavo.pl"]]);
  const login = read("assets/login.js");
  assert.match(login, /window\.PVEMBED\.post\(\{ type: "podavo:signin-needed" \}\)/);
  assert.doesNotMatch(login, /postMessage\([^)]*"\*"\)/);
  assert.match(login, /location\.replace\(safeReturnTo\(next\)\)/, "after the ticket: replace, so /sso is not in the history");
  const server = read("src/server.js");
  assert.match(server, /if \(!user && group && inFrame\(req\)\) \{\n\s+serveStatic\(res, "\/login"/);
});

test("app.js marks the first page ready after the session and a short wait for favourites, drawn; not after live data", () => {
  const app = read("assets/app.js");
  assert.match(app, /const pageData=\[sessionUser, Promise\.race\(\[favsReady, new Promise\(r=>setTimeout\(r, PV_FAVS_WAIT_MS\)\)\]\)\];/);
  assert.match(app, /const PV_FAVS_WAIT_MS=600;/);
  assert.match(app, /requestAnimationFrame\(\(\)=>requestAnimationFrame\(r\)\)\)\)\s*\.then\(\(\)=>window\.PVEMBED\.ready\(\)\);/);
  assert.doesNotMatch(app, /liveFirst/);
});

test("Voyage may be framed only by the Podavo group page; pages load the embed script first", () => {
  const server = read("src/server.js");
  assert.match(server, /frameAncestors\(\)\.length \? \{ "Content-Security-Policy": `frame-ancestors 'self' \$\{frameAncestors\(\)\.join\(" "\)\}` \} : \{ "X-Frame-Options": "DENY" \}/);
  for (const page of ["index.html", "login.html"]) {
    const html = read(page);
    assert.ok(html.indexOf("/assets/app.embed.js") > 0 && html.indexOf("/assets/app.embed.js") < html.indexOf("/assets/app.loader.js"), page);
  }
  const app = read("assets/app.js");
  assert.match(app, /window\.PVEMBED\?\.setParent\(config\.groupUrl\)/);
  assert.equal((app.match(/window\.PVEMBED\.post\(\{type:'podavo:logout'\}\)/g) || []).length, 2);
});

test("the switching loader never stays: it goes when the page is shown again or after a while", () => {
  const js = read("assets/app.loader.js");
  assert.match(js, /visibilitychange[^\n]*hide\(\)/);
  assert.match(js, /setTimeout\(function\(\)\{ if\(el===r\) hide\(\); \}, 12000\)/);
  assert.match(js, /window\.PVEMBED && window\.PVEMBED\.embedded/);
});

test("frame-ancestors: the group address with and without www, plus extra configured origins", () => {
  let server;
  try { server = require("../src/server.js"); } catch { return; } // needs the app's packages (mssql …)
  const { frameAncestors, inFrame } = server;
  assert.deepEqual(frameAncestors({}), []);
  assert.deepEqual(frameAncestors({ PODAVO_GROUP_URL: "https://podavo.pl" }), ["https://podavo.pl", "https://www.podavo.pl"]);
  assert.deepEqual(frameAncestors({ PODAVO_GROUP_URL: "https://www.podavo.pl/", PODAVO_FRAME_ANCESTORS: "https://podavo-jm.azurewebsites.net javascript:x" }),
    ["https://www.podavo.pl", "https://podavo.pl", "https://podavo-jm.azurewebsites.net"]);
  assert.equal(inFrame({ headers: { "sec-fetch-dest": "iframe" } }), true);
  assert.equal(inFrame({ headers: { "sec-fetch-dest": "document" } }), false);
});

test("the Voyage logo opens the Podavo service menu, the same as in Podavo Clean", () => {
  const html = read("index.html");
  const menu = html.slice(html.indexOf('<div class="dropdown brand-drop">'), html.indexOf("</ul>", html.indexOf('<div class="dropdown brand-drop">')));
  assert.match(menu, /<b>podavo\.voyage<\/b><small>Tu jesteś<\/small>/);
  assert.match(menu, /href="\/api\/auth\/sso\/clean\?dalej=%2Fclean" data-podavo-switch/);
  assert.match(menu, /<b>Wszystkie usługi Podavo<\/b>/);
  const app = read("assets/app.js");
  assert.match(app, /document\.body\.classList\.contains\('has-podavo-menu'\)\)\{ bootstrap\.Dropdown\.getOrCreateInstance\(a\)\.toggle\(\); return; \}/);
  assert.match(app, /document\.body\.classList\.add\('has-podavo-menu'\)/);
  // inside Podavo the menu switches the outer app; standalone it shows the loader while leaving
  assert.match(read("assets/app.embed.js"), /\[data-podavo-switch\]/);
  assert.match(read("assets/app.loader.js"), /\[data-podavo-switch\]/);
});
