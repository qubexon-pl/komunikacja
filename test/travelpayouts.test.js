"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createServer } = require("../src/server");
const { DRIVE_CODE, driveEnabled, withDrive } = require("../src/travelpayouts");

const SRC = "https://emrldtp.com/NjI3MzY0.js?t=627364";

function setEnv(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}
async function start(t) {
  const server = createServer({ database: {}, auth: { resolveSession: async () => null } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("Drive is on for the public site only and can be switched off", () => {
  assert.equal(driveEnabled({ APP_BASE_URL: "https://voyage.podavo.pl" }), true);
  assert.equal(driveEnabled({ NODE_ENV: "production" }), true);
  assert.equal(driveEnabled({ APP_BASE_URL: "http://localhost:3000" }), false);
  assert.equal(driveEnabled({}), false);
  assert.equal(driveEnabled({ APP_BASE_URL: "https://voyage.podavo.pl", TRAVELPAYOUTS_DRIVE: "off" }), false);
  assert.equal(withDrive("<head><script></script></head>", {}), "<head><script></script></head>");
});

test("the app pages carry the Drive code once, first in <head>; sign-in pages never do", async (t) => {
  setEnv(t, { APP_BASE_URL: "https://voyage.podavo.pl", PODAVO_GROUP_URL: undefined, TRAVELPAYOUTS_DRIVE: undefined });
  const base = await start(t);
  for (const page of ["/plan", "/destinations", "/my-trips", "/welcome"]) {
    const html = await (await fetch(base + page)).text();
    assert.ok(html.includes(DRIVE_CODE) && html.includes(SRC), page);
    assert.equal(html.split("emrldtp.com").length, 2, `${page}: once`);
    const at = html.indexOf(DRIVE_CODE);
    assert.equal(html.indexOf("<script"), at, `${page}: before the other scripts`);
    assert.ok(at < html.indexOf("</head>"), `${page}: in <head>`);
  }
  for (const page of ["/login", "/sso"]) {
    const res = await fetch(base + page);
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /emrldtp/, page);
  }
});

test("local pages and the files the Android and iOS apps ship have no Drive code", async (t) => {
  setEnv(t, { APP_BASE_URL: "http://localhost:3000", NODE_ENV: undefined, TRAVELPAYOUTS_DRIVE: undefined });
  const base = await start(t);
  assert.doesNotMatch(await (await fetch(`${base}/plan`)).text(), /emrldtp/);
  for (const file of ["index.html", "login.html", "welcome.html", "admin.html"])
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), /emrldtp/, file);
});
