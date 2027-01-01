"use strict";
// Voyage on a TV: the trips it gets (src/tv.js), signing in with a code approved on the phone, and the page itself.
const assert = require("node:assert/strict");
const test = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");
const { createServer } = require("../src/server");
const { createAccounts } = require("../src/accounts");
const { budgetOf, datesOf, tvTrips } = require("../src/tv");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const TODAY = "2027-01-01";
const flight = (over = {}) => ({ type: "trip", status: "booked", tid: "londyn1", from: "Dworcowa 1, Kraków", to: "Londyn (STN)", title: "", flight: { from: "KRK", to: "STN", day: "2026-11-13", back: "2026-11-15" },
  trip: { people: 3, out: { airline: "RYANAIR", from: "KRK", to: "STN", day: "2026-11-13", dep: "16:05", arr: "17:30" }, ret: { airline: "RYANAIR", from: "STN", to: "KRK", day: "2026-11-15", dep: "21:25" },
    airport: { code: "STN", city: "Londyn", lat: 51.88, lon: 0.24 }, centre: { label: "Londyn, Wielka Brytania", lat: 51.51, lon: -0.13 }, xfer: { name: "Stansted Express", kind: "rail", pln: 90 },
    hotel: { name: "Hilton", checkin: "2026-11-13", checkout: "2026-11-15", price: 1200 }, rides: { airport: "STN", key: "", local: { name: "Oyster", pln: 40 } },
    costs: { people: 3, total: 1680, missing: false, rows: [{ group: "Loty", icon: "plane-departure", label: "Wylot", value: 900 }, { group: "Loty", icon: "plane-arrival", label: "Powrót", value: 780 }] },
    bud: { extra: [{ id: "a", n: "Wiza", a: 16, c: "GBP", pln: 5, per: 1 }] } }, ...over });
const ground = { type: "trip", status: "booked", tid: "zakop1", from: "Rzeszów", to: "Zakopane", title: "Narty", trip: { people: 2, dest: { label: "Zakopane", lat: 49.3, lon: 19.95 },
  ground: { out: { kind: "car", icon: "car", title: "Samochód", cost: 120, day: "2027-02-01" }, back: { kind: "car", icon: "car", title: "Samochód", cost: 120, day: "2027-02-05" } }, hotel: { name: "Giewont", price: null } } };
const otherBack = () => { const f = flight({ tid: "londyn2" }); f.trip.ret.from = "LTN"; f.trip.retXfer = { airport: "LTN", place: "Hilton", name: "Taxi", kind: "taxi", pln: 200 }; return f; };
const multi = { type: "trip", status: "booked", tid: "wlochy", from: "Kraków", to: "Kraków", title: "Włochy", trip: { people: 2, multi: true, stops: [{ label: "Rzym, Włochy", lat: 41.9, lon: 12.5 }, { label: "Wenecja, Włochy", lat: 45.44, lon: 12.33 }], dest: { label: "Kraków", lat: 50.06, lon: 19.94 },
  legs: [{ day: "2026-06-01", from: "Kraków", to: "Rzym", title: "Lot", icon: "plane", kind: "flight", cost: 400 }, { day: "2026-06-04", from: "Rzym", to: "Wenecja", title: "Pociąg", icon: "train", cost: 300 }, { day: "2026-06-08", from: "Wenecja", to: "Kraków", title: "Lot", icon: "plane", kind: "flight", cost: null }], stopHotels: [{ place: "Rzym", name: "Roma", price: 900 }] } };

test("the budget on the TV is the one the app's own code works out", () => {
  // The functions of assets/app.js themselves, run here on the same trips.
  const js = read("assets/app.js"), take = (from, to) => { const a = js.indexOf(from), b = js.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return js.slice(a, b); };
  const src = [take("function groundCosts(", "// Pogoda po drodze odświeża"), take("function hotelQuery(", "// Dokąd prowadzi link"), take("const laterStays=", "// Dni, od których"), take("function tripCostsWithHotel(", "/* Agent Podavo szacuje"),
    take("function hotelOn(", "// Położenie zapisanego"), take("const retDiffers=", "const retRideSig"), take("function tripRetFrom(", "function tripRetCtx("), take("function tripRetRide(", "\n"), take("function retCostOf(", "// Najpóźniejsze"), take("function addDays(", "\n"), take("const XMODE=", "\n"), take("const ptOf=", "\n"), take("const CAR_SEATS", "\n")].join("\n");
  const ctx = { Intl, URL, L2: (pl) => pl, zl: String, TZ: "Europe/Warsaw", fmtDay: String };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read("assets/app.tripdash.js"), ctx); vm.runInContext(src, ctx);
  for (const f of [flight(), ground, otherBack(), multi]) for (const today of ["2026-01-01", "2028-01-01"]) {
    const d = datesOf(f), open = (d.back || d.day) >= today;
    ctx.T = f.trip;
    const c = vm.runInContext(`(()=>{ const b=PVW.withAccess(T.ground||T.multi?groundCosts(T,${open}):tripCostsWithHotel(T,${open}), T, L2); return PVW.budgetApply(b, T, L2); })()`, ctx);
    const mine = budgetOf(f, d, today);
    assert.deepEqual([mine.total, mine.missing], [c.total, !!c.missing], `${f.tid} on ${today}`);
  }
});

test("trips newest first, with countries, places without home, sights and only the photos in the cloud", () => {
  const photo = (id, tripId, status = "ready") => ({ id, tripId, status, contentType: "image/heic", takenAt: `2026-11-1${id}T10:00:00Z` });
  const r = tvTrips({ favorites: [flight(), ground, multi, { type: "trip", status: "fav", from: "a", to: "b" }, { type: "route" }], today: TODAY,
    plans: [{ trip: "londyn1", places: [{ name: "Tower" }, { name: "Big Ben", visited: true }, { name: "tower" }, { name: "Shard", skipped: true }] }, { trip: "other", places: [{ name: "X" }] }],
    photos: [photo(5, "londyn1"), photo(3, "londyn1"), photo(4, "londyn1", "pending"), photo(6, "gone")] });
  assert.deepEqual(r.trips.map((x) => [x.title, x.state, x.nights]), [["Narty", "planned", 4], ["Kraków → Londyn", "past", 2], ["Włochy", "past", 7]]);
  const [ski, london, italy] = r.trips;
  assert.deepEqual([ski.countries, london.countries, italy.countries], [["PL"], ["GB"], ["IT"]]);
  assert.deepEqual(italy.places.map((p) => p.name), ["Rzym", "Wenecja"]);
  assert.deepEqual(london.sights.map(({ name, visited }) => ({ name, visited })), [{ name: "Big Ben", visited: true }, { name: "Tower", visited: false }]);
  assert.deepEqual(london.photos.map((p) => p.id), [3, 5]);
  assert.equal(london.people, 3); assert.equal(london.budget.perPerson, Math.round(london.budget.total / 3));
  assert.deepEqual(r.countries.map((c) => [c.code, c.visited]).sort(), [["GB", true], ["IT", true], ["PL", false]]);
  assert.deepEqual(tvTrips({ favorites: [], today: TODAY }).trips, []);
  // The website's painted pictures: the destination's own, never the home a round trip ends in, and a scene for other places.
  const ctx = { Intl, URL }; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read("assets/app.cityart.js"), ctx);
  assert.equal(r.arts[r.trips[1].art], ctx.PVCA.url("Londyn")); assert.equal(r.arts[r.trips[2].art], ctx.PVCA.url("Rzym"));
  const other = flight(); other.to = "Xyzowo"; other.trip.centre = { ...other.trip.centre, label: "Xyzowo" };
  assert.match(tvTrips({ favorites: [other], today: TODAY }).arts[0], /^data:image\/svg\+xml/);
  assert.equal(r.arts.length, new Set(r.arts).size); assert.equal(r.arts[r.trips[2].places[1].art], ctx.PVCA.url("Wenecja"));
  // The itinerary, in the order of the days.
  assert.deepEqual(r.trips[1].steps.map((x) => [x.icon, x.title, x.text, x.day]), [["plane", "KRK → STN", "16:05 – 17:30 · RYANAIR", "2026-11-13"], ["bed", "Hilton", "", "2026-11-13"], ["plane", "STN → KRK", "21:25 · RYANAIR", "2026-11-15"]]);
  assert.deepEqual(r.trips[2].steps.map((x) => x.icon), ["plane", "train", "plane", "bed"]);
  // A sight's picture only from Wikimedia, as in the app.
  const pics = tvTrips({ favorites: [flight()], today: TODAY, plans: [{ trip: "londyn1", places: [{ name: "A", img: "https://upload.wikimedia.org/a.jpg", desc: "x" }, { name: "B", img: "https://evil.example/b.jpg" }] }] }).trips[0].sights;
  assert.deepEqual(pics.map((x) => [x.img, x.desc]), [["https://upload.wikimedia.org/a.jpg", "x"], ["", ""]]);
});

// Just enough of podavo-mdm for the sign-in rows.
function fakeAccounts() {
  const rows = new Map(), account = { AccountId: "acc-1", AccountGuid: "11111111-1111-1111-1111-111111111111", Email: "ola@example.com", Name: "Ola" };
  const request = () => { const v = {}; const r = { input: (n, a, b) => { v[n] = b === undefined ? a : b; return r; }, query: async (q) => {
    const key = Buffer.isBuffer(v.h) ? v.h.toString("hex") : "", row = rows.get(key), one = (x) => ({ recordset: x ? [x] : [] });
    if (/INSERT INTO mdm\.OAuthState/.test(q)) rows.set(key, { CodeVerifier: v.v, ReturnTo: v.r });
    else if (/UPDATE mdm\.OAuthState/.test(q)) { if (row?.ReturnTo !== v.wait) return one(); row.ReturnTo = v.ok; return one(row); }
    else if (/DELETE FROM mdm\.OAuthState OUTPUT/.test(q)) { if (row?.CodeVerifier !== v.v || row.ReturnTo === v.wait) return one(); rows.delete(key); return one(row); }
    else if (/SELECT ReturnTo FROM mdm\.OAuthState/.test(q)) return one(row?.CodeVerifier === v.v && row);
    else if (/FROM mdm\.Account a WHERE a\.AccountId/.test(q)) return one(v.id === account.AccountId && account);
    else if (/dbo\.AppUser/.test(q)) return one({ user_id: v.id, email: v.email, display_name: v.name, is_admin: false });
    return one();
  } }; return r; };
  return createAccounts({ mdm: { request }, local: { request } });
}

test("a TV gets a session only after a yes on the phone, only with its own secret, and once", async () => {
  const a = fakeAccounts(), c = await a.startTvSignIn();
  assert.match(c.code, /^[BCDFGHJKLMNPQRSTVWXZ]{8}$/);
  assert.deepEqual(await a.claimTvSignIn(c), { state: "wait" });
  await assert.rejects(a.approveTvSignIn({ accountId: "acc-1" }, "BBBBBBBB"), /wygasł/);
  await assert.rejects(a.approveTvSignIn({ accountId: "acc-1" }, ""), /wygasł/);
  await a.approveTvSignIn({ accountId: "acc-1" }, `${c.code.slice(0, 4)}-${c.code.slice(4).toLowerCase()}`);
  await assert.rejects(a.approveTvSignIn({ accountId: "acc-2" }, c.code), /wygasł/, "nobody else can take an approved TV over");
  assert.deepEqual(await a.claimTvSignIn({ code: c.code, device: crypto.randomBytes(32).toString("base64url") }), { state: "gone" }, "the code alone is not enough");
  const got = await a.claimTvSignIn(c);
  assert.equal(got.state, "ok"); assert.equal(got.user.email, "ola@example.com"); assert.ok(got.session.token);
  assert.deepEqual(await a.claimTvSignIn(c), { state: "gone" });
  assert.deepEqual(await a.claimTvSignIn({}), { state: "gone" });
});

test("over HTTP: start, approve (signed in only), claim, the trips, and the pages", async (t) => {
  const accounts = fakeAccounts(), ola = { id: "u1", accountId: "acc-1", email: "ola@example.com", displayName: "Ola" };
  const auth = { ...accounts, resolveSession: async (token) => (token === "phone" ? ola : null), getFavorites: async () => [flight()] };
  const server = createServer({ database: {}, auth }); server.listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, { origin = base, cookie = "" } = {}) => fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(body) });
  const cookieName = /const SESSION_COOKIE = "([^"]+)"/.exec(read("src/server.js"))[1], phone = { cookie: `${cookieName}=phone` };
  assert.equal((await post("/api/auth/tv/start", {}, { origin: "https://evil.example" })).status, 403);
  const c = await (await post("/api/auth/tv/start", {})).json();
  assert.equal(c.link, `${base}/tv/link`); assert.ok(c.qr.size > 20 && c.qr.d.startsWith("M0 0h1"));
  assert.equal((await post("/api/auth/tv/approve", { code: c.code })).status, 401);
  assert.equal((await post("/api/auth/tv/approve", { code: c.code }, { ...phone, origin: "https://evil.example" })).status, 403);
  assert.deepEqual(await (await post("/api/auth/tv/claim", c)).json(), { state: "wait" });
  assert.equal((await post("/api/auth/tv/approve", { code: c.code }, phone)).status, 200);
  const claimed = await post("/api/auth/tv/claim", c);
  assert.match(claimed.headers.get("set-cookie"), /HttpOnly/); assert.equal((await claimed.json()).user.email, "ola@example.com");
  assert.equal((await fetch(`${base}/api/tv/trips`)).status, 401);
  const trips = await (await fetch(`${base}/api/tv/trips?lang=en`, { headers: { Cookie: phone.cookie } })).json();
  assert.equal(trips.trips.length, 1); assert.equal(trips.countries[0].name, "United Kingdom");
  assert.match(await (await fetch(`${base}/tv`)).text(), /app\.tv\.js\?v=/);
  const out = await fetch(`${base}/tv/link?code=BCDFGHJK`, { redirect: "manual" });
  assert.equal(out.headers.get("location"), "/login?returnTo=%2Ftv%2Flink%3Fcode%3DBCDFGHJK");
  assert.match(await (await fetch(`${base}/tv/link`, { headers: { Cookie: phone.cookie } })).text(), /app\.tvlink\.js/);
});

test("the TV script stays readable for TVs from 2019 (Chromium 63)", () => {
  const js = read("assets/app.tv.js").replace(/\/\*[\s\S]*?\*\/|\/\/ .*$/gm, ""), css = read("assets/app.tv.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const bad of [/\?\.[a-z([]/i, /\?\?/, /\.flat(Map)?\(/, /\.at\(/, /replaceAll/, /\{\s*\.\.\./]) assert.doesNotMatch(js, bad);
  for (const bad of [/[;{]\s*aspect-ratio/, /\binset:/, /clamp\(/, /:is\(/, /:focus-visible/, /[;{]\s*gap:/]) assert.doesNotMatch(css, bad);
});
