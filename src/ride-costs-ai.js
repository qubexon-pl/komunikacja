"use strict";

// Budżet podróży: about how much the ride from the airport and the city's public transport cost. The model answers from
// its own knowledge (the same route to AI as Zapytaj: aiAgents.wrap(llm, "ask")) with unit prices in the currency they
// are sold in; the server converts them to PLN (NBP rates) and the app multiplies by people, days and directions, so
// the model never adds anything up. Asked only when the traveller taps the button. Answers are kept for 14 days.

const PER_USER_PER_HOUR = 20;
const KEEP_MS = 14 * 24 * 3600 * 1000;
const IATA = /^[A-Z]{3}$/;
const price = (what) => ({ type: ["number", "null"], description: `${what}; 0 only when it is really free, null when you do not know` });
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["transfer", "local"],
  properties: {
    transfer: {
      type: "object",
      additionalProperties: false,
      required: ["name", "amount", "currency", "per", "note"],
      properties: {
        name: { type: "string", description: "The way priced, e.g. 'Stansted Express'" },
        amount: price("One-way price, standard adult fare"),
        currency: { type: "string", description: "ISO code of the amount, e.g. GBP" },
        per: { type: "string", enum: ["person", "vehicle"], description: "vehicle for a taxi or a private transfer, otherwise person" },
        note: { type: "string", description: "One short practical note, e.g. cheaper when booked ahead; may be empty" },
      },
    },
    local: {
      type: "object",
      additionalProperties: false,
      required: ["name", "amount", "currency", "note"],
      properties: {
        name: { type: "string", description: "The ticket priced, e.g. 'Dzienny limit zbliżeniowy, strefy 1-2'" },
        amount: price("Public transport for one adult for one day of sightseeing: the day ticket or daily cap, or about 3 single tickets when that is cheaper"),
        currency: { type: "string", description: "ISO code of the amount" },
        note: { type: "string", description: "One short practical note; may be empty" },
      },
    },
  },
};
const SYSTEM = `You estimate transport prices for a trip budget in podavo.voyage, a Polish travel planner.
The user message is JSON: the arrival airport, the place the traveller stays (or the city centre), the ride from the airport they chose (if any) and the language.
- transfer: the one-way price from the airport to that place. Price the chosen ride when there is one, otherwise the usual public transport way.
- local: what one adult pays for city public transport on one ordinary day in the zones a visitor uses.
- Give typical current prices for one adult in the currency they are sold in. Do not add up people, days or directions: the app does that.
- When you do not know a price, return null. Never invent an exact offer.
- Write names and notes in the traveller's language (lang: "pl" Polish, "en" English), short, with "-" and never an em dash.`;

function createRideCostsAi({ llm, toPln, now = Date.now } = {}) {
  const kept = new Map(), hits = new Map();
  const bad = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });
  const text = (v, n) => String(v ?? "").replace(/\s+/g, " ").replace(/\u2014/g, "-").trim().slice(0, n);
  const coord = (v, max) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max ? v : null);
  function allow(userId) {
    const t = now(), list = (hits.get(userId) || []).filter((x) => t - x < 3600 * 1000);
    if (list.length >= PER_USER_PER_HOUR) return false;
    list.push(t); hits.set(userId, list); return true;
  }
  // A unit price in PLN; null when unknown, in an unknown currency, or out of any sensible range.
  async function pln(part, max) {
    const amount = part?.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
    if (amount === 0) return 0;
    const value = await toPln(amount, text(part.currency, 3).toUpperCase()).catch(() => null);
    return value != null && value <= max ? Math.round(value * 100) / 100 : null;
  }
  async function estimate(userId, body = {}) {
    if (!llm?.enabled()) throw bad("AI nie jest włączone na tym serwerze.", 503);
    const lang = body.lang === "en" ? "en" : "pl", code = text(body.airport?.code, 3).toUpperCase();
    if (!IATA.test(code)) throw bad("Brak lotniska przylotu.");
    const lat = coord(body.stay?.lat, 90), lon = coord(body.stay?.lon, 180);
    const stay = { name: text(body.stay?.name, 120), address: text(body.stay?.address, 200), ...(lat != null && lon != null ? { lat, lon } : {}) };
    const chosen = { name: text(body.chosen?.name, 120), kind: text(body.chosen?.kind, 20), fare: text(body.chosen?.fare, 80) };
    const context = { lang, airport: { code, name: text(body.airport?.name, 120), city: text(body.airport?.city, 80) }, stay, chosenRide: chosen.name ? chosen : undefined };
    const key = JSON.stringify(context), hit = kept.get(key);
    if (hit && now() - hit.at < KEEP_MS) return { ...hit.value, cached: true };
    if (!allow(userId)) throw bad("Za dużo pytań o ceny w tej godzinie. Spróbuj później.", 429);
    let raw;
    try {
      raw = await llm.askJson({ name: "ride_costs", system: SYSTEM, user: key, schema: SCHEMA, maxTokens: 700, effort: "low", timeoutMs: 60000 });
    } catch (error) {
      if (error.refusal) throw bad("AI nie oszacuje tych cen.", 422);
      console.error("Ride costs AI failed:", error.message);
      throw bad("AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", 502);
    }
    const [ride, day] = await Promise.all([pln(raw?.transfer, 3000), pln(raw?.local, 500)]);
    const value = {
      transfer: ride == null ? null : { name: text(raw.transfer.name, 100), pln: ride, per: raw.transfer.per === "vehicle" ? "vehicle" : "person", note: text(raw.transfer.note, 160) },
      local: day == null ? null : { name: text(raw.local.name, 100), pln: day, note: text(raw.local.note, 160) },
      at: new Date(now()).toISOString(),
    };
    if (!value.transfer && !value.local) return value; // nothing known (or no exchange rate): ask again next time
    if (kept.size > 2000) kept.clear();
    kept.set(key, { at: now(), value });
    return value;
  }
  return { estimate, enabled: () => !!llm?.enabled() };
}

module.exports = { createRideCostsAi, SCHEMA };
