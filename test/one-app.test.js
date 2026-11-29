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
  assert.equal(sent.length, 0, "waits for the group address");
  ctx.PVEMBED.setParent("https://podavo.pl");
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[{ type: "podavo:path", path: "/start" }, "https://podavo.pl"]]);
  ctx.history.pushState(null, "", "/my-trips");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), [{ type: "podavo:path", path: "/my-trips" }, "https://podavo.pl"]);
});

test("inside Podavo: links to Podavo Clean switch the outer app instead of navigating the frame", () => {
  const { ctx, sent, docListeners } = runEmbed({ top: {} });
  ctx.PVEMBED.setParent("https://podavo.pl");
  let prevented = false;
  const a = { id: "cleanBtn", getAttribute: () => "/api/auth/sso/clean?dalej=%2Fclean" };
  docListeners.click({ target: { closest: () => a }, preventDefault() { prevented = true; }, stopPropagation() {}, button: 0 });
  assert.equal(prevented, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), [{ type: "podavo:switch", app: "clean", path: "/clean" }, "https://podavo.pl"]);
});

test("Voyage may be framed only by the Podavo group page; pages load the embed script first", () => {
  const server = read("src/server.js");
  assert.match(server, /podavoGroupUrl\(\) \? \{ "Content-Security-Policy": `frame-ancestors 'self' \$\{podavoGroupUrl\(\)\}` \} : \{ "X-Frame-Options": "DENY" \}/);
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
