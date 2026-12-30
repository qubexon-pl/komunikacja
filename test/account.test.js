"use strict";
// Konto: the account page laid out like Konto in Podavo Clean (assets/app.account.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");

test("the account page loads after app.js and is cached for offline use", () => {
  const html = read("index.html");
  assert.ok(html.includes('<link rel="stylesheet" href="/assets/app.account.css">'));
  assert.ok(html.indexOf("/assets/app.account.js") > html.indexOf('<script src="/assets/app.js"></script>'));
  const sw = read("assets/app.sw.js");
  assert.match(sw, /'\/assets\/app\.account\.js', '\/assets\/app\.account\.css'/);
});

test("the account button opens the page instead of the old dropdown", () => {
  const js = read("assets/app.account.js");
  assert.match(js, /btn\.removeAttribute\('data-bs-toggle'\)/);
  assert.match(js, /btn\.addEventListener\('click',e=>\{ e\.preventDefault\(\); e\.stopPropagation\(\);/);
  assert.match(read("assets/app.account.css"), /\.acct-source\{display:none !important\}/);
});

test("every account action of the old menu is still reachable from the page", () => {
  const html = read("index.html");
  const js = read("assets/app.account.js");
  for (const id of ["cleanBtn", "groupBtn", "themeBtn", "passwordBtn", "deleteAccountBtn", "logoutBtn", "tourBtn", "aboutBtn", "installBtn"]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is in the page`);
    assert.match(js, new RegExp(`act:'${id}'`), `${id} has a row`);
  }
  assert.match(js, /act==='login'\?\$\('loginLink'\)/);
  assert.match(js, /src\.querySelector\('\.admin-link a'\)/);
});

test("Konto has no photos section: trip photos are managed in Moje podróże", () => {
  const js = read("assets/app.account.js");
  assert.doesNotMatch(js, /Twoje zdjęcia/);
  assert.doesNotMatch(js, /key:'photos'/);
});

test("the back arrow of the admin panel opens Konto", () => {
  assert.match(read("admin.html"), /id="admBack" href="\/admin\/podroze\?dalej=%2Fplan%3Faccount%3D1" aria-label="Wróć do konta"/);
  // The other links share one menu, so the bar fits a phone.
  assert.match(read("admin.html"), /<details class="adm-menu" id="admMenu">[\s\S]*id="admTrips"[\s\S]*id="admGroup"[\s\S]*id="admLogout"[\s\S]*<\/details>/);
  assert.match(read("assets/app.js"), /const askAccount=new URLSearchParams\(location\.search\)\.get\('account'\)==='1'/);
  assert.match(read("assets/app.account.js"), /if\(reopen\) Promise\.resolve\([^;]*sessionUser[^;]*\.then\(open\);/);
});
