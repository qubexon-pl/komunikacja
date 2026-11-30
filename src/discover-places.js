"use strict";

// Discovery around a point (stage 7): the shared catalogue first, the providers only when the catalogue has too
// little or too old for the asked area, or when the traveller asks to refresh. Provider answers are stored in the
// catalogue for everyone. If a provider is down, the catalogue's places are returned with a freshness note instead
// of an error, so the screen keeps working. "Hidden gems" are worked out here: lesser-known places (bottom third by
// Wikipedia page views, or historic places without a Wikipedia article) that are not food or shopping.

const { CATEGORIES, fromOsm } = require("./place-catalog");
const { createProviderGuard } = require("./provider-guard");

const TTL_DAYS = Math.max(1, Number(process.env.DISCOVER_TTL_DAYS) || 30);
// How long stored places count as fresh, per kind: shops, food and pharmacies change more often than sights or stops.
// DISCOVER_TTL_<KIND>_DAYS overrides one kind (e.g. DISCOVER_TTL_FOOD_DAYS=5).
const TTL_OF = { food: 7, shopping: 7, pharmacy: 7, activity: 14, stop: 30 };
const ttlDays = (cat) => Math.max(1, Number(process.env[`DISCOVER_TTL_${String(cat).toUpperCase()}_DAYS`]) || TTL_OF[cat] || TTL_DAYS);
const OSM_OF = { history: ["sight"], museum: ["museum"], nature: ["park", "nature"], view: ["view"], beach: ["beach"], family: ["family"], food: ["food", "cafe"], shopping: ["shopping"], activity: ["activity"], hidden: ["sight", "museum", "view"], pharmacy: ["pharmacy"], stop: ["stop"] };
const ENOUGH = 8;

function markHidden(places) {
  const views = places.filter((p) => p.source === "wikipedia" && Number.isFinite(p.popularity)).map((p) => p.popularity).sort((a, b) => a - b);
  const cutoff = views.length >= 6 ? views[Math.floor(views.length / 3)] : -1;
  for (const p of places) p.hidden = !["food", "shopping"].includes(p.category) && ((p.source === "wikipedia" && Number.isFinite(p.popularity) && p.popularity <= cutoff) || (p.source === "osm" && p.category === "history"));
  return places;
}

function createDiscoverPlaces({ catalog, nearby, now = Date.now, guard = createProviderGuard("openstreetmap", { perMinute: 20, retries: 0, failures: 3, openMs: 120000 }) } = {}) {
  async function discover({ lat, lon, radiusKm = 2, cats = [], lang = "pl", refresh = false }) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Object.assign(new Error("Podaj miejsce na mapie."), { status: 400 });
    const r = Math.min(10, Math.max(0.3, Number(radiusKm) || 2)), want = [...new Set((cats.length ? cats : CATEGORIES.filter((c) => c !== "food" && c !== "shopping")).filter((c) => CATEGORIES.includes(c)))];
    const lookFor = want.includes("hidden") ? CATEGORIES : want;
    let cached = (await catalog?.near({ lat, lon, radiusKm: r, categories: lookFor, lang }).catch(() => null)) || [];
    // Fresh = enough stored places of every asked kind, each kind within its own expiry. Coverage: a kind with no
    // stored place in the area is asked from the provider (no place stored ≠ no place there).
    const oldest = cached.length ? Math.min(...cached.map((p) => Date.parse(p.fetchedAt))) : 0;
    const kindsOk = want.filter((c) => c !== "hidden").every((c) => { const mine = cached.filter((p) => p.category === c); return mine.length > 0 && mine.every((p) => now() - Date.parse(p.fetchedAt) < ttlDays(c) * 86400000); });
    const fresh = cached.length >= Math.min(ENOUGH, 2 * want.length) && kindsOk;
    let live = false, stale = false, message = "";
    if (refresh || !fresh) {
      const osmCats = [...new Set(want.flatMap((c) => OSM_OF[c] || []))];
      const point = { lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000 };
      try {
        const answer = await guard.run(`${point.lat},${point.lon},${Math.min(5, r)},${osmCats.join(",")},${lang}`, () => nearby({ ...point, radius: Math.round(Math.min(5, r) * 1000), cats: osmCats, lang, timeoutMs: 8000 }));
        const records = (answer?.places || []).map((p) => fromOsm(p, lang)).filter(Boolean);
        await catalog?.upsert(records).catch((e) => console.warn("Place catalogue:", e.message));
        cached = (await catalog?.near({ lat, lon, radiusKm: r, categories: lookFor, lang }).catch(() => null)) || records.map((x) => ({ ...x, name: x.text.name, desc: x.text.desc, fetchedAt: new Date(now()).toISOString(), km: null }));
        live = true;
      } catch (error) {
        stale = cached.length > 0;
        message = cached.length ? "Wyświetlamy wcześniej zapisane miejsca." : "Nie udało się odświeżyć miejsc. Spróbuj ponownie.";
        console.warn("Discovery: OpenStreetMap (Overpass) failed:", error.message);
        if (!cached.length) throw Object.assign(new Error(message), { status: 503 });
      }
    }
    markHidden(cached);
    const places = cached.filter((p) => want.includes(p.category) || (want.includes("hidden") && p.hidden)).slice(0, 120);
    const times = places.map((p) => Date.parse(p.fetchedAt)).filter(Number.isFinite);
    return {
      places, radiusKm: r, cats: want,
      freshness: { oldest: times.length ? new Date(Math.min(...times)).toISOString() : null, newest: times.length ? new Date(Math.max(...times)).toISOString() : null, live, stale, ttlDays: TTL_DAYS },
      message, attribution: "© OpenStreetMap contributors (ODbL) · Wikipedia (CC BY-SA)",
    };
  }
  return { discover, guard };
}

module.exports = { createDiscoverPlaces, markHidden, OSM_OF };
