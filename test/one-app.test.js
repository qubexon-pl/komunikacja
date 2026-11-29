"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

function runEmbed({ top, href = "https://voyage.podavo.pl/start" } = {}) {
  const sent = [], listeners = {}, docListeners = {};
  const loc = new URL(href);
  const win = { postMessage: (m, o) => sent.push([m, o]) };
  const ctx = {
    URL, setTimeout: (f) => f(), sent,
    location: { get pathname() { return loc.pathname; }, get search() { return loc.search; }, href: loc.href },
    history: { pushState(_s, _t, u) { const n = new URL(u, loc.href); loc.pathname = n.pathname; loc.search = n.search; }, replaceState() {} },
    document: { readyState: "complete", documentElement: { classList: { add() {} } }, addEventListener: (t, f) => { docListeners[t] = f; } },
    addEventListener: (t, f) => { listeners[t] = f; },
  };
  ctx.window = ctx; ctx.window.top = top || ctx.window; ctx.window.self = ctx.window; ctx.window.parent = win;
  vm.runInNewContext(read("assets/app.embed.js"), ctx);
  return { ctx, sent, docListeners };
}

test("standalone Voyage is not embedded and posts nothing", () => {
  const { ctx, sent } = runEmbed();
  assert.equal(ctx.PVEMBED.embedded, false);
  assert.equal(ctx.PVEMBED.post({ type: "x" }), false);
  assert.equal(sent.length, 0);
});

test("inside Podavo: page changes go only to the configured Podavo origin, after it is known", () => {
  const { ctx, sent } = runEmbed({ top: {} });
  assert.equal(ctx.PVEMBED.embedded, true);
  // only the data-free "hello" goes out before the group address is known
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[{ type: "podavo:hello" }, "*"]]);
  ctx.PVEMBED.setParent("https://podavo.pl");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), [{ type: "podavo:path", path: "/start" }, "https://podavo.pl"]);
  ctx.history.pushState(null, "", "/my-trips");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), [{ type: "podavo:path", path: "/my-trips" }, "https://podavo.pl"]);
});

test("inside Podavo: links to Podavo Clean switch the outer app instead of navigating the frame", () => {
  const { ctx, sent, docListeners } = runEmbed({ top: {} });
  ctx.PVEMBED.setParent("https://podavo.pl");
  let prevented = false;
  const a = { id: "cleanBtn", getAttribute: () => "/api/auth/sso/clean?dalej=%2Fclean", hasAttribute: () => false };
  docListeners.click({ target: { closest: () => a }, preventDefault() { prevented = true; }, stopPropagation() {}, button: 0 });
  assert.equal(prevented, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), [{ type: "podavo:switch", app: "clean", path: "/clean" }, "https://podavo.pl"]);
});

test("inside Podavo the sign-in page says so, instead of loading the group page into the frame", () => {
  const { sent } = runEmbed({ top: {}, href: "https://voyage.podavo.pl/login" });
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[{ type: "podavo:hello" }, "*"], [{ type: "podavo:signin-needed" }, "*"]]);
  const server = read("src/server.js");
  assert.match(server, /if \(!user && group && inFrame\(req\)\) \{\n\s+serveStatic\(res, "\/login"/);
  assert.match(server, /!url\.searchParams\.has\("error"\) && !inFrame\(req\)/);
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
