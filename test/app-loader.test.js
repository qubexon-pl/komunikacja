"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

test("the /sso page shows the travel loader at once instead of the sign-in form", () => {
  const html = read("login.html");
  const loader = html.indexOf('<script src="/assets/app.loader.js"></script>');
  assert.ok(loader > 0 && loader < html.indexOf("/assets/login.js"), "loaded without defer, before login.js");
  assert.match(html, /\/assets\/app\.loader\.css/);
  const js = read("assets/app.loader.js");
  assert.match(js, /location\.pathname==='\/sso'[\s\S]{0,120}classList\.add\('pv-sso'\)/);
  assert.match(js, /'Szukam połączeń…','Ogarniam miejscówkę…'/);
  assert.match(read("assets/app.loader.css"), /html\.pv-sso \.login-layout\{visibility:hidden\}/);
  // a failed ticket hides the loader and shows the reason on the sign-in form
  assert.match(read("assets/login.js"), /window\.PVLOADER\?\.hide\(\);/);
});

test("switching to Podavo Clean from the account menu shows the loader; assets are public and cached", () => {
  assert.match(read("assets/app.loader.js"), /closest\('#cleanBtn, #groupBtn'\)/);
  const html = read("index.html");
  assert.ok(html.includes('<script src="/assets/app.loader.js"></script>') && html.includes("/assets/app.loader.css"));
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.loader\.js', '\/assets\/app\.loader\.css'/);
});
