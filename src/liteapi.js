"use strict";

// Hotels with live prices from LiteAPI (Nuitée Connect, https://docs.nuitee.com). Unlike the Booking.com Demand API it
// accepts new developers: a free account gives a sandbox key, a payment card on the account gives a production key.
//   LITEAPI_KEY   the key; one starting with "sand" returns test data and the app says so
//   LITEAPI_SITE  optional address of the white-label booking site from the same account (https://…). Hotel links then
//                 open that hotel there with the dates filled in, and its bookings earn the commission set in the account.
//                 Every hotel also links to a Booking.com search for its name; without LITEAPI_SITE that is its only link.
// Two questions per search: hotels near the place, then the cheapest offer of each. The key never leaves the server.

const BASE = "https://api.liteapi.travel/v3.0";
const KEEP_MS = 30 * 60 * 1000;
const PAUSE_MS = 60 * 1000;
const ASK_RATES = 100; // hotels nearest to the place that are asked for prices
const MAX_RESULTS = 20;

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (v) => Math.round(v * 100) / 100;
const https = (value) => { try { const u = new URL(value); return u.protocol === "https:" ? u.href : ""; } catch { return ""; } };
const text = (v) => (typeof v === "string" ? v.trim() : "");
const fail = (message, status, detail) => Object.assign(new Error(message), { status, detail });

// The cheapest offer of a hotel for the whole stay. A public page may not show less than the suggested selling price,
// so that is the lowest price we give. Fees paid at the property are kept apart from the price.
function offerPrice(entry) {
  let best = null;
  for (const offer of entry?.roomTypes || []) {
    const retail = num(offer?.offerRetailRate?.amount), currency = text(offer?.offerRetailRate?.currency);
    if (retail == null || !currency) continue;
    const suggested = offer.suggestedSellingPrice?.currency === currency ? num(offer.suggestedSellingPrice.amount) : null;
    const total = round(Math.max(retail, suggested ?? 0));
    if (best && best.total <= total) continue;
    const taxes = (offer.rates || []).flatMap((r) => r?.taxesAndFees || r?.retailRate?.taxesAndFees || []).filter((t) => t?.included === false && num(t.amount) > 0);
    const feeCurrency = taxes[0]?.currency;
    const fees = taxes.filter((t) => t.currency === feeCurrency).reduce((sum, t) => sum + Number(t.amount), 0);
    best = { total, currency, fees: fees ? { amount: round(fees), currency: feeCurrency } : null };
  }
  return best;
}

function siteLink(site, id, { checkin, checkout, adults }) {
  const base = https(site); if (!base) return "";
  const url = new URL(`hotels/${encodeURIComponent(id)}`, base.endsWith("/") ? base : `${base}/`);
  url.search = new URLSearchParams({ checkin, checkout, occupancies: Buffer.from(JSON.stringify([{ adults, children: [] }])).toString("base64"), language: "pl", currency: "PLN" });
  return url.href;
}

function createLiteApi({ key = "", site = "", base = BASE, fetchSource = fetch, now = Date.now, distanceKm }) {
  const cache = new Map();
  let pausedUntil = 0;

  async function ask(path, body) {
    if (now() < pausedUntil) throw fail("Wyszukiwarka hoteli poprosiła o chwilę przerwy. Spróbuj za minutę.", 429);
    const response = await fetchSource(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "X-API-Key": key, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
    });
    if (response.status === 204) return { data: [] };
    if (response.status === 429) { pausedUntil = now() + PAUSE_MS; throw fail("Wyszukiwarka hoteli: zbyt wiele zapytań, przerwa na minutę.", 429); }
    if (response.status === 401 || response.status === 403) throw fail("Wyszukiwarka hoteli odrzuciła klucz API (sprawdź LITEAPI_KEY).", 502);
    if (!response.ok) throw fail("Wyszukiwarka hoteli jest chwilowo niedostępna.", 502, `HTTP ${response.status} ${(await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200)}`);
    return response.json();
  }

  return async function search({ lat, lon, checkin, checkout, adults, radius = 3, city = "" }, bookingUrl = () => "") {
    const id = `${lat.toFixed(3)},${lon.toFixed(3)}|${checkin}|${checkout}|${adults}|${radius}|${city}`;
    const hit = cache.get(id);
    if (hit && now() - hit.at < KEEP_MS) return hit.result;
    const metres = Math.round(Math.min(20, Math.max(1.1, Number(radius) || 3)) * 1000);
    const near = await ask(`/data/hotels?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), radius: String(metres), limit: "500" })}`);
    const places = (near?.data || []).filter((h) => h?.id && text(h.name)).map((h) => {
      const at = [num(h.latitude), num(h.longitude)];
      return { h, lat: at[0], lon: at[1], km: at.includes(null) ? null : Math.round(distanceKm(lat, lon, at[0], at[1]) * 10) / 10 };
    }).sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9)).slice(0, ASK_RATES);
    const rates = places.length ? await ask("/hotels/rates", {
      hotelIds: places.map((p) => String(p.h.id)), checkin, checkout, currency: "PLN", guestNationality: "PL",
      occupancies: [{ adults, children: [] }], maxRatesPerHotel: 1, timeout: 10,
    }) : null;
    const prices = new Map((rates?.data || []).map((r) => [String(r?.hotelId), offerPrice(r)]));
    const hotels = places.filter((p) => prices.get(String(p.h.id))).map(({ h, lat: hLat, lon: hLon, km }) => {
      const price = prices.get(String(h.id)), name = text(h.name);
      const booking = bookingUrl([name, text(h.city) || city].filter(Boolean).join(", "));
      return {
        id: String(h.id), name, address: [text(h.address), text(h.zip), text(h.city)].filter(Boolean).join(", "), lat: hLat, lon: hLon, km,
        stars: num(h.stars) || null, score: num(h.rating) || null, reviews: num(h.reviewCount) || null,
        photo: https(h.main_photo) || https(h.thumbnail), price: price.total, currency: price.currency, ...(price.fees ? { fees: price.fees } : {}),
        url: siteLink(site, h.id, { checkin, checkout, adults }) || booking, booking,
      };
    }).sort((a, b) => a.price - b.price).slice(0, MAX_RESULTS);
    const result = { hotels, sandbox: /^sand/i.test(key), fetchedAt: now() };
    cache.set(id, { at: now(), result });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return result;
  };
}

module.exports = { createLiteApi, offerPrice, siteLink };
