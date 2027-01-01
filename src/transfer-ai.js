"use strict";

// "Z lotniska do noclegu / centrum" → "Plan AI": the best ways from the arrival airport to the hotel (or the centre),
// step by step - which train or line, which direction, where to change, how long - plus tickets and practical tips,
// as a well-informed local would explain it. The model answers from its own knowledge (no agent, no tools): it is the
// same model the trip planner uses (src/llm.js, Admin → AI). Stops get coordinates so the app can draw them on the map:
// the model's own when they are plausible (near the airport or the destination), otherwise looked up by name.
// With direction "to-airport" the same question is asked the other way round: from the hotel to the airport of the flight
// home (it can be another airport than the one the traveller landed at), in time for the flight.
// Answers are kept for 14 days per airport, destination and wish, so the same question does not cost twice.

const PER_USER_PER_HOUR = 12;
const KEEP_MS = 14 * 24 * 3600 * 1000;
const MODES = ["rail", "metro", "tram", "bus", "coach", "ferry", "taxi", "walk"];
const IATA = /^[A-Z]{3}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const num = { type: ["number", "null"] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "options", "tickets", "tips"],
  properties: {
    summary: { type: "string", description: "One sentence: the recommended way and why." },
    options: {
      type: "array",
      description: "1 to 3 ways, best first. Each is a full door-to-door route from the start to the destination.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "minMinutes", "maxMinutes", "cost", "steps"],
        properties: {
          title: { type: "string", description: "Short name, e.g. 'Stansted Express + Circle line'" },
          minMinutes: { type: "integer" },
          maxMinutes: { type: "integer" },
          cost: { type: "string", description: "Approximate price per person with currency, e.g. 'od £9.90 + £2.80'; empty if unknown" },
          steps: {
            type: "array",
            description: "In order, 1 to 6 steps. The first starts where the journey starts, the last ends at the destination.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["mode", "from", "to", "line", "direction", "minutes", "howto", "fromLat", "fromLon", "toLat", "toLon"],
              properties: {
                mode: { type: "string", enum: MODES },
                from: { type: "string", description: "Station or stop name where this step starts" },
                to: { type: "string", description: "Station or stop name where this step ends" },
                line: { type: "string", description: "Train or line name, e.g. 'Stansted Express', 'Circle line'; empty for walk/taxi" },
                direction: { type: "string", description: "Towards which terminus or direction; empty if not useful" },
                minutes: { type: "integer" },
                howto: { type: "string", description: "One or two sentences: where to go, what to look for, frequency" },
                fromLat: num, fromLon: num, toLat: num, toLon: num,
              },
            },
          },
        },
      },
    },
    tickets: { type: "array", description: "Up to 5 short points about tickets and payment (prices, contactless, passes that do NOT work).", items: { type: "string" } },
    tips: { type: "array", description: "Up to 4 short practical tips (luggage, night service, where the exit is).", items: { type: "string" } },
  },
};
const SYSTEM = `You are a local transport expert helping a traveller using podavo.voyage, a Polish travel planner.
The user message is JSON: the arrival airport (code, name, city, coordinates), the destination (a hotel with its address, or the city centre, with coordinates), the arrival time, the number of people and an optional wish (e.g. "taking the Stansted Express").
Plan the best ways from the airport to the destination, door to door, as a well-informed local would explain them:
- Use real services, lines, stations and directions as they normally run. Follow the wish when it is reasonable.
- Consider the arrival time: if it is late at night, say which services still run and offer a night option or a taxi.
- Give 1 to 3 options, best first; a second option should really differ (another line or a cheaper/faster way).
- Each step: the mode, where it starts and ends, the line and direction, minutes, and how to do it in one or two sentences.
- Give coordinates of each step's start and end only when you know them reliably; otherwise null.
- Tickets: approximate prices with currency, how to pay (contactless, apps) and what does NOT work.
- Write in Polish unless "lang" is "en". Keep it short and practical. If you are unsure about a detail, say "około" / "about".`;
const SYSTEM_BACK = `You are a local transport expert helping a traveller using podavo.voyage, a Polish travel planner.
The user message is JSON: the start (a hotel with its address, or the city centre, with coordinates), the airport of the flight home (code, name, city, coordinates), the departure time of the flight, the number of people and an optional wish (e.g. "cheapest").
Plan the best ways from the start to that airport, door to door, as a well-informed local would explain them:
- Use real services, lines, stations and directions as they normally run. Follow the wish when it is reasonable.
- The traveller should be at the airport about 2 hours before the flight. If that means leaving at night or very early, say which services already run and offer a night option or a taxi.
- Give 1 to 3 options, best first; a second option should really differ (another line or a cheaper/faster way).
- Each step: the mode, where it starts and ends, the line and direction, minutes, and how to do it in one or two sentences. The first step starts at the start, the last ends at the airport terminal.
- Give coordinates of each step's start and end only when you know them reliably; otherwise null.
- Tickets: approximate prices with currency, how to pay (contactless, apps) and what does NOT work.
- Write in Polish unless "lang" is "en". Keep it short and practical. If you are unsure about a detail, say "około" / "about".`;

const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const bad = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });
const finite = (v) => typeof v === "number" && Number.isFinite(v);
function metres(a, b) {
  const rad = Math.PI / 180, dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const pointOf = (p) => (p && finite(+p.lat) && finite(+p.lon) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lon) <= 180 ? [+p.lat, +p.lon] : null);

// "około £17-23/os." → 20 GBP, "od £9.90 + £2.80" → 12.70 GBP: what one person pays. Null when the text holds several
// alternative prices or no currency we know, so a guess never looks like a price.
const SIGNS = { "£": "GBP", "€": "EUR", "$": "USD", "zł": "PLN" };
function costOf(cost) {
  const unit = "£|€|\\$|zł|GBP|EUR|USD|PLN|CHF|SEK|NOK|DKK|CZK|HUF", n = "(\\d+(?:[.,]\\d{1,2})?)";
  let sum = 0, currency = "";
  for (const part of String(cost || "").split("+")) {
    const found = [...part.matchAll(new RegExp(`(?:(${unit})\\s?${n}(?:\\s?[-–]\\s?(?:${unit})?\\s?${n})?|${n}(?:\\s?[-–]\\s?${n})?\\s?(${unit}))`, "g"))];
    if (found.length !== 1) return null;
    const [, before, a, b, c, d, after] = found[0], unitOf = SIGNS[before || after] || before || after, v = (x) => Number(x.replace(",", "."));
    if (currency && currency !== unitOf) return null;
    currency = unitOf;
    const low = v(a || c), high = b || d ? v(b || d) : low;
    sum += (low + high) / 2;
  }
  return sum > 0 ? { amount: Math.round(sum * 100) / 100, currency } : null;
}

function createTransferAi({ llm, locate = null, toPln = null, now = Date.now } = {}) {
  const asked = new Map(), kept = new Map();
  function allow(userId) {
    const t = now(), list = (asked.get(userId) || []).filter((x) => t - x < 3600000);
    if (list.length >= PER_USER_PER_HOUR) return false;
    list.push(t); asked.set(userId, list); return true;
  }
  // A stop is plausible near the airport, the destination or on the way between them (the model's coordinates are
  // checked, never trusted blindly). Without plausible coordinates: looked up by name near the city.
  async function place(name, lat, lon, ctx) {
    const near = (p) => p && (metres(p, ctx.air) <= ctx.reach || metres(p, ctx.dest) <= ctx.reach);
    const own = finite(lat) && finite(lon) ? [lat, lon] : null;
    if (own && near(own)) return own.map((v) => Math.round(v * 1e5) / 1e5);
    if (!locate || !name || ctx.looked >= 8) return null;
    ctx.looked += 1;
    try {
      const p = await locate(`${name}, ${ctx.city}`);
      return p && near(p) ? p.map((v) => Math.round(v * 1e5) / 1e5) : null;
    } catch { return null; }
  }
  async function plan(userId, body = {}) {
    if (!llm?.enabled()) throw bad("Plan AI nie jest włączony na tym serwerze.", 503);
    const lang = body.lang === "en" ? "en" : "pl", back = body.direction === "to-airport";
    const code = text(body.airport?.code, 3).toUpperCase(), air = pointOf(body.airport), dest = pointOf(body.target);
    if (!IATA.test(code) || !air) throw bad(back ? "Brak lotniska powrotu." : "Brak lotniska przylotu.");
    if (!dest) throw bad(back ? "Brak miejsca startu (hotelu albo centrum)." : "Brak miejsca docelowego (hotelu albo centrum).");
    const target = { kind: body.target?.kind === "hotel" ? "hotel" : "centre", name: text(body.target?.name, 120), address: text(body.target?.address, 200), lat: dest[0], lon: dest[1] };
    const arrival = !back && TIME.test(body.arrival || "") ? body.arrival : "", departure = back && TIME.test(body.departure || "") ? body.departure : "";
    // Night: landing after 23, or leaving for an early flight (about 3 hours before it) while the day services do not run.
    const hour = arrival ? +arrival.slice(11, 13) : departure ? (+departure.slice(11, 13) + 21) % 24 : null, night = hour != null && (hour >= 23 || hour < 5);
    const wish = text(body.wish, 160), people = Number.isInteger(body.people) && body.people > 0 && body.people < 20 ? body.people : 1;
    const city = text(body.airport?.city, 80) || text(body.target?.city, 80);
    const key = [code, dest.map((v) => v.toFixed(3)).join(","), lang, wish.toLowerCase(), night ? "night" : "day", ...(back ? ["back"] : [])].join("|");
    const hit = kept.get(key);
    if (hit && now() - hit.at < KEEP_MS) return { ...hit.value, cached: true };
    if (!allow(userId)) throw bad("Poproszono już o wiele planów dojazdu w tej godzinie. Spróbuj później.", 429);
    const airport = { code, name: text(body.airport?.name, 120), city, lat: air[0], lon: air[1] };
    const context = { lang, ...(back ? { start: target, airport, departure: departure || undefined } : { airport, destination: target, arrival: arrival || undefined }), people, wish: wish || undefined };
    let raw;
    try {
      raw = await llm.askJson({ name: "airport_transfer", system: back ? SYSTEM_BACK : SYSTEM, user: JSON.stringify(context), schema: SCHEMA, maxTokens: 3000, effort: "low", timeoutMs: 90000 });
    } catch (error) {
      if (error.refusal) throw bad("AI nie przygotuje planu tego dojazdu.", 422);
      console.error("Airport transfer AI failed:", error.message);
      throw bad("AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", 502);
    }
    const start = back ? dest : air, end = back ? air : dest;
    const ctx = { air, dest, city, looked: 0, reach: Math.max(15000, metres(air, dest) * 0.8) };
    const options = [];
    for (const o of (Array.isArray(raw?.options) ? raw.options : []).slice(0, 3)) {
      const steps = [];
      const list = (Array.isArray(o?.steps) ? o.steps : []).slice(0, 6);
      for (const [k, s] of list.entries()) {
        const step = { mode: MODES.includes(s?.mode) ? s.mode : "bus", from: text(s?.from, 100), to: text(s?.to, 100), line: text(s?.line, 60), direction: text(s?.direction, 80), minutes: Number.isInteger(s?.minutes) && s.minutes >= 0 && s.minutes < 600 ? s.minutes : null, howto: text(s?.howto, 300) };
        step.fromAt = steps.length ? steps.at(-1).toAt : start;
        step.toAt = k === list.length - 1 ? end : await place(step.to, s?.toLat, s?.toLon, ctx); // the last step ends at the destination
        steps.push(step);
      }
      if (!steps.length) continue;
      steps.at(-1).toAt = end; // the last step ends where the traveller is going
      const lo = Number.isInteger(o.minMinutes) ? o.minMinutes : null, hi = Number.isInteger(o.maxMinutes) ? o.maxMinutes : lo;
      options.push({ title: text(o?.title, 100) || steps.map((s) => s.line || s.mode).join(" + "), minMinutes: lo, maxMinutes: hi && lo && hi < lo ? lo : hi, cost: text(o?.cost, 80), steps });
    }
    // The ride to the airport is shown next to timetable options priced in złoty, so its price is converted too. A taxi
    // price is for the car, not for a person, and stays as text.
    if (back && toPln) for (const o of options) {
      const price = o.steps.some((s) => s.mode === "taxi") ? null : costOf(o.cost);
      const pln = price ? await toPln(price.amount, price.currency).catch(() => null) : null;
      if (pln != null) o.pln = Math.round(pln);
    }
    if (!options.length) throw bad("AI nie zaproponowało dojazdu. Spróbuj ponownie albo dopisz życzenie.", 502);
    const value = { summary: text(raw?.summary, 300), options, tickets: (raw?.tickets || []).slice(0, 5).map((x) => text(x, 220)).filter(Boolean), tips: (raw?.tips || []).slice(0, 4).map((x) => text(x, 220)).filter(Boolean), model: llm.model(), provider: llm.label(), at: new Date(now()).toISOString() };
    if (kept.size > 2000) kept.clear();
    kept.set(key, { at: now(), value });
    return value;
  }
  return { plan, enabled: () => !!llm?.enabled() };
}

module.exports = { createTransferAi, costOf, SCHEMA, MODES };
