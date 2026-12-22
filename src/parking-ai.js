"use strict";

// "Dojazd na lotnisko" by car: is parking at the airport paid, and roughly how much for the trip's days. The model
// answers from its own knowledge (the same route to AI as Zapytaj: aiAgents.wrap(llm, "ask")), in złoty, as an
// average of the usual options (official short/long stay, cheaper park-and-ride lots nearby). Answers are kept for
// 14 days per airport and number of days, so the same question does not cost twice.

const PER_USER_PER_HOUR = 20;
const KEEP_MS = 14 * 24 * 3600 * 1000;
const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const int = { type: ["integer", "null"] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["averagePln", "perDayPln", "options", "note"],
  properties: {
    averagePln: { ...int, description: "Average total price in PLN for the whole stay (all days), for one car; null when you do not know" },
    perDayPln: { ...int, description: "About how much one day costs in PLN at a typical lot; null when unknown" },
    options: {
      type: "array",
      description: "1 to 4 typical options, cheapest first: official airport parking (short/long stay) and well-known cheaper lots nearby",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "pricePln", "note"],
        properties: {
          name: { type: "string", description: "Name of the parking or the kind of parking" },
          pricePln: { ...int, description: "Total for the whole stay in PLN; null when unknown" },
          note: { type: "string", description: "One short practical note: distance or shuttle to the terminal, booking ahead is cheaper; may be empty" },
        },
      },
    },
    note: { type: "string", description: "One short sentence: that prices are estimates and booking online is usually cheaper" },
  },
};
const SYSTEM = `You estimate the price of parking a car at an airport for a traveller from Poland.
- Answer from your general knowledge of the airport's parking. Give typical prices in Polish złoty (PLN) for the given number of days (count both the first and the last day as in the request), for one car.
- averagePln is a sensible average of the usual options (not the most expensive short-stay at the terminal, not a rare promotion).
- Write the names and notes in the traveller's language (lang: "pl" Polish, "en" English).
- If you do not know the airport or its parking, return nulls and an empty options list. Never invent exact offers or links.`;

function createParkingAi({ llm, now = () => Date.now() } = {}) {
  const kept = new Map(), hits = new Map();
  const bad = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });
  const text = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const money = (v) => (Number.isInteger(v) && v >= 0 && v <= 20000 ? v : null);
  function allow(userId) {
    const t = now(), list = (hits.get(userId) || []).filter((x) => t - x < 3600 * 1000);
    if (list.length >= PER_USER_PER_HOUR) return false;
    list.push(t); hits.set(userId, list); return true;
  }
  async function estimate(userId, body = {}) {
    if (!llm?.enabled()) throw bad("AI nie jest włączone na tym serwerze.", 503);
    const lang = body.lang === "en" ? "en" : "pl";
    const code = text(body.airport?.code, 3).toUpperCase();
    if (!IATA.test(code)) throw bad("Brak lotniska.");
    const from = DAY.test(body.from || "") ? body.from : "", to = DAY.test(body.to || "") ? body.to : "";
    const days = from && to && to >= from ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 : Number.isInteger(body.days) ? body.days : 0;
    if (!(days >= 1 && days <= 60)) throw bad("Podaj daty wyjazdu i powrotu.");
    const key = [code, days, lang].join("|");
    const hit = kept.get(key);
    if (hit && now() - hit.at < KEEP_MS) return { ...hit.value, cached: true };
    if (!allow(userId)) throw bad("Za dużo pytań o parking w tej godzinie. Spróbuj później.", 429);
    const context = { lang, airport: { code, name: text(body.airport?.name, 120), city: text(body.airport?.city, 80) }, days, from: from || undefined, to: to || undefined };
    let raw;
    try {
      raw = await llm.askJson({ name: "airport_parking", system: SYSTEM, user: JSON.stringify(context), schema: SCHEMA, maxTokens: 900, effort: "low", timeoutMs: 60000 });
    } catch (error) {
      if (error.refusal) throw bad("AI nie oszacuje tego parkingu.", 422);
      console.error("Airport parking AI failed:", error.message);
      throw bad("AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", 502);
    }
    const options = (Array.isArray(raw?.options) ? raw.options : []).slice(0, 4)
      .map((o) => ({ name: text(o?.name, 100), pricePln: money(o?.pricePln), note: text(o?.note, 160) })).filter((o) => o.name);
    const priced = options.map((o) => o.pricePln).filter((v) => v != null);
    const average = money(raw?.averagePln) ?? (priced.length ? Math.round(priced.reduce((a, b) => a + b, 0) / priced.length) : null);
    const value = { code, days, averagePln: average, perDayPln: money(raw?.perDayPln), options, note: text(raw?.note, 200) };
    if (kept.size > 2000) kept.clear();
    kept.set(key, { at: now(), value });
    return value;
  }
  return { estimate, enabled: () => !!llm?.enabled() };
}

module.exports = { createParkingAi, SCHEMA };
