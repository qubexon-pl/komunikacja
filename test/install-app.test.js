"use strict";
// "Install app" in the main menu: the desktop side panel and, on phones, the shortcuts in Konto.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

// Runs the installApp block of app.js against a small stand-in for the page.
function boot({ ua = CHROME, standalone = false, native = false, embedded = false, askInstall = false } = {}) {
  const js = read("assets/app.js");
  const start = js.indexOf("(function installApp(){");
  const code = js.slice(start, js.indexOf("\n})();", start) + 6);
  const lis = {}, els = {}, winOn = {}, log = { modals: [], toasts: [], opened: [] };
  const make = (id) => els[id] ||= { id, hidden: false, dataset: {}, on: {}, closest() { return lis[id] ||= { hidden: true }; }, remove() {}, setAttribute() {},
    querySelector: () => make("sub"), addEventListener(t, f) { this.on[t] = f; }, click() { return this.on.click(); } };
  const document = { documentElement: { classList: { contains: (c) => c === "is-native" && native } }, body: { appendChild() {} },
    querySelector: () => null, getElementById: (id) => (id === "installBanner" ? null : make(id)), createElement: () => make("banner") };
  const window = { PVEMBED: { embedded }, open: (u, t) => log.opened.push([u, t]), addEventListener: (t, f) => { winOn[t] = f; } };
  const ctx = { document, window, navigator: { userAgent: ua, platform: "", maxTouchPoints: 0 }, matchMedia: () => ({ matches: standalone }),
    localStorage: { getItem: () => null, setItem() {} }, L2: (pl) => pl, toast: (t) => log.toasts.push(t), Date, askInstall,
    bootstrap: { Modal: { getOrCreateInstance: (el) => ({ show: () => log.modals.push(el.id) }), getInstance: () => null }, Dropdown: { getInstance: () => null } },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ store: null, apk: "/download/voyage.apk" }) }) };
  require("node:vm").runInNewContext(code, ctx);
  return { side: els.sideInstall, els, lis, winOn, log };
}

test("the option is in the menu in a browser, and gone when there is nothing to install", () => {
  assert.equal(boot().side.hidden, false);
  assert.equal(boot({ standalone: true }).side.hidden, true, "already running as an app");
  assert.equal(boot({ native: true }).side.hidden, true, "store app");
});

test("one click opens the browser's own install window, then the option goes away", async () => {
  const p = boot();
  let prompted = 0;
  p.winOn.beforeinstallprompt({ preventDefault() {}, prompt: async () => { prompted++; }, userChoice: Promise.resolve({ outcome: "accepted" }) });
  await p.side.on.click();
  assert.equal(prompted, 1);
  assert.deepEqual(p.log.modals, []);
  p.winOn.appinstalled();
  assert.equal(p.side.hidden, true);
  assert.equal(p.log.toasts.length, 1);
});

test("without the browser's window it shows the steps for that browser", async () => {
  const cases = [
    [CHROME, /Zainstaluj stronę jako aplikację/],
    [CHROME + " Edg/143.0.0.0", /Zainstaluj tę witrynę jako aplikację/],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0", /Firefox 143/],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", /nie instaluje jeszcze/],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", /Dodaj do Docka/],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", /Do ekranu początkowego/],
    ["Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", /Dodaj do ekranu głównego/],
  ];
  for (const [ua, want] of cases) {
    const p = boot({ ua });
    await p.side.on.click();
    assert.deepEqual(p.log.modals, ["installModal"]);
    assert.match(p.els.installSteps.innerHTML, want);
    assert.doesNotMatch(p.els.installSteps.innerHTML, /undefined/);
  }
});

test("phones reach it from the shortcuts in Konto", () => {
  assert.match(read("index.html"), /<button class="side-install" id="sideInstall"[^>]*hidden>/);
  assert.match(read("assets/app.account.js"), /act:'sideInstall'/);
});

const PHONE = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const settle = () => new Promise((done) => setImmediate(done));

test("inside podavo.pl/voyage the option is there and opens Voyage on its own, ready to install", async () => {
  const p = boot({ ua: PHONE, embedded: true });
  await settle();
  assert.equal(p.side.hidden, false);
  assert.equal(p.lis.menuInstall.hidden, false, "in the menu under the logo");
  assert.equal(p.lis.menuApk.hidden, false, "with the APK next to it on Android");
  p.els.menuInstall.on.click();
  assert.deepEqual(p.log.opened, [["/plan?install=1", "_blank"]]);
  assert.doesNotMatch(read("assets/app.loader.css"), /pv-embedded [^{]*install/i, "no rule hides it in the frame");
  const app = boot({ ua: PHONE.replace("Android 16)", "Android 16; wv)"), embedded: true });
  await settle();
  assert.equal(app.lis.menuInstall.hidden, true, "not inside Podavo's own Android app");
  assert.equal(app.lis.menuApk.hidden, true);
});

test("the page opened from podavo.pl starts with the install window", async () => {
  const phone = boot({ ua: PHONE, askInstall: true });
  await settle(); await settle();
  assert.deepEqual(phone.log.modals, ["androidModal"], "browser or APK");
  const pc = boot({ askInstall: true });
  await settle();
  assert.deepEqual(pc.log.modals, ["installModal"]);
  assert.equal(pc.els.installGo.hidden, true);
  pc.winOn.beforeinstallprompt({ preventDefault() {}, prompt: async () => {}, userChoice: Promise.resolve({}) });
  assert.equal(pc.els.installGo.hidden, false, "the button appears once the browser can install");
});
