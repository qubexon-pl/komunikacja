"use strict";

// Hybrid day planner (docs/TRIP_DASHBOARD.md, stage 5). The model does what it is good at - understanding the
// traveller's places and wishes, grouping places that make sense together, suggesting visit times, a few more places
// from the list it is given, and explaining the choices. It never computes routes, travel times, prices, opening hours
// or departures: the browser orders each day with the deterministic optimiser, adds real route times and checks the
// day against its time window and bookings, and shows everything as a proposal before anything changes.
// Guarantees enforced here, whatever the model answers: only known place ids; every collected place ends up on one
// day or explicitly unassigned (never dropped); places with a booking stay on their booked day; visited places of
// today are not moved; suggestions come only from the given candidate list.

const PER_USER_PER_HOUR = 10;
const MAX_PLACES = 120;
const MAX_CANDIDATES = 60;
const MAX_DAYS = 14;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9:_-]{1,40}$/;

const bad = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });
const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v, min, max) => (Number.isFinite(+v) && +v >= min && +v <= max ? +v : null);

const SYSTEM = `You plan sightseeing days for a traveller using the Podavo Voyage app.
You receive the traveller's collected places (with ids, kind, priority, visit minutes, approximate coordinates and
any fixed booking), the days to plan with their available minutes, start time and travel mode, and optionally a list
of candidate places the traveller has not saved.
Your job:
- Group places into days so that places close to each other are on the same day and each day fits its available
  minutes (visits plus a realistic allowance for getting around; you do not need exact travel times).
- Must-see places ("must") first, then "pref", then "opt". A place you cannot fit goes to "unassigned" - never drop one.
- A place with a booking must be on the booking's day.
- You may change a visit time when the given one is clearly unrealistic (minutes, 15–300) and say why.
- If a day has spare time, you may add up to 3 places per day ONLY from the candidates list (by their id).
- Give each day a short title and a one- or two-sentence explanation in the traveller's language.
Do not invent opening hours, prices, timetables or travel times. Do not include places that are not in the input.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["days", "unassigned", "durations", "summary"],
  properties: {
    days: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["day", "title", "why", "placeIds", "addIds"],
        properties: {
          day: { type: "string" }, title: { type: "string" }, why: { type: "string" },
          placeIds: { type: "array", items: { type: "string" } },
          addIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    unassigned: { type: "array", items: { type: "string" } },
    durations: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "minutes", "why"], properties: { id: { type: "string" }, minutes: { type: "integer" }, why: { type: "string" } } } },
    summary: { type: "string" },
  },
};

// "Kolejność z Pod.AI" (scope "order"): the places of one day stay the same, only their sequence is proposed.
const ORDER_SYSTEM = `You propose a logical visiting order for ONE sightseeing day in the Podavo Voyage app.
You receive the day's places (ids, kind, minutes, approximate coordinates, any booking), the start point (from), the place the
traveller goes to after sightseeing (to, usually the hotel; absent when the day ends at the last place), start time and
travel mode, the current order, and "shortest": the order with the shortest route computed by the app.
Start from "shortest" and change it only when that makes the day more sensible: a place to eat near midday, a viewpoint
or evening place late in the day, quiet or outdoor places when it suits, the last place on the way to the end point, no needless going back and forth.
Rules:
- Return every id exactly once in "order". Never add or drop a place.
- Places with a booking must be reached around their booked time and in the order of those times.
- "why": one or two short sentences in the traveller's language explaining the idea of this order.
- "reasons": for at most 4 places where the position matters, a reason of at most 12 words in the same language.
Do not invent opening hours, prices, queues, timetables or travel times.`;

const ORDER_SCHEMA = {
  type: "object", additionalProperties: false, required: ["order", "why", "reasons"],
  properties: {
    order: { type: "array", items: { type: "string" } },
    why: { type: "string" },
    reasons: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "why"], properties: { id: { type: "string" }, why: { type: "string" } } } },
  },
};

// The model's order → a full permutation: unknown and repeated ids are ignored, a missing place keeps its place in the
// app's shortest order, visited places stay first and bookings follow their times.
function sanitizeOrder(raw, input) {
  const byId = new Map(input.places.map((p) => [p.id, p])), order = [];
  for (const id of Array.isArray(raw?.order) ? raw.order : []) if (byId.has(id) && !order.includes(id)) order.push(id);
  input.shortest.forEach((id, i) => { if (!order.includes(id)) order.splice(Math.min(i, order.length), 0, id); });
  const booked = order.filter((id) => byId.get(id).booking), sorted = booked.slice().sort((a, b) => byId.get(a).booking.time.localeCompare(byId.get(b).booking.time));
  let k = 0;
  const timed = order.map((id) => (byId.get(id).booking ? sorted[k++] : id));
  const visited = input.places.filter((p) => p.visited).map((p) => p.id);
  const reasons = (Array.isArray(raw?.reasons) ? raw.reasons : []).filter((x) => byId.has(x?.id) && text(x.why, 140)).slice(0, 4).map((x) => ({ id: x.id, why: text(x.why, 140) }));
  return { order: [...visited, ...timed.filter((id) => !visited.includes(id))], why: text(raw?.why, 400), reasons };
}

function cleanInput(body = {}) {
  const city = text(body.city, 120);
  const scope = ["all", "day", "rest", "order"].includes(body.scope) ? body.scope : "all";
  const days = (Array.isArray(body.days) ? body.days : []).filter((d) => DAY.test(d?.day || "")).slice(0, MAX_DAYS).map((d) => ({
    day: d.day, start: /^\d\d:\d\d$/.test(d.start || "") ? d.start : "09:00",
    minutes: num(d.minutes, 30, 900) ?? 480, mode: d.mode === "car" ? "car" : "walk", pace: ["easy", "normal", "fast"].includes(d.pace) ? d.pace : "normal",
  }));
  const places = (Array.isArray(body.places) ? body.places : []).slice(0, MAX_PLACES).map((p) => ({
    id: ID.test(p?.id || "") ? p.id : "", name: text(p?.name, 120), kind: text(p?.kind, 20) || undefined,
    priority: ["must", "pref", "opt"].includes(p?.priority) ? p.priority : "pref", minutes: num(p?.min, 5, 600) ?? 60,
    lat: num(p?.lat, -90, 90) ?? undefined, lon: num(p?.lon, -180, 180) ?? undefined,
    day: DAY.test(p?.day || "") ? p.day : "", booking: p?.fixed && DAY.test(p.fixed.day || "") ? { day: p.fixed.day, time: text(p.fixed.time, 5) } : undefined,
    visited: p?.visited === true || undefined, note: text(p?.note, 160) || undefined,
  })).filter((p) => p.id && p.name);
  const candidates = (Array.isArray(body.candidates) ? body.candidates : []).slice(0, MAX_CANDIDATES).map((a) => ({
    id: ID.test(a?.id || "") ? a.id : "", name: text(a?.name, 120), kind: text(a?.kind, 20) || undefined,
    lat: num(a?.lat, -90, 90) ?? undefined, lon: num(a?.lon, -180, 180) ?? undefined, about: text(a?.about, 160) || undefined,
  })).filter((a) => a.id && a.name && !places.some((p) => p.id === a.id));
  const wanted = (Array.isArray(body.shortest) ? body.shortest : []).filter((id, i, all) => places.some((p) => p.id === id) && all.indexOf(id) === i);
  const shortest = [...wanted, ...places.map((p) => p.id).filter((id) => !wanted.includes(id))];
  const spot = (p) => ({ name: text(p?.name, 120) || undefined, lat: num(p?.lat, -90, 90) ?? undefined, lon: num(p?.lon, -180, 180) ?? undefined });
  const from = spot(body.from), to = body.to ? spot(body.to) : undefined;
  return { city, scope, days, places, shortest, from, to, candidates, wishes: text(body.wishes, 400), lang: body.lang === "en" ? "en" : "pl" };
}

// The model's answer → a safe proposal. Ids are checked, bookings and visited places are pinned, nothing is lost.
function sanitize(raw, input) {
  const known = new Map(input.places.map((p) => [p.id, p])), cand = new Map(input.candidates.map((a) => [a.id, a]));
  const dayset = new Set(input.days.map((d) => d.day)), used = new Set(), out = new Map(input.days.map((d) => [d.day, { day: d.day, title: "", why: "", ids: [], add: [] }]));
  // Pinned first: bookings on their day (when planned), visited places stay where they are.
  for (const p of input.places) {
    const pin = p.booking && dayset.has(p.booking.day) ? p.booking.day : p.visited && dayset.has(p.day) ? p.day : "";
    if (pin) { out.get(pin).ids.push(p.id); used.add(p.id); }
  }
  for (const d of Array.isArray(raw?.days) ? raw.days : []) {
    const day = out.get(d?.day); if (!day) continue;
    day.title = text(d.title, 80); day.why = text(d.why, 300);
    for (const id of Array.isArray(d.placeIds) ? d.placeIds : []) if (known.has(id) && !used.has(id)) { day.ids.push(id); used.add(id); }
    for (const id of (Array.isArray(d.addIds) ? d.addIds : []).slice(0, 3)) if (cand.has(id) && !used.has(id)) { day.add.push(cand.get(id)); used.add(id); }
  }
  // Anything the model left out stays unassigned (or on its current day when that day is not being planned).
  const unassigned = input.places.filter((p) => !used.has(p.id) && (!p.day || dayset.has(p.day))).map((p) => p.id);
  const durations = (Array.isArray(raw?.durations) ? raw.durations : []).filter((x) => known.has(x?.id) && Number.isInteger(x.minutes) && x.minutes >= 15 && x.minutes <= 300 && x.minutes !== known.get(x.id).minutes)
    .slice(0, 40).map((x) => ({ id: x.id, minutes: x.minutes, why: text(x.why, 160) }));
  return { days: [...out.values()], unassigned, durations, summary: text(raw?.summary, 600) };
}

function createDayPlanner({ llm, now = Date.now } = {}) {
  const asked = new Map();
  const allow = (userId) => { const t = now(), list = (asked.get(userId) || []).filter((x) => t - x < 3600000); if (list.length >= PER_USER_PER_HOUR) return false; list.push(t); asked.set(userId, list); return true; };
  async function plan(userId, body) {
    if (!llm?.enabled()) throw bad("Planowanie z AI nie jest włączone na tym serwerze.", 503);
    const input = cleanInput(body);
    if (!input.city || !input.days.length) throw bad("Podaj miasto i dni do zaplanowania.");
    if (!input.places.length && !input.candidates.length) throw bad("Najpierw zbierz miejsca w „Moich miejscach”.");
    const ordering = input.scope === "order";
    if (ordering && input.places.length < 2) throw bad("Do ułożenia kolejności potrzeba co najmniej dwóch miejsc.");
    if (!allow(userId)) throw bad("Plan z AI był już układany wiele razy w tej godzinie. Spróbuj później.", 429);
    let raw;
    try {
      if (ordering) raw = await llm.askJson({ name: "day_order", system: ORDER_SYSTEM, user: JSON.stringify({ city: input.city, language: input.lang, day: input.days[0], from: input.from, to: input.to, current: input.places.map((p) => p.id), shortest: input.shortest, places: input.places }), schema: ORDER_SCHEMA, maxTokens: 1500, effort: "low", timeoutMs: 60000 });
      else raw = await llm.askJson({ name: "day_plan", system: SYSTEM, user: JSON.stringify({ city: input.city, scope: input.scope, language: input.lang, wishes: input.wishes, days: input.days, places: input.places, candidates: input.candidates }), schema: SCHEMA, maxTokens: 4000, effort: "low", timeoutMs: 90000 });
    } catch (error) {
      if (error.refusal) throw bad("AI nie ułoży tego planu. Zmień miejsca albo życzenia.", 422);
      console.error("Day plan failed:", error.message);
      throw bad("AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", 502);
    }
    if (ordering) return { ...sanitizeOrder(raw, input), model: llm.model() };
    return { ...sanitize(raw, input), model: llm.model() };
  }
  return { plan, enabled: () => !!llm?.enabled() };
}

module.exports = { createDayPlanner, cleanInput, sanitize, sanitizeOrder, SCHEMA };
