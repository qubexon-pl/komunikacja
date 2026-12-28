"use strict";

// "Zapytaj" on Planuj, Kierunki, Alerty and Komunikacja: the page decides what the app looks up, the model only points at
// options by id, and the cards carry the app's own numbers.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { createPageAsk } = require("../src/page-ask");
const { createFlightStore } = require("../src/flights");
const { createDiscover } = require("../src/discover");

const NOW = Date.parse("2026-12-28T10:00:00Z"), HOME = { lat: 50.04, lon: 22 };
const PLACES = { "Praga, Czechy": [50.087, 14.421], "Mediolan, Włochy": [45.464, 9.19], "Rynek": [50.0375, 22.0049], "Dworzec Główny": [50.043, 22.008], "Kraków, Polska": [50.06, 19.94] };
const NONE = { from: "", to: "", day: "", back: "", windowFrom: "", windowTo: "", nights: null, time: "", arriveBy: false };
const fare = (from, to, day, pricePln, over = {}) => ({ airline: "RYANAIR", from, to, day, departure: `${day}T10:00`, price: pricePln, currency: "PLN", pricePln, collectedAt: "2026-12-28T08:00:00Z", ...over });
async function store(rows) {
  const flights = createFlightStore({ database: { readFares: async () => rows, replaceFares: async () => {}, saveNetwork: async () => {} }, now: () => new Date(NOW) });
  await flights.load();
  return flights;
}
const RIDE = { trips: [{ dep: { day: "2026-12-28", clock: "11:05" }, arr: { day: "2026-12-28", clock: "11:20" }, startMs: 1, minutes: 15, transfers: 0, walkMin: 4, shape: [{ points: [] }],
  steps: [{ kind: "walk", from: "START", to: "Dworzec", dep: "11:05", arr: "11:07", minutes: 2 }, { kind: "bus", line: "0A", headsign: "Lisia Góra", from: "Dworzec", to: "Rynek", dep: "11:07", arr: "11:18", minutes: 11, stops: 4, live: true, delayMin: 2 }, { kind: "walk", from: "Rynek", to: "END", dep: "11:18", arr: "11:20", minutes: 2 }] }], walk: { minutes: 22 } };
function setup({ parts, picks = [], flights = null, extra = {} }) {
  const calls = [], transitAsked = [];
  const llm = { enabled: () => true, model: () => "m", label: () => "l", askJson: async (a) => { const user = JSON.parse(a.user); calls.push({ name: a.name, system: a.system, user }); return a.name === "page_question_parts" ? { ...NONE, ...parts } : { answer: "Odpowiedź.", picks: typeof picks === "function" ? picks(user.data.options) : picks }; } };
  const geocode = async (q) => ({ places: PLACES[q] ? [{ label: q, points: [PLACES[q]] }] : [] });
  const suggest = async (q) => (PLACES[q] ? [{ label: q, point: PLACES[q] }] : []);
  const page = createPageAsk({ llm, flights, geocode, suggest, now: () => NOW, drive: async () => ({ km: 620, minutes: 400 }), transit: async (q) => { transitAsked.push(q); return RIDE; }, discover: flights ? createDiscover({ flights }).discover : null, ...extra });
  return { page, calls, transitAsked };
}

test("Planuj compares flights, train and car; only picked options come back, with the app's prices", async () => {
  const flights = await store([fare("KRK", "PRG", "2027-01-15", 120), fare("PRG", "KRK", "2027-01-17", 90)]);
  const { page, calls } = setup({ flights, parts: { to: "Praga, Czechy", day: "2027-01-15", back: "2027-01-17", nights: 2 }, picks: (o) => [o.find((x) => x.kind === "flight").id, o.find((x) => x.kind === "car").id, "o99"] });
  const r = await page.ask("u", { page: "plan", question: "Co szybsze i tańsze do Pragi?", home: HOME, start: "ul. Tajna 5, Rzeszów" });
  assert.deepEqual(calls[1].user.data.options.map((o) => o.kind), ["flight", "train or coach", "car"]);
  assert.deepEqual(r.cards.map((c) => c.type), ["flight", "car"], "an id the app did not give is dropped");
  assert.equal(r.cards[0].pricePln, 210); assert.equal(r.cards[0].ret.day, "2027-01-17"); assert.equal(r.cards[0].code, "PRG");
  assert.equal(r.cards[1].pricePln, 372); assert.equal(r.cards[1].planDay, "2027-01-15"); assert.equal(r.cards[1].planBack, "2027-01-17");
  assert.doesNotMatch(JSON.stringify(calls), /Tajna/, "the traveller's address is not sent to the model");
});

test("a day beyond the timetables uses the same weekday of the coming week and says which", async () => {
  const { page, calls, transitAsked } = setup({ flights: await store([]), parts: { to: "Praga, Czechy", day: "2027-03-05" } });
  await page.ask("u", { page: "plan", question: "Pociągiem do Pragi?", home: HOME });
  assert.equal(transitAsked[0].time, "2027-01-01T06:00"); // a Friday, as 5 March 2027
  assert.match(calls[1].user.data.trainOrCoach, /2027-01-01/);
  assert.equal(calls[1].user.data.flights, "no stored flights for these days");
});

test("Kierunki answers from stored fares when no place is named", async () => {
  const flights = await store([fare("KRK", "BGY", "2027-01-05", 100), fare("BGY", "KRK", "2027-01-08", 80)]);
  const { page, calls } = setup({ flights, parts: {}, picks: ["o1"] });
  const r = await page.ask("u", { page: "destinations", question: "Gdzie teraz jest słonecznie?", home: HOME });
  assert.match(calls[1].system, /WMO weather code/);
  assert.equal(r.cards[0].type, "flight"); assert.equal(r.cards[0].pricePln, 180); assert.equal(r.cards[0].ret.day, "2027-01-08");
});

test("Alerty: the traveller's alerts and the price history by days before departure", async () => {
  const asked = [], extra = { alerts: { list: async (u) => [{ id: "1", from: "KRK", to: "STN", day: "2027-02-01", back: "", label: "Kraków → Londyn", maxPrice: 100, currentPrice: 150, firstPrice: 170, userId: "secret", email: "x@example.com", history: [{ price: 170, at: "2026-12-01T10:00:00Z" }] }].filter(() => u === "u") },
    leadTimes: async (a, b) => { asked.push(a + b); return [{ daysBeforeDeparture: "28-55", averagePln: 140, lowestPln: 90, prices: 40 }]; } };
  const { page, calls } = setup({ flights: await store([fare("KRK", "STN", "2027-02-01", 150)]), parts: {}, extra });
  await page.ask("u", { page: "alerts", question: "Kiedy najlepiej kupić?", home: HOME });
  const d = calls[1].user.data;
  assert.deepEqual(asked, ["KRKSTN"]);
  assert.equal(d.myAlerts[0].priceNow, 150); assert.equal(d.routes[0].leadTimes[0].averagePln, 140); assert.deepEqual(d.routes[0].cheapestDays, [{ day: "2027-02-01", pln: 150 }]);
  assert.doesNotMatch(JSON.stringify(d), /secret|example\.com/);
});

test("Komunikacja: which line, where to get on and off; a missing place is said, nothing is guessed", async () => {
  const city = { name: "Rzeszów", centre: { lat: 50.0413, lon: 21.999 } };
  const { page, calls, transitAsked } = setup({ parts: { from: "Dworzec Główny", to: "Rynek" }, picks: ["o1"] });
  const r = await page.ask("u", { page: "transit", question: "Z dworca na rynek?", city });
  assert.equal(transitAsked[0].time, "", "now");
  const ride = calls[1].user.data.options[0].steps[1];
  assert.equal(ride.line, "0A"); assert.equal(ride.getOnAt, "Dworzec"); assert.equal(ride.getOffAt, "Rynek"); assert.equal(ride.stops, 4);
  assert.deepEqual(r.cards[0].b, PLACES.Rynek); assert.equal(r.cards[0].shape, undefined);
  const lost = setup({ parts: { from: "", to: "Nieistniejące" } });
  await lost.page.ask("u", { page: "transit", question: "Jak dojechać?", city });
  assert.equal(lost.calls[1].user.data.from, "not said"); assert.deepEqual(lost.calls[1].user.data.to, { name: "Nieistniejące", found: false });
  assert.equal(lost.transitAsked.length, 0);
});

test("slow or broken sources leave the answer working; wrong input and too many questions are refused", async () => {
  const { page, calls } = setup({ flights: await store([]), parts: { to: "Praga, Czechy" }, extra: { waitMs: 20, transit: () => new Promise(() => {}), drive: async () => { throw new Error("down"); } } });
  const r = await page.ask("u", { page: "plan", question: "Jak do Pragi?", home: HOME });
  assert.equal(r.answer, "Odpowiedź."); assert.deepEqual(calls[1].user.data.options, []);
  await assert.rejects(page.ask("u", { page: "admin", question: "abc" }), { status: 400 });
  await assert.rejects(page.ask("u", { page: "plan", question: "abc" }), { status: 400 });
  for (let i = 1; i < 20; i++) await page.ask("u", { page: "plan", question: "Jak do Pragi?", home: HOME });
  await assert.rejects(page.ask("u", { page: "plan", question: "Jak do Pragi?", home: HOME }), { status: 429 });
});

test("the window fits its page; cards have the right buttons and escape text", () => {
  const ctx = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "assets", "app.ask.js"), "utf8"), ctx);
  const A = ctx.PVA;
  assert.match(A.windowHtml({ page: "destinations" }), /Gdzie teraz jest słonecznie\?/);
  assert.match(A.windowHtml({ page: "transit", city: "Rzeszów" }), /<small>Rzeszów<\/small>/);
  assert.match(A.windowHtml({ page: "trips", trips: [{ tid: "a", title: "<b>x</b>", when: "" }], sel: "a" }), /aria-pressed="true" data-pa-trip="a">&lt;b&gt;x/);
  const ride = { type: "ride", from: "a", to: "b", day: "2026-12-28", dep: "11:05", arr: "11:20", minutes: 15, transfers: 0, km: 3, steps: RIDE.trips[0].steps };
  assert.match(A.cardHtml(ride), /wsiądź: Dworzec[\s\S]*wysiądź: Rynek \(4\. przystanek\)[\s\S]*opóźnienie 2 min[\s\S]*data-pa-act="0:0:show"/);
  assert.doesNotMatch(A.cardHtml(ride), /data-pa-act="0:0:(trip|plan)"/);
  assert.match(A.cardHtml(ride, { trip: "Rzeszów" }), /data-pa-act="0:0:trip"/);
  assert.match(A.cardHtml({ ...ride, km: 160 }), /data-pa-act="0:0:plan"/);
  const f = { type: "flight", city: "Praga", country: "Czechy", pricePln: 210, outbound: { day: "2027-01-15", fromLabel: "<i>K</i>", toLabel: "P", departure: "2027-01-15T10:00", arrival: "" }, ret: null };
  assert.match(A.cardHtml(f), /&lt;i&gt;K&lt;\/i&gt;[\s\S]*210 zł w jedną stronę[\s\S]*:plan"[\s\S]*:alert"/);
});

test("one icon on every page, none doubled on a trip; the old card is gone", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8"), app = read("assets/app.js"), html = read("index.html");
  assert.match(html, /<div id="pageAsk"><\/div>/); assert.doesNotMatch(html + app, /planAsk/);
  assert.ok(html.indexOf("/assets/app.ask.js") < html.indexOf('src="/assets/app.js"')); assert.match(read("assets/app.sw.js"), /'\/assets\/app\.ask\.js'/);
  assert.match(app, /if\(!FAV\.user \|\| S\.sub==='trip'\) return '';/);
  for (const f of ["pod-ai-chat", "pod-ai-plan"]) assert.ok(fs.existsSync(path.join(__dirname, "..", "assets/onward/icons", `${f}.webp`)));
});
