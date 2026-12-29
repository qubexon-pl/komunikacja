"use strict";

// The sightseeing plan for one day: real walking/driving routes from /api/tour, the day planner (start, time, mode),
// per-day plans that leave out places planned for other days, the stay as the start (never the airport), and the
// trip page that keeps what is being typed when it is redrawn in the background.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createTourRouter, parsePoints } = require("../src/driving");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
function loadPVX() { const context = { URLSearchParams }; vm.runInNewContext(read("assets/app.explore.js"), context); return context.PVX; }
const t = (pl) => pl;
const HOTEL = { lat: 42.6268, lon: 18.2069, label: "Hotel Mlini" };
const CTX = { home: HOTEL, centre: { lat: 42.6403, lon: 18.1083, label: "centrum" } };
const ITEMS = [
  { id: "a", name: "Stare Miasto", lat: 42.6411, lon: 18.1100 },
  { id: "b", name: "Mury", lat: 42.6420, lon: 18.1080, from: "prev" },
];

test("a tour is one routed request through every stop, with distance and time per stretch", async () => {
  const urls = [];
  const tour = createTourRouter({ fetchSource: async (url) => { urls.push(String(url)); return { ok: true, json: async () => ({ routes: [{ geometry: { coordinates: [[18.2, 42.62], [18.15, 42.63], [18.11, 42.64]] }, legs: [{ distance: 12400, duration: 1080 }, { distance: 300, duration: 60 }] }] }) }; } });
  const pts = parsePoints("42.62,18.2|42.64,18.11|42.642,18.108");
  const out = await tour("car", pts);
  assert.deepEqual(out.legs, [{ km: 12.4, minutes: 18 }, { km: 0.3, minutes: 1 }]);
  assert.equal(out.points.length, 3);
  await tour("car", pts);
  assert.equal(urls.length, 1, "a repeated tour is cached");
  assert.match(urls[0], /project-osrm.*18\.2,42\.62;18\.11,42\.64;18\.108,42\.642/);
  assert.equal(parsePoints("42.6,18.2"), null, "one point is not a tour");
  assert.equal(parsePoints(Array(27).fill("1,1").join("|")), null, "at most 26 points");
});

test("the server answers /api/tour and refuses an unknown mode", () => {
  const src = read("src/server.js");
  assert.match(src, /segments\[1\] === "tour"/);
  assert.match(src, /async function serveTour/);
  assert.match(src, /keep\.wrap\("tour3"/);
});

test("with a real route the plan uses its distances and times, and the car is timed as a car", () => {
  const PVX = loadPVX();
  const est = PVX.totals(ITEMS, { ...CTX, mode: "walk" });
  assert.equal(est.routed, false);
  assert.ok(est.legs[0] > 7, "straight line from Mlini to the old town");
  const routed = PVX.totals(ITEMS, { ...CTX, mode: "car", route: { legs: [{ km: 12.4, minutes: 18 }, { km: 0.3, minutes: 1 }] } });
  assert.equal(routed.routed, true);
  assert.equal(routed.mode, "car");
  assert.deepEqual([...routed.mins], [18, 1]);
  assert.equal(Math.round(routed.km * 10), 127);
  const s = PVX.schedule(ITEMS, { ...CTX, mode: "car", route: { legs: [{ km: 12.4, minutes: 18 }, { km: 0.3, minutes: 1 }] } }, "09:00");
  assert.equal(s[0].arrive, "09:18");
  assert.ok(PVX.carMin(12) < PVX.walkMin(12) / 3, "an estimated drive is much shorter than the walk");
  const html = PVX.planHtml({ items: ITEMS, ctx: { ...CTX, mode: "car", route: { legs: [{ km: 12.4, minutes: 18 }] } }, t });
  assert.match(html, /fa-car-side/);
  assert.match(html, /po drogach/);
  assert.match(html, /≈ /, "a stretch without a route is marked as an estimate");
});

test("the day planner asks for the day, start time, time for sightseeing and walk or car", () => {
  const PVX = loadPVX();
  const days = [{ value: "2026-12-03", label: "czw., 3 grudnia" }, { value: "2026-12-04", label: "pt., 4 grudnia" }];
  const html = PVX.planHtml({ items: [], ctx: CTX, t, startTime: "10:00", day: { days, day: "2026-12-04", counts: { "2026-12-03": 5 }, budget: 300 } });
  assert.match(html, /data-xp-dayc="2026-12-04" aria-selected="true"/);
  assert.match(html, /Dzień 1[\s\S]*xa-daypart/, "a day with places but not ready shows a dot, not a count");
  assert.match(html, /data-xp-time value="10:00"/);
  assert.match(html, /<option value="300" selected>5 godz.<\/option>/);
  assert.match(html, /data-xp-mode="walk" class="on"/);
  assert.match(html, /data-xp-dayplan/);
});

test("a suggestion fits the time, leaves out places planned for other days, and starts at the stay", () => {
  const PVX = loadPVX();
  const sights = [
    { id: "w1", title: "Stradun", lat: 42.6413, lon: 18.1086, views: 9000, kind: "square" },
    { id: "w2", title: "Mury miejskie", lat: 42.6420, lon: 18.1075, views: 8000, kind: "castle" },
    { id: "w3", title: "Lovrijenac", lat: 42.6406, lon: 18.1037, views: 7000, kind: "castle" },
  ];
  const list = PVX.suggest(sights, { ctx: { ...CTX, mode: "car" }, budget: 240, have: ["w2"] });
  assert.ok(list.length >= 1);
  assert.ok(!list.some((a) => a.id === "w2"));
  const walkOnly = PVX.suggest(sights, { ctx: { ...CTX, mode: "walk" }, budget: 240, have: [] });
  const byCar = PVX.suggest(sights, { ctx: { ...CTX, mode: "car" }, budget: 240, have: [] });
  assert.ok(byCar.length >= walkOnly.length, "driving from Mlini leaves more time for sights");
});

test("the big map lists every point (this day and other days) and can go full screen", () => {
  const PVX = loadPVX();
  const html = PVX.planHtml({ items: ITEMS, ctx: CTX, t, others: [{ idx: 0, label: "Dzień 1 · czw.", items: [{ name: "Lokrum", lat: 42.62, lon: 18.12 }] }] });
  assert.match(html, /data-xp-mappick/);
  assert.match(html, /<option value="start">Start: Hotel Mlini<\/option>/);
  assert.match(html, /<option value="p1">2\. Mury<\/option>/);
  assert.match(html, /<optgroup label="Dzień 1 · czw\."><option value="o0:0">Lokrum<\/option>/);
  assert.match(html, /data-xp-mapfull/);
  assert.match(read("assets/app.explore.css"), /\.xa-mapwrap\.full\{position:fixed; inset:0/);
});

test("the stay is the start: a hotel without coordinates is found by its address, and the airport is never the stay", () => {
  const src = read("assets/app.js");
  assert.match(src, /function hotelPoint\(T(, day)?\)/);
  assert.match(src, /hotel=hotelPoint\(T\)/);
  assert.match(src, /home:hotel\|\|cityStay\([^)]*\)\|\|\(!T\.hotel&&/);
  assert.match(src, /PVX\.km\(T\.dest,T\.airport\)<3/);
  const body = src.slice(src.indexOf("function hotelQueries"), src.indexOf("function hotelPoint"));
  const hotelQueries = vm.runInNewContext(`(${body.slice(body.indexOf("function")).trim()})`);
  const q = hotelQueries({ name: "Hotel", address: "Setaliste Dr. Franje Tudjmana 17, 20207 Mlini, Chorwacja" }, "Dubrovnik");
  assert.equal(q[0], "Setaliste Dr. Franje Tudjmana 17, 20207 Mlini, Chorwacja");
  assert.ok(q.includes("Setaliste Dr. Franje Tudjmana 17, Mlini"));
  assert.ok(!q.some((x) => /^Dubrovnik$/.test(x)));
});

test("plans are kept per day and the map remembers where it was moved", () => {
  const src = read("assets/app.js");
  assert.match(src, /function xpActiveDay\(T, key\)/);
  assert.match(src, /function xpOtherDays\(T, key\)/);
  assert.match(src, /xpOtherDays\(f\.trip,key\)\.flatMap\(d=>d\.items\)/, "suggestions leave out other days");
  assert.match(src, /XPMAP\.sig===sig/);
  assert.match(src, /\/api\/tour\?/);
});

test("a redraw in the background does not move the page or wipe a form being filled", () => {
  const src = read("assets/app.js");
  const render = src.slice(src.indexOf("function renderTripPage(){"), src.indexOf("restoreFields(page, keep);") + 40);
  assert.match(render, /TRIPV\.drawn===html/, "identical redraws are skipped");
  assert.match(render, /keepFields\(page\)/);
  assert.match(render, /restoreFields\(page, keep\)/);
  assert.match(render, /page\.style\.minHeight=page\.offsetHeight/);
  const native = read("assets/app.native.js");
  assert.match(native, /\.tp-sheet-layer/, "pull-to-refresh never starts in a sheet");
  assert.match(native, /pv-sheet-open/);
  assert.match(native, /typing: never reload/);
});

test("app.js has no new function declared twice (a later one silently replaces the earlier)", () => {
  const names = [...read("assets/app.js").matchAll(/^(?:async )?function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
  const twice = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  assert.deepEqual(twice, ["savedNote"], "only the old, known duplicate");
});

test("the trip page draws: the identical-redraw check uses state shared by renderTripPage and paintTripPage", () => {
  const src = read("assets/app.js");
  const paint = src.slice(src.indexOf("function paintTripPage("), src.indexOf("restoreFields(page, keep);"));
  assert.doesNotMatch(paint, /[^.]\bdrawn===/, "paintTripPage must not use a variable of renderTripPage");
  assert.match(src, /TRIPV\.drawn=TRIPV\.lastHtml\|\|''/);
});

test("a boat stretch (island) is flagged by the router and the plan says how to get there, with Google Maps links", async () => {
  const tour = createTourRouter({ fetchSource: async () => ({ ok: true, json: async () => ({ routes: [{ geometry: { coordinates: [[18.11, 42.64], [18.12, 42.62]] }, legs: [{ distance: 1800, duration: 1500, steps: [{ mode: "walking", distance: 300 }, { mode: "ferry", distance: 1500, name: "Dubrovnik – Lokrum" }] }] }] }) }) });
  const out = await tour("walk", parsePoints("42.64,18.11|42.62,18.12"));
  assert.deepEqual(out.legs[0].ferry, { km: 1.5, from: "Dubrovnik – Lokrum" });
  const PVX = loadPVX();
  const items = [{ id: "l", name: "Lokrum", lat: 42.62, lon: 18.12 }];
  const html = PVX.planHtml({ items, ctx: { ...CTX, route: { legs: [out.legs[0]] } }, t });
  assert.match(html, /xa-ferry/);
  assert.match(html, /łodzią lub promem/);
  assert.match(html, /travelmode=transit/);
  assert.match(html, /class="xa-gdir"/);
  assert.match(html, /data-xp-mapfull/);
});

test("the day can start at the hotel (address set right there), the centre or another place", () => {
  const PVX = loadPVX();
  const need = PVX.startHtml({ kind: "home", hotel: "Hotel Mlini", hotelKnown: false }, t);
  assert.match(need, /data-xp-daystart-form="home"/);
  assert.match(need, /Gdzie jest Hotel Mlini\?/);
  const known = PVX.startHtml({ kind: "home", hotel: "Hotel Mlini", hotelKnown: true }, t);
  assert.match(known, /data-xp-hotel-fix/);
  assert.doesNotMatch(known, /<form/);
  const first = { lat: 42.64, lon: 18.11, label: "Pile", kind: "custom" };
  const o = PVX.originOf([{ id: "a", name: "X", lat: 42.641, lon: 18.11 }], 0, { ...CTX, first });
  assert.equal(o.label, "Pile");
  const src = read("assets/app.js");
  assert.match(src, /async function xpDayStart\(f, kind, form, which='start'\)/);
  assert.match(src, /xa-map-full/);
});

test("the trip map draws ground stretches along roads and shows a hotel found by its address", () => {
  const src = read("assets/app.js");
  const map = src.slice(src.indexOf("function mountTripMap("), src.indexOf("function tripMapBox("));
  assert.match(map, /\/api\/path\?mode=\$\{opt\.road\}/);
  assert.match(map, /road:'car'/);
  assert.match(map, /hotelPoint\(T\)/);
  const body = src.slice(src.indexOf("function hotelQueries"), src.indexOf("function hotelPoint"));
  const hotelQueries = vm.runInNewContext(`(${body.slice(body.indexOf("function")).trim()})`);
  const q = hotelQueries({ address: "Setaliste Dr. Franje Tudjmana 17, 20207 Mlini, Chorwacja" }, "Dubrovnik");
  assert.ok(q.includes("Setaliste Dr. Franje Tuđmana 17, Mlini"), "the local spelling is tried");
  assert.equal(q[q.length - 1], "Mlini", "the town is the last resort");
});

test("Google Maps inside the app: a Podavo / Google switch with Google's embedded route (Maps Embed API)", () => {
  const PVX = loadPVX();
  const google = { view: "google", toggle: '<div class="gm-toggle"></div>', frame: '<iframe class="gm-frame" src="https://www.google.com/maps/embed/v1/directions?x"></iframe>', boat: true };
  const html = PVX.planHtml({ items: ITEMS, ctx: CTX, t, google });
  assert.match(html, /maps\/embed\/v1\/directions/);
  assert.doesNotMatch(html, /id="xpPlanMap"/, "Google view replaces our map");
  assert.match(html, /Rejs na wyspę/);
  const ours = PVX.planHtml({ items: ITEMS, ctx: CTX, t, google: { ...google, view: "podavo", frame: "" } });
  assert.match(ours, /xa-gmbar/);
  assert.match(ours, /id="xpPlanMap"/);
  const src = read("assets/app.js");
  assert.match(src, /function gmEmbedDir\(from, to, mode, via=\[\]\)/);
  assert.match(src, /mode!=='transit'/, "no waypoints in transit mode");
  assert.match(src, /function tripGoogleHtml\(T\)/);
  assert.match(src, /TRIPV\.gview==='google'\?tripGoogleHtml\(T\)/);
});

test("the airport transfer on the trip map follows roads (to the hotel when known), never a straight line", () => {
  const src = read("assets/app.js");
  const map = src.slice(src.indexOf("function mountTripMap("), src.indexOf("function tripMapBox("));
  assert.match(map, /line\(board\|\|arr,hotel,\{mode:[^}]*road:'car'\}\)/);
  assert.match(map, /line\(arr,board,\{[^}]*road:'walk'/);
});

test("a saved hotel location is used wherever it is stored, and cities on the way use their own stay", () => {
  const src = read("assets/app.js");
  const block = src.slice(src.indexOf("function stayAt(h)"), src.indexOf("function baseCities(T, f)"));
  const km = (a, b) => { const R = 6371, r = (x) => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon); return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2)); };
  const ctx = { L2: (pl) => pl, window: { PVX: { km } } };
  ctx.PVX = ctx.window.PVX;
  ctx.hotelPoint = (T) => ctx.stayAt(T.hotel);
  vm.runInNewContext(block + ";this.stayAt=stayAt;this.cityStay=cityStay;", ctx);
  assert.equal(ctx.stayAt({ name: "Solea", lat: "42.69", lon: "27.71" }).lat, 42.69, "numbers saved as text");
  assert.equal(ctx.stayAt({ name: "Solea", location: { coordinates: { latitude: 42.69, longitude: 27.71 } } }).lon, 27.71);
  assert.equal(ctx.stayAt({ name: "Solea", lat: null, lon: null }), null);
  assert.equal(ctx.stayAt({ name: "x", lat: 0, lon: 0 }), null);
  const burgas = { lat: 42.5048, lon: 27.4626 };
  const T = { hotel: { name: "Sofia hotel", lat: 42.69, lon: 23.32 }, stopHotels: [{ place: "Burgas", name: "Solea", lat: 42.69, lon: 27.71 }] };
  assert.equal(ctx.cityStay(T, burgas, "Burgas").label, "Solea", "the stay of that city, not the trip's last hotel");
  assert.equal(ctx.cityStay({ stopHotels: [{ name: "Solea", lat: 42.69, lon: 27.71 }] }, burgas, "").label, "Solea", "nearby (≈30 km) counts");
  assert.equal(ctx.cityStay({ stopHotels: [{ name: "Far", lat: 43.2, lon: 27.9 }] }, burgas, ""), null, "a hotel 80 km away is not this city's stay");
  assert.match(src, /home:cityStay\(\{stopHotels:T\.stopHotels\}, pt\(x\), x\.label\)/);
  assert.match(read("assets/app.explore.js"), /value="\$\{esc\(kind==='home'&&!hotelKnown\?address:''\)\}"/, "the saved address is prefilled when the map could not find it");
});
