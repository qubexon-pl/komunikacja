"use strict";

// Reorganization phase 1 (data fixes): return-leg estimates, landing date, city as the trip destination, one readiness
// source for the card and the task list, honest alert freshness, deal subtitles from the results, warm places and
// no em dashes in app copy.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
function load(...files) { const ctx = { URLSearchParams, encodeURIComponent }; ctx.window = ctx; for (const f of files) vm.runInNewContext(read(f), ctx); return ctx; }
const L2 = (pl) => pl;

test("return plan: home arrival = landing + exit + the same ride as to the airport, after midnight", () => {
  const { PVD } = load("assets/app.dashboard.js");
  // Delegacja Londyn: out of home 11:44 for the 16:05 flight (2 h check-in) → 2 h 21 min to the airport.
  const r = PVD.returnPlan({ outDay: "2027-01-13", outDep: "16:05", leaveDay: "2027-01-13", leaveClock: "11:44", retDay: "2027-01-15", retDep: "21:25", retArrDay: "2027-01-15", retArr: "00:45", xferMin: 55, stayMin: 10 });
  assert.deepEqual({ ...r.landing }, { day: "2027-01-16", clock: "00:45" });
  assert.equal(r.travelMin, 141);
  assert.equal(r.home.day, "2027-01-16");
  assert.equal(r.home.clock, "03:36"); // 00:45 + 30 + 141
  assert.notEqual(r.home.clock, "00:45");
});

test("return plan: latest leave for the airport = departure − check-in − transfer (+ ride from the stay)", () => {
  const { PVD } = load("assets/app.dashboard.js");
  const r = PVD.returnPlan({ retDay: "2027-01-15", retDep: "21:25", retArr: "00:45", xferMin: 55, stayMin: 10 });
  assert.deepEqual({ day: r.leave.day, clock: r.leave.clock, minutes: r.leave.minutes }, { day: "2027-01-15", clock: "18:20", minutes: 65 });
  assert.equal(r.home, null, "no ride to the airport planned: no home time is invented");
  assert.equal(PVD.returnPlan({ retDay: "2027-01-15", retDep: "21:25", retArr: "23:00" }).leave, null, "no transfer: no leave time");
});

test("trip timeline: return transfer and estimated home arrival, landing with its date", () => {
  const src = read("assets/app.js");
  const fn = src.slice(src.indexOf("function twJourneyItems("), src.indexOf("function twWorkspace("));
  assert.match(fn, /Wyjazd na lotnisko/);
  assert.match(fn, /RP\.home\.clock/);
  assert.match(fn, /Lądowanie \(\$\{shortDay\(landDay\)\}\)/);
  assert.doesNotMatch(fn, /time:T\.ret\.arr, icon:'house'/, "home is no longer the landing time");
  assert.match(src, /arrDate:landDayOf\(x\)!==x\.day/);
  assert.match(read("assets/app.tripdash.js"), /x\.arrDate\?`<small class="tw-date">/);
});

test("destination: the city, not the airport (Rzym Fiumicino → Rzym), map kept in step with src/airports.js", () => {
  const { PVD } = load("assets/app.dashboard.js");
  assert.equal(PVD.cityName("Rzym Fiumicino"), "Rzym");
  assert.equal(PVD.cityName("Rzym Ciampino (CIA)"), "Rzym");
  assert.equal(PVD.cityName("Londyn Stansted, Wielka Brytania"), "Londyn, Wielka Brytania");
  assert.equal(PVD.cityName("Bergamo"), "Bergamo");
  const { AIRPORTS } = require("../src/airports.js");
  const byCountry = {};
  for (const a of AIRPORTS) (byCountry[a.country] ||= []).push(a);
  const want = {};
  for (const a of AIRPORTS) {
    const w = a.city.split(" ");
    for (let k = w.length - 1; k >= 1; k--) {
      const p = w.slice(0, k).join(" ");
      if (byCountry[a.country].some((b) => b !== a && (b.city === p || b.city.startsWith(p + " ")))) { want[a.city] = p; break; }
    }
  }
  assert.deepEqual({ ...PVD.AIRPORT_CITY }, want);
});

test("readiness: the task list starts with the card's first missing item (documents)", () => {
  const { PVT, PVD } = load("assets/app.trips.js", "assets/app.dashboard.js");
  const R = PVT.readiness({ plane: true, transport: "planned", xferNeeded: true, xfer: true, access: true, nights: 2, hotel: true, hotelKnown: true, roundTrip: true, ret: true, docs: { done: 0, total: 0 }, tasks: { done: 0, total: 8 } });
  assert.equal(R.top.id, "docs");
  const tasks = PVD.nextActions({ state: "PRE_DEPARTURE", hotel: true, stayNights: 2, xferNeeded: true, xfer: true, explore: {}, prep: { done: 0, total: 8 }, daysLeft: 23, ready: R }, L2);
  assert.equal(tasks[0].id, "docs");
  assert.equal(tasks[0].attrs, R.top.attrs);
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length, "no duplicate tasks");
});

test("trip cards: the countdown shows on every upcoming trip, also one set back to Planowanie", () => {
  assert.match(read("assets/app.js"), /const countdown=\(life\.state==='PRE_DEPARTURE'\|\|life\.state==='PLANNING'\)&&left!=null/);
});

test("price alert: older than two check intervals → 'stale', not 'watching'", () => {
  const { PVT } = load("assets/app.trips.js");
  const now = Date.parse("2026-12-21T12:00:00Z");
  const base = { currentPrice: 400, maxPrice: 300, everyHours: 6, day: "2027-03-01" };
  assert.equal(PVT.alertFacts({ ...base, priceCheckedAt: "2026-11-27T08:00:00Z" }, { today: "2026-12-21", now }).status, "stale");
  assert.equal(PVT.alertFacts({ ...base, priceCheckedAt: "2026-12-21T05:00:00Z" }, { today: "2026-12-21", now }).status, "watching");
  assert.match(read("assets/app.js"), /stale:\['stale','triangle-exclamation',L2\('Brak aktualnej ceny'/);
});

test("price alert server: a re-read of the same price moves the check time", async () => {
  const { createPriceAlerts } = require("../src/price-alerts.js");
  const checked = [];
  const alert = { id: "a1", from: "KTW", to: "CIA", day: "2027-03-01", back: null, airline: "", maxPrice: 300, lastPrice: 400, lastCheckedAt: "2026-11-27T08:00:00.000Z", lastScanAt: new Date().toISOString(), everyHours: 6 };
  const db = { active: async () => [alert], checked: async (id, price) => checked.push([id, price]), scanned: async () => {}, notified: async () => {} };
  const flights = { cheapest: () => ({ pricePln: 400, collectedAt: "2026-12-21T10:00:00.000Z", airline: "WIZZ" }), pairsFor: () => [] };
  const alerts = createPriceAlerts({ db, flights, sources: {} });
  await alerts.tick();
  assert.deepEqual(checked, [["a1", 400]]);
  checked.length = 0;
  alert.lastCheckedAt = "2026-12-21T10:00:00.000Z";
  await alerts.tick();
  assert.deepEqual(checked, [], "nothing new read: no write");
});

test("Planuj: warm places need ≥ 18 °C and < 50% rain; deal subtitle lists the airports of the shown flights", () => {
  const { PVH } = load("assets/app.home.js");
  const d = (code, max, rain, from) => ({ code, city: code, country: "Włochy", flightPln: 99, outbound: { day: "2027-01-10", from }, weather: { min: 8, max, rainChance: rain } });
  assert.deepEqual(PVH.warm({ destinations: [d("FCO", 15, 68, "KRK"), d("MLA", 19, 60, "KRK"), d("PFO", 21, 20, "KRK")] }).map((x) => x.code), ["PFO"]);
  assert.equal(PVH.warm({ destinations: [d("FCO", 15, 68, "KRK")] }).length, 0);
  const html = PVH.home({ near: { destinations: [d("STN", 5, 80, "KSC"), d("LTN", 6, 80, "KRK")], originAirports: [{ code: "RZE" }, { code: "LUZ" }, { code: "KRK" }] } }, {});
  assert.match(html, /Najtańsze zapisane loty z lotnisk: KSC, KRK\./);
  assert.doesNotMatch(html, /RZE|LUZ/);
});

test("Kierunki subtitle no longer says Polish airports (KSC is in Slovakia)", () => {
  assert.match(read("assets/app.js"), /Sprawdź, dokąd polecisz z lotnisk w okolicy\./);
  assert.doesNotMatch(read("assets/app.js") + read("assets/i18n.js"), /z polskich lotnisk|Polish airports/);
});

test("photo storage bar shows the used space", () => {
  const src = read("assets/app.gallery.js");
  assert.match(src, /Wykorzystano \$\{gbNum\(u\.used, 2\)\} z \$\{gbNum\(u\.limit, 1\)\} GB/);
  assert.match(src, /<i style="width:\$\{shown\}%">/);
});

test("no em dash (U+2014) in app copy, docs or assets", () => {
  const skip = new Set(["node_modules", ".git", "vendor"]); // vendor: other projects' files, kept as published
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|css|html|md|json|sql|py|txt|csv)$/.test(e.name) && fs.readFileSync(p, "utf8").includes("\u2014")) bad.push(path.relative(root, p));
    }
  };
  for (const d of ["assets", "src", "docs", "test"]) walk(path.join(root, d));
  for (const f of fs.readdirSync(root)) if (/\.(html|md)$/.test(f) && read(f).includes("\u2014")) bad.push(f);
  assert.deepEqual(bad, []);
});
