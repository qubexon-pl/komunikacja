"use strict";

// The trips as the TV page (/tv, assets/app.tv.js) shows them: countries, places, dates, people, budget, photos.
// Worked out here and not on the TV, because TVs from a few years ago cannot run the app's own scripts.
// The countries come from the same file as "Mapa podróży" (assets/app.worldmap.js) and the budget from the same one as
// the trip's Budżet tab (assets/app.tripdash.js), so the TV and the phone show the same numbers. The painted pictures of
// the cities are also the website's own (assets/app.cityart.js, and the scenes of assets/app.dashboard.js for other places).
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { BY_CODE } = require("./airports");

const asset = (name) => fs.readFileSync(path.join(__dirname, "..", "assets", name), "utf8");
let shared = null;
function modules() {
  if (shared) return shared;
  const ctx = { Intl, URL };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ["app.worldmap.js", "app.tripdash.js", "app.cityart.js", "app.dashboard.js"]) vm.runInContext(asset(file), ctx, { filename: file });
  ctx.PVWorld.use(JSON.parse(asset("app.world.json")));
  shared = { world: ctx.PVWorld, budget: ctx.PVW, city: ctx.PVCA, scenes: ctx.PVD };
  return shared;
}

const CAR_SEATS = 5, TAXI_SEATS = 4; // as in assets/app.js
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const fold = (s) => String(s || "").toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const short = (s) => { const p = String(s || "").split(",").map((x) => x.trim()).filter(Boolean); return p.length > 1 && /\d/.test(p[0]) ? p[1] : p[0] || ""; };
const town = (s) => short(s).replace(/\s*\([^)]*\)/g, "").trim();
const dayOfTs = (ts) => new Date(ts * 1000).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/* ---------- dates ---------- */
function datesOf(f) {
  const T = f.trip || {};
  let day = "", back = "";
  const old = /^f:[A-Z]+\|[^|]*\|[A-Z]{3}\|[A-Z]{3}\|(\d{4}-\d{2}-\d{2})/.exec(f.id || "");
  if (f.flight?.day) { day = f.flight.day; back = f.flight.back || ""; }
  else if (T.multi && T.legs?.length) { const last = T.legs[T.legs.length - 1]; day = T.legs[0].day; back = last.arrDay || last.day; }
  else if (T.ground?.out) { day = T.ground.out.day; back = T.ground.back?.day || T.ground.roundBack || (T.ground.legs || [T.ground.out]).at(-1)?.day || ""; }
  else if (old) day = old[1];
  day = day || T.out?.day || ""; back = back || T.ret?.day || "";
  return { day: DAY.test(day) ? day : "", back: DAY.test(back) && back > day ? back : "" };
}

/* ---------- budget: as tripCostsWithHotel, groundCosts and retCostOf in assets/app.js ---------- */
const laterStays = (T) => (T.stopHotels || []).filter((h) => /^dest\d+$/.test(h.key || "") && h.checkin).sort((a, b) => (a.checkin < b.checkin ? -1 : 1));
function hotelDates(T) {
  const c = T.centre?.lat != null ? T.centre : T.dest?.lat != null ? T.dest : T.airport;
  const legs = T.ground ? T.ground.legs || [T.ground.out] : T.multi ? T.legs : [], last = legs?.[legs.length - 1];
  const reached = last ? (last.arrive != null ? dayOfTs(last.arrive) : last.arrDay || (last.g?.arrive != null && dayOfTs(last.g.arrive)) || last.day) : "";
  const checkin = T.out?.arrDay || T.out?.day || reached, back = T.ret?.day || T.ground?.back?.day || "";
  const checkout = back || (checkin ? addDays(checkin, 1) : "");
  return c?.lat != null && checkin ? { checkin, checkout: checkout > checkin ? checkout : addDays(checkin, 1) } : null;
}
function backRide(T) {
  if (!(T.out?.to && T.ret?.from && T.ret.from !== T.out.to)) return null;
  let h = T.hotel || null;
  for (const x of laterStays(T)) if (x.checkin <= T.ret.day) h = x;
  const from = h ? h.name || "" : T.xfer?.toPlace?.lat != null ? T.xfer.toPlace.label || "" : T.centre?.label || T.dest?.label || "";
  const R = T.retXfer && T.retXfer.airport === T.ret.from && T.retXfer.place === from ? T.retXfer : null;
  return { code: T.ret.from, name: R ? R.name || R.kind || "-" : "", icon: "bus", free: !!R && (!!R.skip || R.kind === "walk"), pln: R?.pln ?? null, vehicle: R?.kind === "taxi", key: [T.ret.from, R?.name || "", from].join("|") };
}
const sum = (rows, people) => { const total = Math.round(rows.reduce((s, r) => s + (r.value || 0), 0)); return { rows, total, people, missing: rows.some((r) => r.value == null) }; };
function groundCosts(T, open) {
  const n = Math.max(1, T.people || 1), rows = [];
  const stay = (h, label) => { if (h && (h.price != null || open)) rows.push({ group: "Nocleg", icon: "hotel", label, value: h.price ?? null }); };
  if (T.multi) {
    (T.legs || []).forEach((L, k) => rows.push({ group: "Etapy", icon: L.icon, label: `Etap ${k + 1}: ${L.from} → ${L.to} · ${L.title}`, value: L.cost }));
    (T.stopHotels || []).forEach((h) => stay(h, `${h.place ? `${h.place}: ` : ""}${h.name}`));
  } else {
    const legs = T.ground.legs || [T.ground.out];
    for (const [g, label] of [...legs.map((g, k) => [g, legs.length > 1 ? `Etap ${k + 1}` : "Tam"]), [T.ground.back, "Powrót"]]) {
      if (g) rows.push({ group: "Przejazdy", icon: g.icon, label: `${label}: ${g.title}`, value: g.cost == null ? null : g.cost * (g.kind === "car" ? Math.ceil(n / CAR_SEATS) : n) });
    }
  }
  stay(T.hotel, T.hotel?.name);
  return sum(rows, n);
}
function flightCosts(T, open, budget) {
  const c = T.costs;
  if (!c?.rows) return null;
  const isAir = (r) => /^Lotnisko ↔/.test(r.group || "");
  const later = laterStays(T), dates = hotelDates(T);
  let stays = [...(T.hotel ? [{ h: T.hotel, from: T.hotel.checkin || dates?.checkin || "" }] : []), ...later.map((h) => ({ h, from: h.checkin }))];
  if (!open && !stays.some((x) => x.h.price != null)) stays = [];
  const rides = T.out ? budget.rideRows(T, { people: c.people || T.people || 1, seats: TAXI_SEATS, old: c.rows.find(isAir) || null, open, back: backRide(T) }) : null;
  if (!rides && !stays.length) return c;
  const rows = [...(rides ? [...c.rows.filter((r) => !isAir(r)), ...rides] : c.rows),
    ...stays.map(({ h }) => ({ group: "Nocleg", icon: "hotel", label: h.name, value: h.currency && h.currency !== "PLN" ? null : h.price ?? null }))];
  return { ...c, ...sum(rows, c.people) };
}
/** {total, missing, perPerson} in złoty, or null when the trip has no costs. */
function budgetOf(f, { back, day }, today) {
  const T = f.trip, { budget } = modules();
  if (!T) return null;
  const open = !f.archived && (back || day) >= today; // as tripCanPrice: a finished trip does not list unknown prices
  const base = T.ground || T.multi ? groundCosts(T, open) : flightCosts(T, open, budget);
  const c = budget.budgetApply(budget.withAccess(base, T), T);
  if (!c?.rows?.length || !(c.total > 0)) return null;
  const n = Math.max(1, c.people || T.people || 1);
  return { total: c.total, missing: !!c.missing, perPerson: n > 1 ? Math.round(c.total / n) : null };
}

/* ---------- places ---------- */
// As tripCities and mtMapTrips in assets/app.js: the cities of the trip and its day trips, without the home it ends in.
function citiesOf(f) {
  const T = f.trip || {}, out = [];
  const add = (label, p, code = "") => { if (label || p) out.push({ label: label || "", lat: num(p?.lat), lon: num(p?.lon), country: BY_CODE.get(code)?.country || "" }); };
  const at = (...list) => list.find((p) => p?.lat != null) || null;
  if (T.airport && !T.ground && !T.multi) add(T.centre?.label || T.airport.city || f.to, at(T.centre, T.dest, T.airport), T.airport.code);
  else {
    for (const s of T.stops || []) if (s.lat != null) add(s.label, s);
    if (T.dest?.label || f.to) add(T.dest?.label || f.to, at(T.dest));
    if (T.multi && out.length > 1 && fold(out[out.length - 1].label) === fold(f.from)) out.pop();
  }
  for (const g of Array.isArray(T.explore) ? T.explore : []) if (g?.city && g.trip && g.lat != null) add(g.city, g);
  const air = BY_CODE.get(f.flight?.to);
  if (!out.length && air) add(f.to || air.city, air, f.flight.to);
  return out;
}
// The picture of the trip's destination, or of its first stop that has one; other places get a painted scene.
function artOf(f, places) {
  const { city } = modules(), T = f.trip || {};
  const end = town(T.centre?.label || T.dest?.label || f.to), stops = places.map((p) => p.name).filter(Boolean);
  const names = stops.includes(end) ? [end, ...stops] : [...stops, end]; // a round trip "ends" at home, which is not in the places
  const name = names.find((n) => city.has(n)) || names[0] || "";
  return pictureOf(name);
}
const pictureOf = (name) => { const { scenes } = modules(); return scenes.sceneSvg(scenes.fallbackArt(name), name); };
// Sights of the sightseeing plans: seen ones first, each name once.
function sightsOf(f, plans) {
  const list = [...plans.flatMap((p) => p.places || []), ...(Array.isArray(f.trip?.explore) ? f.trip.explore : []).flatMap((g) => g?.items || [])].filter((x) => x && !x.skipped);
  const seen = new Map();
  for (const x of list) { const name = String(x?.name || "").trim(); if (!name) continue;
    const had = seen.get(fold(name)), img = /^https:\/\/upload\.wikimedia\.org\//.test(x.img || "") ? x.img : "";
    seen.set(fold(name), { name: had?.name || name, visited: !!x.visited || !!had?.visited, img: had?.img || img, desc: had?.desc || String(x.desc || ""), day: had?.day || (DAY.test(x.day || "") ? x.day : "") }); }
  return [...seen.values()].sort((a, b) => b.visited - a.visited).slice(0, 40);
}

// Journeys and stays in the order of the days. Booking numbers and addresses stay off the TV.
function stepsOf(f) {
  const T = f.trip || {}, out = [], say = (...list) => list.filter(Boolean).join(" · ");
  const add = (icon, title, text, day) => { if (title) out.push({ icon, title: String(title), text: text || "", day: DAY.test(day || "") ? day : "" }); };
  const hours = (x) => (x.dep && x.arr ? `${x.dep} – ${x.arr}` : x.dep || "");
  const fly = (x) => add("plane", `${x.from} → ${x.to}`, say(hours(x), x.airlineName || x.airline), x.day);
  const ride = (g, title) => { if (g) add(["plane", "train", "bus", "car", "ferry"].find((k) => String(g.icon || g.kind || "").includes(k)) || "route", title, g.title, g.day); };
  if (T.multi) for (const L of T.legs || []) ride(L, `${town(L.from)} → ${town(L.to)}`);
  else if (T.ground) {
    for (const g of T.ground.legs || [T.ground.out]) ride(g, `${town(g?.from || f.from)} → ${town(g?.to || f.to)}`);
    ride(T.ground.back, `${town(T.ground.back?.from || f.to)} → ${town(T.ground.back?.to || f.from)}`);
  } else {
    if (T.out?.from) fly(T.out); else if (f.flight?.from) fly({ ...f.flight, dep: "" });
    if (T.ret?.from) fly(T.ret); else if (f.flight?.back) fly({ from: f.flight.to, to: f.flight.from, day: f.flight.back });
  }
  const first = datesOf(f).day;
  for (const h of [T.hotel, ...(T.stopHotels || [])]) if (h?.name) add("bed", h.name, h.place ? town(h.place) : "", h.checkin || (h === T.hotel ? first : ""));
  return out.map((x, i) => [x, i]).sort(([a, i], [b, j]) => (a.day || "9").localeCompare(b.day || "9") || i - j).map(([x]) => x).slice(0, 30);
}

/** favorites: the account's saved items; plans: its sightseeing plans ({trip, places}); photos: its photos in the cloud. */
function tvTrips({ favorites, plans = [], photos = [], today, lang = "pl" }) {
  const { world } = modules();
  // One trip saved in an unexpected shape must not take the others off the screen.
  const safeBudget = (f, dates) => { try { return budgetOf(f, dates, today); } catch (error) { console.warn(`TV budget of ${f.tid || "a trip"}:`, error.message); return null; } };
  const ready = photos.filter((p) => p.status === "ready");
  // Each picture is sent once; trips and places carry its number.
  const input = [], arts = [], artNo = (pic) => { const at = arts.indexOf(pic); return at < 0 ? arts.push(pic) - 1 : at; };
  const safeSteps = (f) => { try { return stepsOf(f); } catch (error) { console.warn(`TV steps of ${f.tid || "a trip"}:`, error.message); return []; } };
  const trips = (favorites || []).filter((f) => f?.type === "trip" && f.status === "booked").map((f, i) => {
    const dates = datesOf(f), cities = citiesOf(f), end = dates.back || dates.day;
    const places = cities.map((c) => ({ name: town(c.label), lat: c.lat, lon: c.lon, code: world.countryOf(c), art: artNo(pictureOf(town(c.label))) }));
    input.push({ started: !!dates.day && dates.day <= today, places: cities });
    const mine = f.tid ? ready.filter((p) => p.tripId === f.tid).sort((a, b) => String(a.takenAt || a.createdAt).localeCompare(String(b.takenAt || b.createdAt))) : [];
    return {
      id: f.tid || `n${i}`, title: f.title || `${town(f.from)} → ${town(f.to)}`, day: dates.day, back: dates.back,
      nights: dates.back ? daysBetween(dates.day, dates.back) : 0,
      state: !dates.day ? "undated" : end < today ? "past" : dates.day <= today ? "now" : "planned",
      art: artNo(artOf(f, places)), steps: safeSteps(f), people: Math.max(1, Number(f.trip?.people) || 1), places, countries: [...new Set(places.map((p) => p.code).filter(Boolean))],
      budget: safeBudget(f, dates), sights: sightsOf(f, plans.filter((p) => f.tid && p.trip === f.tid)),
      photos: mine.map((p) => ({ id: p.id, type: p.contentType, at: String(p.takenAt || "").slice(0, 10), place: p.placeName || "", caption: p.caption || "" })),
    };
  }).sort((a, b) => (b.day || "").localeCompare(a.day || ""));
  const s = world.summary(input, lang);
  return { trips, arts, countries: [...s.countries].map((c) => ({ code: c.code, name: c.name, trips: c.trips, visited: c.visited })), share: s.share };
}

module.exports = { tvTrips, budgetOf, datesOf, citiesOf };
