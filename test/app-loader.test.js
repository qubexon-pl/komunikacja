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
  // the Podavo group's loader, the same as Podavo Clean's: group scene, group mark, messages from every service
  assert.match(js, /'Szukam połączeń…','Zamiatam okruszki z serwera…','Ogarniam miejscówkę…'/);
  // the scene is a pre-rendered WebP (the filtered SVG under a CSS mask was a black box on Android) and nothing masks it
  assert.match(js, /\/assets\/onward\/illustrations\/podavo-group\.webp/);
  assert.doesNotMatch(read("assets/app.loader.css"), /mask-image/);
  assert.ok(fs.existsSync(path.resolve(__dirname, '..', 'assets/onward/illustrations/podavo-group.webp')));
  assert.match(js, /\/assets\/onward\/logos\/podavo-paint-mark\.svg/);
  assert.ok(fs.existsSync(path.resolve(__dirname, '..', 'assets/onward/illustrations/podavo-group.svg')));
  assert.ok(fs.existsSync(path.resolve(__dirname, '..', 'assets/onward/logos/podavo-paint-mark.svg')));
  assert.match(read("assets/app.loader.css"), /html\.pv-sso \.login-layout\{visibility:hidden\}/);
  // a failed ticket hides the loader and shows the reason on the sign-in form
  assert.match(read("assets/login.js"), /window\.PVLOADER\?\.hide\(\);/);
});

test("switching to Podavo Clean from the account menu shows the loader; assets are public and cached", () => {
  assert.match(read("assets/app.loader.js"), /closest\('#cleanBtn, #groupBtn, \[data-podavo-switch\]'\)/);
  const html = read("index.html");
  assert.ok(html.includes('<script src="/assets/app.loader.js"></script>') && html.includes("/assets/app.loader.css"));
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.loader\.js', '\/assets\/app\.loader\.css'/);
});
