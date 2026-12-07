"use strict";

// "Przygotowanie do wyjazdu" → "Propozycje AI": what else to pack, based on the forecast at the destination for the
// days of the trip (read here from Open-Meteo, not trusted from the browser) and the facts of the trip — country,
// plane or car, coast, length of stay, group size, places in the sightseeing plan — minus what is already on the list.
// Uses the same LLM as "Zapytaj" (src/city-ask.js); without one the button is hidden. Nothing is saved here: the app
// adds the items the traveller picks to trip.prep.

const PER_USER_PER_HOUR = 10;
const GROUPS = ["clothes", "tech", "care", "other", "docs"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["note", "items"],
  properties: {
    note: { type: "string", description: "One or two sentences in the traveller's language: what the weather and the trip mean for packing." },
    items: {
      type: "array",
      description: "At most 10 things to take that are NOT already on the list, most useful first.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["group", "text", "why"],
        properties: {
          group: { type: "string", enum: GROUPS, description: "clothes, tech (electronics), care (toiletries and health), other, docs (documents and money)" },
          text: { type: "string", description: "The item, short, as on a packing list" },
          why: { type: "string", description: "Why, in one short sentence (e.g. the forecast: rain on Thursday)" },
        },
      },
    },
  },
};
const SYSTEM = `You help a traveller using podavo.voyage, a Polish travel planner, finish their packing list.
The user message is JSON: the destination and country, the trip's dates and length, how they travel, the group size, the places they plan to visit, a daily weather forecast for the stay (may be empty when the trip is more than 16 days away) and the items already on their list.
- Suggest only things that are NOT already on the list (compare by meaning, not exact words) and that this trip really needs.
- Base the suggestions on the forecast first (rain, heat, cold, wind, big day/night differences), then on the trip (plane cabin rules, car, sea, churches with dress codes, long walks, hiking, children, length of stay, local plugs or currency).
- When there is no forecast, say so in "note" and use typical weather for that place and month.
- Write in Polish unless "lang" is "en". Keep items short. Never ask for or mention document numbers.`;

const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const bad = (message, status = 400) => Object.assign(new Error(message), { status, expose: true });
const num = (v) => (Number.isFinite(+v) && v !== "" && v !== null ? +v : null);

// A short forecast for the model and for the app: per day min/max, rain chance and mm, wind.
function forecastDays(r) {
  return (Array.isArray(r?.days) ? r.days : []).slice(0, 16).map((d) => ({ day: d.day, min: Math.round(d.min), max: Math.round(d.max), rainChance: d.rainChance, rainMm: d.rainMm, windKmh: d.windKmh == null ? null : Math.round(d.windKmh) }));
}
// "12–19°C · deszcz możliwy w 2 z 5 dni" — one line the app shows above the suggestions.
function weatherLine(days, lang) {
  if (!days.length) return "";
  const lo = Math.min(...days.map((d) => d.min)), hi = Math.max(...days.map((d) => d.max));
  const wet = days.filter((d) => (d.rainChance ?? 0) >= 50 || (d.rainMm ?? 0) >= 2).length;
  const windy = days.some((d) => (d.windKmh ?? 0) >= 40);
  const en = lang === "en";
  return [`${lo}–${hi}°C`, wet ? (en ? `rain likely on ${wet} of ${days.length} days` : `deszcz możliwy w ${wet} z ${days.length} dni`) : (en ? "little rain" : "bez większych opadów"), windy ? (en ? "windy" : "wietrznie") : ""].filter(Boolean).join(" · ");
}

function createPackingAi({ llm, forecast = null, now = Date.now } = {}) {
  const asked = new Map();
  function allow(userId) {
    const t = now(), list = (asked.get(userId) || []).filter((x) => t - x < 3600000);
    if (list.length >= PER_USER_PER_HOUR) return false;
    list.push(t); asked.set(userId, list); return true;
  }
  async function suggest(userId, body = {}) {
    if (!llm?.enabled()) throw bad("Propozycje AI nie są włączone na tym serwerze.", 503);
    const city = text(body.city, 120), lang = body.lang === "en" ? "en" : "pl";
    if (!city) throw bad("Podaj miejsce podróży.");
    const day = DAY.test(body.day) ? body.day : "", back = DAY.test(body.back) ? body.back : day;
    const lat = num(body.lat), lon = num(body.lon);
    if (!allow(userId)) throw bad("Poproszono już o wiele propozycji w tej godzinie. Spróbuj później.", 429);
    let days = [], forecastNote = "";
    if (forecast && day && lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      try {
        const r = await forecast({ lat, lon, from: day, to: back < day ? day : back });
        days = forecastDays(r);
        if (!days.length && r?.availableFrom) forecastNote = r.availableFrom;
      } catch (error) { console.warn("Packing forecast failed:", error.message); }
    }
    const have = (Array.isArray(body.have) ? body.have : []).slice(0, 120).map((x) => text(x, 120)).filter(Boolean);
    const context = {
      lang, destination: city, country: text(body.country, 60) || undefined,
      dates: [day, back].filter(Boolean), nights: Number.isInteger(body.nights) && body.nights >= 0 && body.nights < 120 ? body.nights : undefined,
      travel: { plane: !!body.plane, car: !!body.car }, coast: !!body.coast, people: Number.isInteger(body.people) && body.people > 0 && body.people < 50 ? body.people : 1,
      plannedPlaces: (Array.isArray(body.places) ? body.places : []).slice(0, 25).map((x) => text(x, 80)).filter(Boolean),
      forecast: days, forecastFrom: forecastNote || undefined, alreadyOnList: have,
    };
    let raw;
    try {
      raw = await llm.askJson({ name: "packing_suggestions", system: SYSTEM, user: JSON.stringify(context), schema: SCHEMA, maxTokens: 2000, effort: "low", timeoutMs: 60000 });
    } catch (error) {
      if (error.refusal) throw bad("AI nie przygotuje propozycji dla tej podróży.", 422);
      console.error("Packing suggestions failed:", error.message);
      throw bad("AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", 502);
    }
    const seen = new Set(have.map((x) => x.toLowerCase()));
    const items = (Array.isArray(raw?.items) ? raw.items : []).slice(0, 10)
      .map((x) => ({ group: GROUPS.includes(x?.group) ? x.group : "other", text: text(x?.text, 80), why: text(x?.why, 160) }))
      .filter((x) => x.text && !seen.has(x.text.toLowerCase()) && seen.add(x.text.toLowerCase()));
    return { note: text(raw?.note, 400), weather: weatherLine(days, lang), forecastFrom: forecastNote || null, items, model: llm.model(), provider: llm.label() };
  }
  return { suggest, enabled: () => !!llm?.enabled() };
}

module.exports = { createPackingAi, weatherLine, SCHEMA, GROUPS };
